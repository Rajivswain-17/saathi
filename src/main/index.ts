import { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, Notification, powerMonitor, screen, session, shell, Tray } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { z } from 'zod'
import icon from '../../assets/icon.png?asset'
import { mailWish } from '../core/compose'
import { alreadySaved, findFinished } from '../core/done'
import type { DoneNote } from '../core/done'
import { extract, friendlyError, labelChat, sarvamComplete } from '../core/extract'
import type { Reading } from '../core/slack'
import { Store } from '../core/store'
import { dueStage, snoozeTime } from '../core/reminders'
import { prepare, replyLanguage, sayReminder, sayReply } from '../core/speech'
import type { Language, SpokenPart } from '../core/speech'
import { isShortcut, readable } from '../core/shortcut'
import { newAppUrl } from '../core/slack'
import { asksBrief, brief, briefDue, nextBrief, passedToday, type BriefSettings } from '../core/brief'
import { closing, correction, nameOnly, movedTo, whenText, newTasks, pendingLine, reminderCommand, reminderQuestion, spokenTime, transcribe, understand } from '../core/voice'
import type { Command, Turn } from '../core/voice'
import { englishLine } from '../core/speech'
import { answerLine, heardItem, HELP, nothingMore, pointedAt, isEcho, isNod, LIST_SIZE, mentioned, onlyStop, saysMore, saysYes, severalMeant, timesFor, timesLine, whichEmail, findPromises, nextLine, taskLine } from '../core/voice'
import { localDate, localDateTime, parseLocal } from '../core/time'
import type { Background, BriefInfo, CardState, ChatTurn, Commitment, Found, Info, Reminder, Signal, SlackChat, Source, SpeechPart, Speed, VoiceAnswer, VoiceMode } from '../core/types'
import { MailService } from './mail'
import { loadSecret, saveSecret } from './secrets'
import { closeSelection, readSelection } from './selection'
import { measure } from './signal'
import { SlackService } from './slack'
import { AppChats } from './appChats'
import { SentWatcher, type Cursor } from '../core/gmailPromises'
import { AppUpdates, installedWindowsApp, updateBusy } from './updates'

const SHORTCUT = 'Control+Shift+Space'
// Ctrl+Alt+Space belongs to the Claude app. The first one that no other app uses is taken.
const TALK_SHORTCUTS = ['Control+Alt+M', 'Control+Alt+J', 'Control+Shift+F9']

let store: Store
let slack: SlackService
let appChats: AppChats
let updates: AppUpdates
let sentWatcher: SentWatcher
function sentCursor(): Cursor | null {
  return JSON.parse(store.setting('gmail.sentCursor') ?? 'null') as Cursor | null
}
function setSent(enabled: boolean): void {
  sentWatcher.stop()
  store.setSetting('gmail.sentCursor', enabled ? JSON.stringify({ after: Date.now(), ids: [] }) : null)
  if (!enabled) {
    waiting = waiting.filter(d => d.source !== 'gmail')
    if (state.phase === 'found' && state.drafts.some(d => d.source === 'gmail')) closeCard()
  }
  syncAppChats()
  changed()
}
let locked = false
let suspended = false
let mail: MailService
/** True when an open email had to make room for something else. It comes back afterwards. */
let mailWaits = false
/** Finds from Slack or an open desktop chat that arrived while the card was busy. */
let waiting: Found[] = []
/** Messages such as "bhej diya" that wait until the card is free. */
let finished: DoneNote[] = []
let tray: Tray | null = null
let home: BrowserWindow | null = null
let card: BrowserWindow | null = null
let quitting = false
let captureShortcut = ''
let talkShortcut = ''
/** True while a spoken reminder should be followed by listening. */
let listenNext = false
let state: CardState = { phase: 'input', reason: '', text: '' }
let origin: { source: Source; app: string; place: string } = { source: 'typed', app: '', place: '' }
let run = 0

function load(win: BrowserWindow, view: 'home' | 'card'): void {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  const dev = process.env.ELECTRON_RENDERER_URL
  if (dev) void win.loadURL(`${dev}#${view}`)
  else void win.loadFile(join(__dirname, '../renderer/index.html'), { hash: view })
}

const webPreferences = { preload: join(__dirname, '../preload/index.js'), sandbox: true, contextIsolation: true, spellcheck: false, autoplayPolicy: 'no-user-gesture-required' as const }

function showHome(): void {
  if (!home) {
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    const minWidth = Math.min(420, area.width)
    const minHeight = Math.min(480, area.height)
    home = new BrowserWindow({
      width: Math.max(minWidth, Math.min(920, area.width - 32)),
      height: Math.max(minHeight, Math.min(680, area.height - 32)),
      minWidth, minHeight, backgroundColor: '#f7f3ea', title: 'Saathi', icon, show: false, autoHideMenuBar: true, webPreferences })
    // Alt would open the hidden menu and take the keys away while the user chooses a shortcut.
    home.removeMenu()
    home.once('ready-to-show', () => home?.show())
    home.on('close', (e) => {
      if (quitting) return
      e.preventDefault()
      home?.hide()
    })
    load(home, 'home')
    return
  }
  if (home.isMinimized()) home.restore()
  home.show()
  home.focus()
}

function createCard(): void {
  card = new BrowserWindow({
    width: 394, height: 320, backgroundColor: '#f7f3ea', show: false, frame: false, resizable: false, maximizable: false, minimizable: false,
    alwaysOnTop: true, skipTaskbar: true, title: 'Saathi card', icon, webPreferences
  })
  // Sent only when the user drags the card, so it stays where they put it.
  card.on('will-move', (_, to) => (corner = { x: to.x + to.width, y: to.y + to.height }))
  card.on('close', (e) => {
    if (quitting) return
    e.preventDefault()
    closeCard()
  })
  load(card, 'card')
}

function setCard(next: CardState): void {
  state = next
  card?.webContents.send('card', next)
}

// The renderer reports natural content height in CSS pixels. Resize once per layout change.
let desiredHeight = 320
/** The lower-right corner of the card. Reading the size back from Windows makes it grow at 125% or 150% scaling. */
let corner: { x: number; y: number } | null = null

function layoutCard(): void {
  if (!card || card.isDestroyed() || !corner) return
  const { workArea: a } = screen.getDisplayNearestPoint({ x: corner.x - 20, y: corner.y - 20 })
  const width = Math.min(394, a.width - 32)
  // An email needs more room than the other cards.
  const height = Math.min(Math.max(142, desiredHeight), state.phase === 'email' ? 780 : 650, a.height - 32)
  const x = Math.max(a.x + 16, Math.min(corner.x, a.x + a.width - 16) - width)
  const y = Math.max(a.y + 16, Math.min(corner.y, a.y + a.height - 16) - height)
  card.setBounds({ x, y, width, height })
}

function fitCard(height: number): void {
  if (Math.ceil(height) === desiredHeight) return
  desiredHeight = Math.ceil(height)
  layoutCard()
}

function placeCard(focus: boolean): void {
  if (!card) return
  const { workArea: a } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  corner = { x: a.x + a.width - 16, y: a.y + a.height - 16 }
  layoutCard()
  // Without focus, the app the user is typing in stays in front.
  if (focus) card.show()
  else card.showInactive()
}

function closeCard(): void {
  // The user cannot take back an email that is on its way, so its result stays on screen.
  if (mail?.sending) return
  run++
  quiet()
  if (state.phase === 'email') mail.discard()
  setCard({ phase: 'input', reason: '', text: '' })
  if (mailWaits) {
    mailWaits = false
    if (mail.reopen()) return
  }
  if (waiting.length) return showWaiting()
  if (showFinished()) return
  card?.hide()
}

const automatic = (d: Found): boolean => d.source === 'slack' || d.source === 'whatsapp' || d.source === 'instagram' || d.source === 'linkedin' || d.source === 'discord' || d.source === 'gmail'

/** Keep an unanswered chat or reminder card when something else needs the card. */
function keepChatCard(): void {
  quiet()
  // An interrupted reminder comes back at the next check.
  if (state.phase === 'remind') for (const r of state.items) store.setSchedule(r.id, before.get(r.id) ?? { reminded: '', snoozedUntil: null })
  if (state.phase === 'finished') finished.unshift(finishedNow!)
  if (state.phase === 'found') waiting.unshift(...state.drafts.filter(automatic))
  if (state.phase === 'email') mailWaits = true
  state = { phase: 'input', reason: '', text: '' }
}

function showWaiting(): void {
  run++
  quiet()
  // Each live app suggestion gets its own Remember / Not now decision.
  const firstApp = waiting.findIndex((d) => d.source !== 'slack')
  const drafts = waiting.splice(0, firstApp === 0 ? 1 : firstApp < 0 ? 20 : Math.min(firstApp, 20))
  setCard({ phase: 'found', text: '', drafts })
  placeCard(false)
}

/** True when the card may be replaced: it is hidden, or a conversation on it has gone quiet. */
const cardFree = (): boolean => !card?.isVisible() || (state.phase === 'voice' && !talking)

let finishedNow: DoneNote | null = null
const stillOpen = (note: DoneNote): Commitment[] => store.list().filter((c) => c.status === 'pending' && note.ids.includes(c.id))
/** Asks if a promise is done. Skips messages that no open promise fits any more. Returns false when there is nothing to ask. */
function showFinished(): boolean {
  for (let note = finished.shift(); note; note = finished.shift()) {
    const items = stillOpen(note)
    if (!items.length) continue
    run++
    quiet()
    finishedNow = note
    setCard({ phase: 'finished', text: '', mine: note.mine, quote: note.quote, items })
    placeCard(false)
    return true
  }
  return false
}

function onSlackFound({ drafts, done }: Reading, chat: SlackChat): void {
  if (!isOn()) return
  finished.push(...done)
  queueFound(drafts.map((d) => ({ ...d, source: 'slack', app: 'Slack', place: chat.direct ? 'Slack' : `Slack ${chat.name}` })))
}

function queueFound(drafts: Found[]): void {
  if (!isOn()) return
  const known = store.list()
  // The same promise sent twice in a chat needs one card.
  const open = [...waiting, ...(state.phase === 'found' ? state.drafts : [])]
  const shown = (d: Found): boolean => open.some((o) => o.source === d.source && o.direction === d.direction && o.action === d.action && o.person === d.person && o.dueAt === d.dueAt)
  waiting.push(...drafts.filter((d) => !shown(d) && (d.needsDirection || !alreadySaved(d, known))))
  if (!cardFree()) return
  if (waiting.length) showWaiting()
  else showFinished()
}

const myNames = (): string[] => [...(store.setting('names') ?? '').split(','), store.setting('slack.name') ?? '']
const muted = (): boolean => store.setting('muted.on') === localDate(new Date())
const voice = (): VoiceMode => (store.setting('voice') as VoiceMode | null) ?? 'important'

/** What each promise's schedule was before the reminder now on screen. */
const before = new Map<string, ReturnType<Store['schedule']>>()
let speech = 0

/** Stops the voice, and drops a voice line that is still being made. */
/** The conversation on the card, and the promise it is about. Both end when the card closes. */
let turns: Turn[] = []
/** True from opening the microphone until nobody answers any more. */
let talking = false
// A reminder or voice sample can play outside a conversation.
let speaking = false
let topic: string | null = null
/** The pending promises that were read out so far. */
let listed: string[] = []
/** The request that made Saathi ask "which promise is the email for?". The next sentence may answer it. */
let emailAsked = ''
/** Only these waiting items can answer a follow-up email question. */
let reminderChoices: string[] = []
/** The promises that were marked as done last, in case it was a mistake. */
let lastDone: string[] = []
/** The promise that was saved by the last sentence. "Done" then means "nothing more to add". */
let justSaved: string | null = null
/** The promises Saathi asked about before deleting them, or before marking many as done. */
let asking: { what: 'remove' | 'done'; ids: string[] } | null = null
/** The promise Saathi just asked "who is it for?" about. */
let askedWho: string | null = null
/** The promises read out last. "Tell the time of each one" is about these. */
let justRead: string[] = []
/** The promises Saathi is reading out, so "this one" works when it is interrupted. For the full list, `from` holds the ones read before. */
let reading: { english: string; items: Commitment[]; from: string[] | null } | null = null

function quiet(): void {
  speech++
  answerId++
  listenNext = false
  talking = false
  speaking = false
  turns = []
  topic = null
  listed = []
  emailAsked = ''
  reminderChoices = []
  justRead = []
  asking = null
  askedWho = null
  lastDone = []
  justSaved = null
  reading = null
  card?.webContents.send('quiet')
}

const sayPart = (p: Partial<SpeechPart>): void => {
  if (quitting) return
  if (p.wav) speaking = true
  card?.webContents.send('speak', { wav: '', from: 0, to: 1, first: true, last: true, mayInterrupt: false, ...p } satisfies SpeechPart)
}

/** Goes up when an answer is over. An interruption alone does not end it, because it may be only a cough. */
let answerId = 0

/** Sends the parts in order, each as soon as it is ready. Returns false when nothing could be said. */
async function sayParts(parts: SpokenPart[], canInterrupt: () => boolean, current: () => boolean): Promise<boolean> {
  for (const [i, p] of parts.entries()) {
    const wav = await p.audio.catch(() => '')
    if (!current()) return true
    if (!wav && i === 0) return false
    if (i === 0) speed.voice = sinceFinished()
    // After a part that failed, Saathi stops instead of leaving out the middle.
    const last = !wav || i === parts.length - 1
    sayPart({ wav, from: p.from, to: p.to, first: i === 0, last, mayInterrupt: canInterrupt() })
    if (last) return true
  }
  return false
}

async function say(c: Commitment, thenListen = false): Promise<void> {
  const id = ++speech
  listenNext = false
  const key = loadSecret('sarvam')
  if (!key) throw new Error('Add your Sarvam API key in Connections first.')
  const audio = await sayReminder(key, c)
  if (id !== speech) return
  listenNext = thenListen
  reading = { english: c.action, items: [c], from: null }
  sayPart({ wav: audio, mayInterrupt: thenListen && mayInterrupt() })
}

/** Hands-free: Saathi listens by itself after it speaks. Off unless the user asks for it, because it can hear its own voice or other people. */
const autoListen = (): boolean => store.setting('listen.auto') === '1'
/** Never opens the microphone for people who turned automatic listening off, or behind a hidden card. */
const mayInterrupt = (): boolean => autoListen() && store.setting('listen.over') !== '0' && card?.isVisible() === true

let signal: Signal | null = null
/** The language of the last conversation, a good guess for the next one. */
let lastLanguage: Language = 'hi-IN'
let measuring = false
/** Checks the connection while the user can see Saathi. */
async function checkSignal(): Promise<void> {
  if (!isOn() || measuring || !(card?.isVisible() || (home?.isVisible() && !home.isMinimized()))) return
  measuring = true
  signal = await measure()
  measuring = false
  for (const w of [card, home]) if (w && !w.isDestroyed()) w.webContents.send('signal', signal)
}

/** When the user finished the last sentence, and how long each step took from there. */
let finishedAt = 0
let speed: Speed = { words: 0, understood: 0, voice: 0, heard: 0 }
const sinceFinished = (): number => Math.round(performance.now() - finishedAt)

/** Words that were read while the user paused. They count if nothing was said after them. */
let early: { id: number; words: ReturnType<typeof transcribe> } | null = null

/** True when Saathi opened the microphone by itself, so the words may come from somebody else. */
let openedItself = false
function openMic(auto: boolean): void {
  if (quitting) return
  openedItself = auto
  void checkSignal()
  // "What is pending?" is asked most, so the first sentence of its answer is made while the user talks.
  const key = loadSecret('sarvam')
  if (key && !auto && voice() !== 'off') prepare(key, pendingLine(store.list().filter((c) => c.status === 'pending' && c.direction === 'mine')), lastLanguage)
  card?.webContents.send('listen', auto)
}

/** Opens the microphone from the shortcut. Keeps a reminder on screen, so "this one" has a meaning. */
function talk(): void {
  if (quitting || mail.sending) return
  if (card?.isVisible() && (state.phase === 'voice' || state.phase === 'remind' || state.phase === 'email')) {
    // Stop the voice first, or Saathi would hear itself.
    speech++
    answerId++
    listenNext = false
    speaking = false
    talking = true
    card.webContents.send('hush')
    return openMic(false)
  }
  run++
  keepChatCard()
  setCard({ phase: 'voice', text: '' })
  placeCard(false)
  talking = true
  openMic(false)
}

/** Takes an answered promise off the reminder card, and lets the conversation go on. */
function dropReminder(id: string): void {
  if (state.phase !== 'remind') return
  const items = state.items.filter((r) => r.id !== id)
  setCard(items.length ? { ...state, items } : { phase: 'voice', text: '' })
}

/** Closes a quiet conversation after a while. Anything new keeps it open. */
function closeWhenIdle(): void {
  talking = false
  // Slack promises that arrived during the conversation.
  if (state.phase === 'voice' && (waiting.length || finished.length)) return void setTimeout(() => cardFree() && (waiting.length ? showWaiting() : showFinished()), 4000)
  const id = speech
  setTimeout(() => {
    if (id === speech && (state.phase === 'voice' || state.phase === 'drafted')) closeCard()
  }, 30_000)
}

/** Goes up with every sentence the user says. */
let turnId = 0
/** What Saathi is saying, in English. */
let spoken = ''
const showTurn = (turn: ChatTurn): void => card?.webContents.send('turn', turn)

/** Shows and speaks a reply, then listens again. The voice does not wait for the text. */
async function answer(key: string, english: string, heard: { text: string; language: string }, current: () => boolean): Promise<VoiceAnswer | null> {
  const id = turnId
  spoken = english
  lastLanguage = replyLanguage(heard)
  const aloud = voice() !== 'off'
  // The microphone needs a moment to open, so it gets ready while the voice is being made.
  if (aloud && mayInterrupt()) card?.webContents.send('answering')
  const made = sayReply(key, english, heard, aloud)
  // The conversation knows the answer at once. The card gets it in the user's language.
  const turn: Turn = { heard: heard.text, reply: english }
  const chat = turns
  chat.push(turn)
  const text = made.text.then((reply) => {
    turn.reply = reply
    return { id, heard: heard.text, reply }
  })
  const goOn = (): void => {
    if (!current()) return
    if (autoListen()) openMic(true)
    else closeWhenIdle()
  }
  if (!aloud) {
    const done = await text
    if (!current()) return null
    setTimeout(goOn, 1500)
    return done
  }
  // `turns` is replaced when the card closes. Then the text comes too late.
  void text.then((t) => chat === turns && showTurn(t))
  const mine = ++answerId
  const going = (): boolean => mine === answerId && card?.isVisible() === true
  listenNext = autoListen()
  void sayParts(made.parts, mayInterrupt, going).then(async (said) => {
    if (said) return
    // Without a voice, the user needs a moment to read.
    await text
    if (!going()) return
    listenNext = false
    sayPart({})
    setTimeout(goOn, 1500)
  })
  return { id, heard: heard.text, reply: '', soon: true }
}

const UNCLEAR = 'Sorry, I did not understand that. What should I change in the email?'

const taskLeft = (): string => {
  const n = store.list().filter((c) => c.status === 'pending' && c.direction === 'mine').length
  return n ? `You have ${n} pending ${n === 1 ? 'promise' : 'promises'} left.` : 'You have no other pending promises.'
}

/** Handles a sentence about the email on screen. A voice can never send it. */
async function changeEmail(key: string, said: string, current: () => boolean): Promise<string | null> {
  const wish = await mailWish(key, said)
  if (!current()) return null
  switch (wish.wish) {
    case 'change':
      return (await mail.change(key, said, current)) ? 'I have changed the email. Please check it again.' : 'I could not change that. Please say it another way, or type it.'
    case 'set_address':
      if (!wish.address) return 'I did not hear the email address clearly. Please type it in the first box.'
      mail.setAddress(wish.address)
      return 'I have put in the new address. Please check every letter before you click Send.'
    case 'save_draft': {
      const followUp = mail.isFollowUp
      if (!(await mail.saveDraft())) return 'I could not save the draft. The reason is on the screen.'
      return followUp ? 'The reminder is in your Gmail drafts. It is not sent. The promise stays open.' : 'I have saved the email in your Gmail drafts. It is not sent. I will keep reminding you until you send it.'
    }
    case 'attach':
      if (mail.isFollowUp) return 'Reminder emails cannot include attachments.'
      return (await mail.attach(key, wish.file, wish.resume, current)) ? 'I have attached the file. Please check that it is the right one.' : 'I could not find that file in your folders.'
    case 'remove_file':
      mail.choose(null)
      return 'Okay, I have removed the file.'
    case 'send':
      return 'To be safe, I send only when you click the Send button.'
    case 'close':
      closeCard()
      return null
    case 'unclear':
      return UNCLEAR
  }
}

/** Writes an email after a click, without a conversation. */
async function writeEmail(id: string): Promise<void> {
  if (mail.sending) return
  const c = store.list().find((x) => x.id === id && x.status === 'pending')
  if (!c) return
  run++
  keepChatCard()
  mailWaits = false
  const at = run
  setCard({ phase: 'working', text: '', title: c.draft ? 'Opening your draft' : 'Preparing your email', steps: [], canCancel: true })
  placeCard(true)
  try {
    const key = loadSecret('sarvam')
    if (!key && c.direction === 'mine' && !c.draft) throw new Error('Add your Sarvam API key in Connections first.')
    const still = (): boolean => at === run
    if (!c.draft) return void (await mail.write(key, c, '', still))
    const problem = await mail.open(c, still)
    if (problem && still()) setCard({ phase: 'error', text: '', message: problem })
  } catch (e) {
    if (at === run) setCard({ phase: 'error', text: '', message: friendlyError(e) })
  }
}

async function draftEmail(t: Parameters<MailService['send']>[0]): Promise<void> {
  quiet()
  if (!(await mail.saveDraft(t))) return
  const at = run
  setTimeout(() => at === run && !talking && state.phase === 'drafted' && closeCard(), 15_000)
}

async function sendEmail(t: Parameters<MailService['send']>[0]): Promise<void> {
  quiet()
  const sent = await mail.send(t)
  if (!sent) return
  const at = run
  const key = loadSecret('sarvam')
  if (key && voice() !== 'off') {
    const id = speech
    const text = !sent.ok ? 'The email is sent, but I could not check everything. Please look in your Sent folder.'
      : sent.followUp ? 'I checked the reminder in Gmail. The promise stays open in Waiting for.'
      : `Done. I have sent the email${sent.person ? ` to ${sent.person}` : ''}, and I checked it in Gmail.`
    void sayParts(sayReply(key, text, { text: '', language: 'hi-IN' }).parts, () => false, () => id === speech && at === run)
  }
  if (sent.ok) setTimeout(() => at === run && state.phase === 'sent' && closeCard(), 15_000)
}

/** Does what the user said. Returns what to show, or null if the card has moved on. */
async function voiceCommand(wav: Uint8Array, cut: number | null, earlyId: number | null): Promise<VoiceAnswer | null> {
  finishedAt = performance.now()
  const ready = early && early.id === earlyId ? early.words : null
  early = null
  const id = ++speech
  const turn = ++turnId
  listenNext = false
  let at = run
  // The card may be closed while Sarvam is thinking. Then nothing must happen.
  const current = (): boolean => id === speech && at === run && card?.isVisible() === true
  let heard = { text: '', language: '' }
  try {
    const key = loadSecret('sarvam')
    if (!key) throw new Error('Add your Sarvam API key in Connections first.')
    const pending = store.list().filter((c) => c.status === 'pending')
    const names = pending.map((c) => c.person)
    heard = await (ready?.catch(() => transcribe(key, wav, names)) ?? transcribe(key, wav, names))
    const words = sinceFinished()
    if (!current()) return null
    const before = { topic, listed, emailAsked, reminderChoices, said: spoken }
    /** Nothing was meant for Saathi, so it speaks on as if nothing had happened. */
    const goOn = (): VoiceAnswer => {
      ;({ topic, listed, emailAsked, reminderChoices } = before)
      listenNext = autoListen()
      return { id: turn, heard: '', reply: '', resume: true }
    }
    /** The user said "wait". Saathi is quiet at once and listens. */
    const waitForUser = (): VoiceAnswer => {
      card?.webContents.send('hold')
      answerId++
      // The answer must be on the card before the next round starts.
      const freely = autoListen()
      setTimeout(() => current() && (freely ? openMic(false) : closeWhenIdle()), 150)
      const chat = turns
      const known = !freely ? 'Okay.' : heard.language === 'en-IN' ? 'Yes, go ahead.' : heard.language === 'hi-IN' ? 'Haan, boliye.' : ''
      // In other languages the words follow a moment later, so the microphone does not have to wait.
      if (!known) void sayReply(key, 'Yes, please go ahead.', heard, false).text.then((reply) => chat === turns && showTurn({ id: turn, heard: heard.text, reply }))
      return { id: turn, heard: heard.text, reply: known }
    }
    /** "Haan" at the end of "do you want to hear them?" is an answer. */
    const answersQuestion = cut !== null && cut > 0.7 && spoken.endsWith('?')
    if (cut !== null) {
      // A cough, a door or Saathi's own voice is not an interruption.
      if (!heard.text || isEcho(heard.text, turns.at(-1)?.reply ?? '')) return goOn()
      // "Okay, okay" is not one either, unless Saathi has just asked a question.
      if (isNod(heard.text) && !answersQuestion) return goOn()
      const at = reading ? heardItem(reading.english, reading.items.map((c) => c.action), cut) : -1
      if (reading && at >= 0) {
        topic = reading.items[at]!.id
        if (reading.from !== null) listed = [...reading.from, ...reading.items.slice(0, at + 1).map((c) => c.id)]
      }
      if (onlyStop(heard.text)) return waitForUser()
    }
    if (!heard.text) {
      closeWhenIdle()
      return { id: turn, heard: '', reply: 'I did not hear any words. Please try again.' }
    }
    // The user sees at once what Saathi understood. Words said over Saathi may not be for it, so they wait.
    if (cut === null) showTurn({ id: turn, heard: heard.text, reply: '' })
    /** Nobody asked for this, so a voice saying "sorry" would only disturb. */
    const notForMe = (): VoiceAnswer => {
      if (cut !== null) return goOn()
      closeWhenIdle()
      return { id: turn, heard: heard.text, reply: heard.language === 'en-IN' ? 'I did not understand that. Click Talk to say it again.' : 'Samajh nahi aaya. Dobara bolne ke liye Talk dabaiye.' }
    }
    const unasked = cut !== null || openedItself
    if (state.phase === 'email') {
      if (cut !== null) {
        const { intent } = await understand(key, heard.text, [], null, [], true)
        if (!current()) return null
        if (intent === 'stop') return waitForUser()
        if (intent === 'nod' && !answersQuestion) return goOn()
      }
      const english = await changeEmail(key, heard.text, current)
      if (english === null || !current()) return null
      if (english === UNCLEAR && unasked) return notForMe()
      return await answer(key, english, heard, current)
    }
    // With two reminders on screen, "this one" is not clear, so Saathi asks.
    const onScreen = state.phase === 'remind' && state.items.length === 1 ? state.items[0]!.id : null
    const showing = pending.some((c) => c.id === topic) ? topic : onScreen
    // Reminders on screen come first, then the user's own promises by deadline.
    const shown = new Set(state.phase === 'remind' ? state.items.map((r) => r.id) : [])
    const list = [...pending.filter((c) => shown.has(c.id)), ...pending.filter((c) => !shown.has(c.id))].slice(0, 30)
    const reminder = reminderCommand(heard.text, pending, reminderChoices)
    reminderChoices = []
    const asked = emailAsked
    emailAsked = ''
    const answered = asked && !reminder ? mentioned(heard.text, list.filter((c) => c.direction === 'mine')) : null
    // "Dusra wala" leaves only one promise it can be about.
    const pointed = list.find((c) => c.id === pointedAt(heard.text, justRead))
    const savedNow = justSaved
    justSaved = null
    // On a reminder, "done, thank you" is about the promise. In a talk, it ends the talk.
    const ends = state.phase === 'voice' ? closing(heard.text) : null
    if (ends === 'sure' || (savedNow && nothingMore(heard.text))) {
      closeCard()
      return null
    }
    const question = asking
    asking = null
    const yes = question !== null && saysYes(heard.text)
    const who = askedWho && list.some((c) => c.id === askedWho) ? nameOnly(heard.text) : null
    const whoFor = askedWho
    askedWho = null
    const near = justRead.some((i) => list.some((c) => c.id === i)) ? justRead : [...shown]
    // "Pehla aur dusra wala" is not about one of them.
    const one = severalMeant(heard.text, list, near) ? undefined : pointed
    let command: Command
    if (reminder) command = reminder
    else if (yes) command = { intent: 'many', what: question.what, ids: question.ids, minutes: 0 }
    else if (who) command = { intent: 'set_person', id: whoFor!, person: who }
    else if (asksBrief(heard.text)) command = { intent: 'brief' }
    else if (answered) command = { intent: 'write_email', id: answered }
    else command = await understand(key, heard.text, one ? [one] : list, one?.id ?? showing, turns.slice(-4), cut !== null && !answersQuestion, near)
    if (!current()) return null
    speed = { words, understood: sinceFinished(), voice: 0, heard: 0 }
    if (command.intent === 'which' && ends) {
      closeCard()
      return null
    }
    if (command.intent === 'stop') return waitForUser()
    if (command.intent === 'nod' || (command.intent === 'unclear' && unasked)) return notForMe()
    if (cut !== null) {
      card?.webContents.send('hold')
      answerId++
      showTurn({ id: turn, heard: heard.text, reply: '' })
    }
    reading = null

    let english = ''
    const about = 'id' in command && command.id ? pending.find((c) => c.id === command.id) : undefined
    const task = about?.action ?? ''
    if (about) topic = about.id
    switch (command.intent) {
      case 'remember': {
        // The user asked for this directly, so it is saved at once and read back to them.
        const tasks = await newTasks(key, heard.text, turns.slice(-3).map((t) => t.heard))
        if (!current()) return null
        if (!tasks.length) {
          english = 'Sure. Please tell me what you have to do, for whom and when.'
          break
        }
        // Other languages keep their own script, so the reminder is spoken in that language.
        const quote = /^(hi|en)-/.test(heard.language) ? heard.text : (await transcribe(key, wav, [], 'transcribe')).text
        if (!current()) return null
        const added = tasks.map((t) => store.add({ ...t, direction: 'mine', quote: quote.slice(0, 500), context: '', source: 'typed', app: 'Voice', place: '' }))
        const saved = tasks.flatMap((t) => store.list().find((c) => c.status === 'pending' && c.direction === 'mine' && c.action === t.action && c.person === t.person && c.dueAt === t.dueAt) ?? [])
        const [only] = tasks.length === 1 ? tasks : []
        topic = saved.length === 1 ? saved[0]!.id : null
        // "Dono" and "pehla wala" then mean the ones just saved.
        justRead = saved.map((c) => c.id)
        justSaved = tasks.every((t) => t.dueAt) ? saved.at(-1)?.id ?? null : null
        const start = only ? (added[0] ? 'Okay, I have saved it.' : 'I already have this one.') : added.some(Boolean) ? `Okay, I have saved ${tasks.length} promises.` : 'I already have these.'
        // Something to send needs somebody to get it.
        const noOne = only && only.dueAt && !only.person && /^(?:send|share|give|mail|email|forward)\b/i.test(only.action)
        if (noOne) askedWho = topic
        english = `${start} ${tasks.map((t) => taskLine(t)).join(' ')}${only && !only.dueAt ? ' When do you want to finish it?' : noOne ? ' Who is it for?' : ''}`
        break
      }
      case 'close':
        closeCard()
        return null
      case 'done':
        store.setStatus(command.id, 'done')
        lastDone = [command.id]
        english = `Great! I have marked the task to ${task.charAt(0).toLowerCase()}${task.slice(1)} as done.`
        dropReminder(command.id)
        break
      case 'snooze':
      case 'snooze_tomorrow': {
        const until = command.intent === 'snooze' ? new Date(Date.now() + command.minutes * 60_000).toISOString() : snoozeTime('tomorrow', new Date())
        store.setSchedule(command.id, { ...store.schedule(command.id), snoozedUntil: until })
        english = command.intent === 'snooze' ? `Okay. I will remind you ${whenText(command.minutes)}.` : 'Okay. I will remind you tomorrow at 9 in the morning.'
        dropReminder(command.id)
        break
      }
      case 'list':
      case 'more': {
        const mine = pending.filter((c) => c.direction === 'mine')
        const unheard = mine.findIndex((c) => !listed.includes(c.id))
        const from = command.intent === 'more' ? Math.max(0, unheard) : 0
        // Said once, and only to "what else?". Any other question after the last promise gets the list again.
        if (command.intent === 'more' && listed.length > 0 && unheard < 0 && saysMore(heard.text) && !/promise|pending/i.test(heard.text) && before.said !== THAT_WAS_ALL) {
          english = THAT_WAS_ALL
          break
        }
        english = pendingLine(mine, new Date(), from)
        const already = from ? listed : []
        reading = { english, items: mine.slice(from, from + LIST_SIZE), from: already }
        justRead = reading.items.map((c) => c.id)
        listed = [...already, ...justRead]
        // "Send it to whom?" after hearing about one promise means that promise.
        topic = mine.length === 1 ? mine[0]!.id : null
        break
      }
      case 'next': {
        const first = nextLine(pending.filter((c) => c.direction === 'mine'))
        english = first.text
        // "Uske liye mail bana do" then means this one.
        topic = first.id
        break
      }
      case 'ask': {
        const found = await findPromises(key, heard.text, list, turns.slice(-4))
        if (!current()) return null
        english = answerLine(found)
        topic = found.length === 1 ? found[0]!.id : null
        reading = { english, items: found, from: null }
        justRead = found.map((c) => c.id)
        break
      }
      case 'times': {
        const items = timesFor(heard.text, pointed ? [pointed] : pending, justRead)
        english = timesLine(items)
        reading = { english, items: [...items].sort((a, b) => (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9')), from: null }
        justRead = items.map((c) => c.id)
        // Saathi asks for the missing deadline, so "kal shaam tak" then belongs to that promise.
        const open = items.filter((c) => !c.dueAt)
        topic = open.length === 1 ? open[0]!.id : items.length === 1 ? items[0]!.id : null
        break
      }
      case 'remove':
        asking = { what: 'remove', ids: [command.id] }
        english = `Do you want me to delete the promise to ${task.charAt(0).toLowerCase()}${task.slice(1)}?`
        break
      case 'many': {
        // Something may have changed since Saathi asked.
        const items = pending.filter((c) => command.ids.includes(c.id))
        const names = namesLine(items)
        const all = items.length === 1 ? 'it' : 'them'
        topic = null
        if (!items.length) {
          english = `That is already gone. ${taskLeft()}`
          break
        }
        // Deleting cannot be undone, and a long list is easily misheard, so Saathi asks first.
        if (!yes && (command.what === 'remove' || (command.what === 'done' && items.length > LIST_SIZE))) {
          asking = { what: command.what, ids: items.map((c) => c.id) }
          english = `Do you want me to ${command.what === 'remove' ? 'delete' : 'mark as done'} these ${items.length} promises: ${names}?`
          break
        }
        const until = command.what === 'snooze' ? new Date(Date.now() + command.minutes * 60_000).toISOString() : snoozeTime('tomorrow', new Date())
        for (const c of items) {
          if (command.what === 'remove') store.remove(c.id)
          else if (command.what === 'done') store.setStatus(c.id, 'done')
          else store.setSchedule(c.id, { ...store.schedule(c.id), snoozedUntil: until })
          dropReminder(c.id)
        }
        if (command.what === 'done') lastDone = items.map((c) => c.id)
        english = command.what === 'remove' ? `Okay, I have deleted ${all}. ${taskLeft()}`
          : command.what === 'done' ? `Great! I have marked ${items.length} promises as done: ${names}. ${taskLeft()}`
          : `Okay. I will remind you of all ${items.length} ${command.what === 'snooze' ? whenText(command.minutes) : 'tomorrow at 9 in the morning'}.`
        break
      }
      case 'undo': {
        const wrong = store.list().filter((c) => lastDone.includes(c.id) && c.status === 'done')
        for (const c of wrong) store.setStatus(c.id, 'pending')
        lastDone = []
        if (wrong.length) topic = wrong.length === 1 ? wrong[0]!.id : null
        english = wrong.length > 1 ? `Sorry, my mistake. I have opened all ${wrong.length} again: ${namesLine(wrong)}.`
          : wrong.length ? `Sorry, my mistake. I have opened it again. ${taskLine(wrong[0]!)}` : 'I have not marked anything as done just now. Which promise do you mean?'
        break
      }
      case 'brief': {
        if (/\d|baje|o.?clock|time|samay|setting/i.test(heard.text)) {
          english = 'You can choose the time of your morning brief in Settings, under Morning brief.'
          break
        }
        const today = brief(store.list(), firstName())
        english = today.text
        reading = { english, items: today.items, from: null }
        justRead = today.items.map((c) => c.id)
        topic = today.items.length === 1 ? today.items[0]!.id : null
        break
      }
      case 'repeat':
        english = before.said || 'I have not said anything yet.'
        break
      case 'help':
        english = HELP
        break
      case 'change': {
        const next = await correction(key, heard.text, about!)
        if (!current()) return null
        if (!next) {
          english = `Sorry, I did not get the correction. ${taskLine(about!)} What should it be?`
          break
        }
        if (!store.update(command.id, { ...next, dueAt: about!.dueAt })) {
          english = 'You already have the same promise.'
          break
        }
        dropReminder(command.id)
        if (!next.person) askedWho = command.id
        english = `Okay, I have changed it. ${taskLine({ ...about!, ...next })}${next.person ? '' : ' Who is it for?'}`
        break
      }
      case 'about':
        if (!about!.person && about!.direction === 'mine') askedWho = command.id
        english = `${englishLine(about!)}${!about!.person && about!.direction === 'mine' ? ' Who is it for?' : about!.dueAt ? '' : ' It has no deadline. When do you want to finish it?'}`
        break
      case 'set_time': {
        const dueAt = movedTo(heard.text, await spokenTime(key, heard.text), about!.dueAt)
        if (!current()) return null
        if (!dueAt) english = 'Sorry, I did not get the time. Please say the day and time again.'
        else if (!store.update(command.id, { action: about!.action, person: about!.person, dueAt })) english = 'You already have the same promise for that time.'
        else {
          dropReminder(command.id)
          english = `Okay, I have changed it. ${taskLine({ ...about!, dueAt })}`
        }
        break
      }
      case 'set_person':
        english = store.update(command.id, { action: about!.action, person: command.person, dueAt: about!.dueAt })
          ? `Okay. I have noted that it is for ${command.person}. ${taskLine({ ...about!, person: command.person })}`
          : 'You already have the same promise for that person.'
        break
      case 'which_reminder': {
        const options = pending.filter((c) => command.ids.includes(c.id))
        reminderChoices = options.map((c) => c.id)
        english = reminderQuestion(options)
        break
      }
      case 'write_reminder':
      case 'write_email': {
        if (command.intent === 'write_reminder' && about?.direction !== 'waiting') {
          english = 'Please check Waiting for. I could not find that promise.'
          break
        }
        const said = answered ? `${asked} ${heard.text}` : heard.text
        at = ++run
        // A promise has one draft. Writing a second one would leave two in Gmail.
        if (about?.draft) {
          setCard({ phase: 'working', text: '', title: 'Opening your draft', steps: [], canCancel: true })
          const problem = await mail.open(about, current)
          if (!current()) return null
          if (problem) setCard({ phase: 'voice', text: '' })
          english = problem ?? 'I have opened your draft. Check it and click Send, or tell me what to change.'
          break
        }
        const made = await mail.write(key, about ?? null, said, current)
        if (!current()) return null
        if (!made) {
          setCard({ phase: 'voice', text: '' })
          const question = whichEmail(said, pending)
          if (question) emailAsked = said
          english = question ?? 'Who is the email for, and what should it say?'
          break
        }
        english = `The email${made.person ? ` for ${made.person}` : ''} is ready. ${made.to ? '' : 'Please type the email address. '}Check it and click Send, or tell me what to change.`
        break
      }
      case 'which':
        english = 'Which promise do you mean? Please say the name or the task.'
        break
      case 'unclear':
        english = 'Sorry, I did not understand that. Please say it again.'
    }
    changed()
    return await answer(key, english, heard, current)
  } catch (e) {
    if (!current()) return null
    // Nothing is being prepared any more, so the steps must not stay on the card.
    if (state.phase === 'working') setCard({ phase: 'voice', text: '' })
    closeWhenIdle()
    return { id: turn, heard: heard.text, reply: friendlyError(e) }
  }
}

const briefSettings = (): BriefSettings => ({ on: store.setting('brief.on') === '1', time: store.setting('brief.time') ?? '09:00', weekdays: store.setting('brief.days') === 'weekdays' })
const briefInfo = (): BriefInfo => {
  const s = briefSettings()
  return { ...s, next: localDateTime(nextBrief(s, store.setting('brief.last'), new Date())).slice(0, 16) }
}
const firstName = (): string => myNames().find((n) => n.trim())?.trim().split(/\s+/)[0] ?? ''

/** After a start or a sleep, the internet and the sound need a moment. */
let awakeAt = Date.now()
let lastCheck = Date.now()
/** Nobody would hear a brief at the lock screen, or in an empty room. It waits until the user is back. */
const userIsHere = (): boolean => powerMonitor.getSystemIdleState(300) === 'active' || powerMonitor.getSystemIdleState(300) === 'unknown'

/** Speaks the brief and then listens, so "the first one is done" works right after it. */
async function giveBrief(): Promise<void> {
  const now = new Date()
  store.setSetting('brief.last', localDate(now))
  const { text, items } = brief(store.list(), firstName(), now)
  run++
  quiet()
  setCard({ phase: 'voice', text: '' })
  placeCard(false)
  talking = true
  const id = ++speech
  const at = run
  turnId++
  const current = (): boolean => id === speech && at === run && card?.isVisible() === true
  reading = { english: text, items, from: null }
  justRead = items.map((c) => c.id)
  topic = items.length === 1 ? items[0]!.id : null
  changed()
  const key = loadSecret('sarvam')
  if (key && voice() !== 'off') {
    const said = await answer(key, text, { text: '', language: lastLanguage }, current)
    if (said?.reply) showTurn(said)
    return
  }
  // Without a voice, the card stays long enough to be read. The microphone stays closed.
  spoken = text
  turns.push({ heard: '', reply: text })
  showTurn({ id: turnId, heard: '', reply: key ? await sayReply(key, text, { text: '', language: lastLanguage }, false).text.catch(() => text) : text })
  if (current()) closeWhenIdle()
}

function checkReminders(): void {
  if (quitting) return
  if (Date.now() - lastCheck > 60_000) awakeAt = Date.now()
  lastCheck = Date.now()
  if (!isOn()) return
  if (muted()) return
  if (!talking && cardFree() && Date.now() - awakeAt > 15_000 && briefDue(briefSettings(), store.setting('brief.last'), new Date()) && userIsHere()) {
    void giveBrief().catch((e: unknown) => console.error('Brief failed:', friendlyError(e)))
    return
  }
  const more = state.phase === 'remind' && card?.isVisible() === true
  // A found promise that nobody is touching goes back in the queue. Typing and talking are never interrupted.
  const untouched = state.phase === 'found' && !card?.isFocused() && state.drafts.every(automatic)
  if (talking || !(more || untouched || cardFree())) return
  const now = new Date()
  const items = store.list().flatMap((c): Reminder[] => {
    const stage = dueStage(c, store.schedule(c.id), now)
    return stage ? [{ ...c, stage }] : []
  })
  if (!items.length) return
  if (!more) {
    if (untouched) keepChatCard()
    run++
    quiet()
    before.clear()
  }
  for (const r of items) {
    const old = store.schedule(r.id)
    before.set(r.id, old)
    // After a snooze, the usual last note at the deadline can still come.
    const late = r.dueAt !== null && new Date(r.dueAt) <= now
    store.setSchedule(r.id, { reminded: late ? 'late' : r.stage === 'snoozed' ? 'soon' : r.stage, snoozedUntil: null })
  }
  // A new reminder joins the one already on screen.
  const ids = new Set(items.map((r) => r.id))
  const shown = more && state.phase === 'remind' ? state.items.filter((r) => !ids.has(r.id)) : []
  setCard({ phase: 'remind', text: '', items: [...items, ...shown] })
  if (!more) placeCard(false)
  const mode = voice()
  const first = items.find((r) => mode === 'all' || r.stage === 'soon' || r.stage === 'now' || r.stage === 'snoozed')
  // The card is already on screen, so a voice problem is only logged.
  if (mode !== 'off' && first) say(first, autoListen()).catch((e: unknown) => console.error('Reminder voice failed:', friendlyError(e)))
}

/** Removes one promise from the reminder card, and closes the card after the last one. */
function answered(id: string): void {
  if (state.phase !== 'remind') return
  const items = state.items.filter((r) => r.id !== id)
  if (items.length === state.items.length) return
  quiet()
  if (items.length) setCard({ ...state, items })
  else closeCard()
}

function mute(on: boolean): void {
  store.setSetting('muted.on', on ? localDate(new Date()) : null)
  if (on && state.phase === 'remind') {
    keepChatCard()
    closeCard()
  }
  buildMenu()
  changed()
}

const isOn = (): boolean => store.setting('app.off') !== '1'

const CHAT_APPS = ['whatsapp', 'instagram', 'linkedin', 'discord'] as const
/** 1 is the first notice, which did not name all browsers. 2 is the notice that does. An old yes is never stretched. */
const chatConsent = (source: (typeof CHAT_APPS)[number]): number => Number(store.setting('appChat.' + source) ?? 0) || 0

function syncAppChats(): void {
  const enabled = {
    whatsapp: chatConsent('whatsapp') > 0,
    instagram: chatConsent('instagram') > 0,
    linkedin: chatConsent('linkedin') > 0,
    discord: chatConsent('discord') > 0,
    browser: CHAT_APPS.filter((source) => chatConsent(source) > 1)
  }
  const active = process.platform === 'win32' && !quitting && !locked && !suspended && isOn()
  appChats.configure(enabled, active && (enabled.whatsapp || enabled.instagram || enabled.linkedin || enabled.discord) && !!loadSecret('sarvam'))
  sentWatcher.start(active && sentCursor() && loadSecret('sarvam') ? mail.sentReader : null)
}
/** Only an installed Saathi can be started by Windows. */
const canLogin = (): boolean => app.isPackaged && process.platform === 'win32'
const background = (): Background => ({
  on: isOn(), quiet: store.setting('start.quiet') === '1', tray: store.setting('tray.off') !== '1',
  login: canLogin() ? app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin : null
})

function setShortcuts(): void {
  globalShortcut.unregisterAll()
  if (!isOn()) return
  // The user's own choice comes first. If another app has taken it, the usual one still works.
  const first = (wanted: string | null, usual: string[], act: () => void): string =>
    [...(wanted ? [wanted] : []), ...usual].find((s) => !globalShortcut.isRegistered(s) && globalShortcut.register(s, act)) ?? ''
  captureShortcut = first(store.setting('key.capture'), [SHORTCUT], onShortcut)
  talkShortcut = first(store.setting('key.talk'), TALK_SHORTCUTS, talk)
}

/** Tries the new shortcut at once, and keeps the old one if it cannot be used. */
function setShortcut(which: 'talk' | 'capture', wanted: string | null): { ok: boolean; message: string } {
  const name = `key.${which}`
  const old = store.setting(name)
  if (wanted && !isShortcut(wanted)) return { ok: false, message: 'That one cannot be used. Try another.' }
  if (wanted && isOn() && wanted === (which === 'talk' ? captureShortcut : talkShortcut)) return { ok: false, message: 'Saathi already uses that one for something else.' }
  store.setSetting(name, wanted)
  setShortcuts()
  const now = which === 'talk' ? talkShortcut : captureShortcut
  const ok = !isOn() || (wanted ? now === wanted : now !== '')
  if (!ok) {
    store.setSetting(name, old)
    setShortcuts()
  }
  changed()
  return ok ? { ok, message: wanted ? `Saved. Press ${readable(wanted)} in any app.` : `Back to ${readable(now)}.` } : { ok, message: 'Another app is already using that one. Try another.' }
}

function setTray(): void {
  if (store.setting('tray.off') === '1') {
    tray?.destroy()
    tray = null
    return
  }
  if (!tray) {
    tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 16, height: 16 }))
    tray.on('click', showHome)
  }
  tray.setToolTip(isOn() ? 'Saathi' : 'Saathi is off')
  buildMenu()
}

function setBackground(name: keyof Background, on: boolean): void {
  if (name === 'login') {
    if (canLogin()) app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] })
  } else if (name === 'quiet') store.setSetting('start.quiet', on ? '1' : null)
  else if (name === 'tray') store.setSetting('tray.off', on ? null : '1')
  else {
    store.setSetting('app.off', on ? null : '1')
    syncAppChats()
    if (on) slack.startFromNow()
    else {
      // Nothing may listen, speak or appear any more.
      waiting = []
      finished = []
      // An unsent email stays with its promise as a draft.
      mailWaits = false
      closeCard()
    }
    setShortcuts()
  }
  setTray()
  changed()
}

/** "send photos and send invoice" */
const namesLine = (items: Commitment[]): string => {
  const names = items.map((c) => c.action.charAt(0).toLowerCase() + c.action.slice(1))
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

const THAT_WAS_ALL = 'That was all. You have no other pending promises.'

function pauseSlack(on: boolean): void {
  slack.pause(on)
  buildMenu()
}

function buildMenu(): void {
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Saathi', click: showHome },
      { label: isOn() ? 'Turn Saathi off' : 'Turn Saathi on', click: () => setBackground('on', !isOn()) },
      { label: 'Add a promise', click: () => openInput('') },
      { label: 'Talk to Saathi', click: talk },
      { type: 'separator' },
      { label: 'Mute reminders today', type: 'checkbox', checked: muted(), click: (i) => mute(i.checked) },
      { label: 'Pause Slack', type: 'checkbox', checked: slack.paused(), click: (i) => pauseSlack(i.checked) },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() }
    ])
  )
}

/** Finds promises in a text, or explains what is missing. */
/** Looks for new promises and, separately, for finished ones. */
async function find(text: string, now?: Date, partner = '', fresh?: number): Promise<Reading> {
  const key = loadSecret('sarvam')
  if (!key) throw new Error('Add your Sarvam API key in Connections first.')
  const [drafts, done] = await Promise.all([
    extract(text, sarvamComplete(key), now, myNames()),
    // New promises matter more, so a problem here must not stop them.
    findFinished(key, labelChat(text, myNames()), store.list(), partner, fresh).catch((e: unknown): DoneNote[] => (console.error('Could not check finished promises:', friendlyError(e)), []))
  ])
  return { drafts, done }
}

async function analyse(text: string): Promise<void> {
  const id = ++run
  setCard({ phase: 'thinking', text })
  let next: CardState
  try {
    const from = origin
    const read = await find(text)
    const drafts = read.drafts.map((d): Found => ({ ...d, ...from }))
    const note = read.done[0]
    if (note) finishedNow = note
    next = drafts.length ? { phase: 'found', text, drafts }
      : note ? { phase: 'finished', text: '', mine: note.mine, quote: note.quote, items: stillOpen(note) } : { phase: 'none', text }
  } catch (e) {
    next = { phase: 'error', text, message: friendlyError(e) }
  }
  // Ignore a late answer if the card was closed or a newer message was chosen.
  if (id === run) setCard(next)
}

function openInput(reason: string): void {
  if (mail.sending) return
  run++
  keepChatCard()
  origin = { source: 'typed', app: '', place: '' }
  setCard({ phase: 'input', reason, text: '' })
  placeCard(true)
}

function onShortcut(): void {
  if (mail.sending) return
  const picked = readSelection()
  if (!picked) return openInput('Saathi could not read a selection there. Paste the message here.')
  keepChatCard()
  origin = { source: 'shortcut', app: picked.app, place: '' }
  placeCard(false)
  void analyse(picked.text)
}

const DraftInput = z.object({
  direction: z.enum(['mine', 'waiting']),
  action: z.string().trim().min(1).max(200),
  person: z.string().trim().max(80),
  dueAt: z.string().nullable().refine((v) => v === null || parseLocal(v) !== null),
  quote: z.string().max(500),
  source: z.enum(['shortcut', 'typed', 'slack', 'whatsapp', 'instagram', 'linkedin', 'discord', 'gmail']),
  needsDirection: z.boolean().optional(),
  app: z.string().max(260),
  place: z.string().max(220),
  context: z.string().max(300)
})
const Chats = z.array(z.object({ id: z.string().regex(/^[A-Z0-9]+$/), name: z.string().max(200), direct: z.boolean() })).max(50)
const Id = z.uuid()

const Wav = z.instanceof(Uint8Array).refine((w) => w.length > 44 && w.length < 1_500_000)

function handle<T>(channel: string, fn: (...args: unknown[]) => T): void {
  ipcMain.handle(channel, (e: IpcMainInvokeEvent, ...args: unknown[]) => {
    // Only Saathi's own two windows may call the app.
    if (e.sender !== home?.webContents && e.sender !== card?.webContents) throw new Error('Not allowed')
    if (quitting) return
    return fn(...args)
  })
}

const changed = (): void => { if (!quitting) home?.webContents.send('changed') }

function registerIpc(): void {
  ipcMain.on('card-height', (event, height: unknown) => {
    if (event.sender === card?.webContents && typeof height === 'number' && Number.isFinite(height) && height > 0) fitCard(height)
  })
  handle('list', () => store.list())
  handle('set-status', (id, status) => {
    store.setStatus(Id.parse(id), z.enum(['pending', 'done', 'rejected']).parse(status))
    answered(Id.parse(id))
    changed()
  })
  handle('remove', (id) => {
    store.remove(Id.parse(id))
    answered(Id.parse(id))
    changed()
  })
  handle('update', (id, value) => {
    const edit = DraftInput.pick({ action: true, person: true, dueAt: true }).safeParse(value)
    if (!edit.success) return { ok: false, message: 'Check the task and the date.' }
    if (!store.update(Id.parse(id), edit.data)) return { ok: false, message: 'You already have this promise.' }
    answered(Id.parse(id))
    changed()
    return { ok: true, message: '' }
  })
  handle('snooze', (id, choice) => {
    const until = snoozeTime(z.enum(['10m', '1h', 'tomorrow']).parse(choice), new Date())
    store.setSchedule(Id.parse(id), { ...store.schedule(Id.parse(id)), snoozedUntil: until })
    answered(Id.parse(id))
  })
  handle('mute', (on) => mute(z.boolean().parse(on)))
  handle('set-voice', (mode) => {
    store.setSetting('voice', z.enum(['off', 'important', 'all']).parse(mode))
    changed()
  })
  ipcMain.on('speech-ended', (event) => {
    if (event.sender !== card?.webContents) return
    speaking = false
    if (!autoListen()) return closeWhenIdle()
    if (!listenNext) return
    listenNext = false
    if ((state.phase === 'remind' || state.phase === 'voice' || state.phase === 'email') && card?.isVisible()) {
      talking = true
      openMic(true)
    }
  })
  ipcMain.on('voice-started', (event) => {
    if (event.sender !== card?.webContents || speed.heard) return
    speed.heard = sinceFinished()
    changed()
  })
  handle('live-words', async (id, wav, settled) => {
    const key = loadSecret('sarvam')
    if (!key) return ''
    const words = transcribe(key, Wav.parse(wav), store.list().filter((c) => c.status === 'pending').map((c) => c.person))
    // After a pause, these may be all the words, so they are not read a second time.
    if (z.boolean().parse(settled)) early = { id: z.number().int().parse(id), words }
    // The words on screen are only a help. The sentence itself is read again when they fail.
    return (await words.catch(() => ({ text: '' }))).text
  })
  ipcMain.on('voice-interrupted', (event) => {
    if (event.sender !== card?.webContents) return
    speaking = false
    speech++
    listenNext = false
    talking = true
  })
  ipcMain.on('voice-ended', (event) => {
    if (event.sender === card?.webContents) closeWhenIdle()
  })
  handle('talk', () => talk())
  handle('voice-command', (wav, cut, id) => voiceCommand(Wav.parse(wav), z.number().min(0).max(1).optional().parse(cut) ?? null, z.number().int().optional().parse(id) ?? null))
  handle('set-auto-listen', (on) => {
    store.setSetting('listen.auto', z.boolean().parse(on) ? '1' : null)
    changed()
  })
  handle('set-interrupt', (on) => {
    store.setSetting('listen.over', z.boolean().parse(on) ? null : '0')
    changed()
  })
  handle('set-names', (names) => {
    store.setSetting('names', z.string().max(200).parse(names).trim() || null)
    changed()
  })
  handle('try-voice', async () => {
    const sample: Commitment = {
      id: '', direction: 'mine', action: 'Send the report', person: 'Priya', dueAt: `${localDate(new Date())}T18:00`, quote: 'Haan, shaam tak report bhej dunga', context: '',
      source: 'slack', app: '', place: '', status: 'pending', proof: null, draft: null, createdAt: new Date().toISOString()
    }
    try {
      await say(sample)
      return { ok: true, message: '' }
    } catch (e) {
      return { ok: false, message: friendlyError(e) }
    }
  })
  handle('set-background', (name, on) => setBackground(z.enum(['on', 'quiet', 'tray', 'login']).parse(name), z.boolean().parse(on)))
  handle('set-welcome', (on) => {
    store.setSetting('welcome', z.boolean().parse(on) ? 'show' : 'done')
    changed()
  })
  handle('open-help', (page) => {
    const guide = 'https://github.com/Rajivswain-17/saathi/blob/main/docs'
    const pages = { slack: `${guide}/slack.md`, gmail: `${guide}/gmail.md`, 'slack-app': newAppUrl() }
    return shell.openExternal(pages[z.enum(['slack', 'gmail', 'slack-app']).parse(page)])
  })
  handle('get-key', () => shell.openExternal('https://indus.sarvam.ai'))
  handle('set-brief', (value) => {
    const change = z.object({ on: z.boolean(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), weekdays: z.boolean() }).partial().parse(value)
    const next = { ...briefSettings(), ...change }
    const now = new Date()
    store.setSetting('brief.on', next.on ? '1' : null)
    store.setSetting('brief.time', next.time)
    store.setSetting('brief.days', next.weekdays ? 'weekdays' : null)
    store.setSetting('brief.last', passedToday(next, now) ? localDate(now) : null)
    changed()
  })
  handle('hear-brief', () => {
    if (isOn() && !mail.sending) void giveBrief().catch((e: unknown) => console.error('Brief failed:', friendlyError(e)))
  })
  handle('pick-shortcut', (on) => (z.boolean().parse(on) ? globalShortcut.unregisterAll() : setShortcuts()))
  handle('set-shortcut', (which, shortcut) => setShortcut(z.enum(['talk', 'capture']).parse(which), z.string().max(40).nullable().parse(shortcut)))
  handle('quit', () => app.quit())
  handle('check-updates', () => updates.check())
  handle('restart-update', () => updates.restart())
  handle('later-update', () => updates.later())
  handle('pause-slack', (on) => pauseSlack(z.boolean().parse(on)))
  handle('set-discord-name', (name) => {
    store.setSetting('discord.name', z.string().trim().max(80).parse(name) || null)
    changed()
  })
  handle('set-app-chat', (value, on) => {
    const source = z.enum(CHAT_APPS).parse(value)
    store.setSetting('appChat.' + source, z.boolean().parse(on) ? '2' : null)
    syncAppChats()
    if (!on) {
      waiting = waiting.filter((d) => d.source !== source)
      if (state.phase === 'found' && state.drafts.some((d) => d.source === source)) closeCard()
    }
    changed()
  })
  handle('info', (): Info => ({ updates: updates.status(), brief: briefInfo(), welcome: store.setting('welcome') === 'show', background: background(), signal, speed: speed.heard ? speed : null, hasKey: loadSecret('sarvam') !== '', appChats: { ...appChats.status(), discordName: store.setting('discord.name') ?? '' }, slack: slack.status(), mail: mail.status(), gmailPromises: !!sentCursor(), gmailLoginExpired: sentWatcher.expired, gmailChecked: sentWatcher.checked, checkDocuments: mail.checkDocuments, slackPaused: slack.paused(), voice: voice(), autoListen: autoListen(), interrupt: store.setting('listen.over') !== '0', talkShortcut: readable(talkShortcut), names: store.setting('names') ?? store.setting('slack.name') ?? '', muted: muted(), shortcut: readable(captureShortcut || SHORTCUT), shortcutOk: captureShortcut !== '' || !isOn(), ownShortcuts: { talk: store.setting('key.talk') !== null, capture: store.setting('key.capture') !== null } }))
  handle('save-key', async (value) => {
    const key = z.string().trim().min(8).max(300).safeParse(value)
    if (!key.success) return { ok: false, message: 'That does not look like an API key.' }
    try {
      await sarvamComplete(key.data)('Reply with an empty items list.', '{"text":"hello"}')
      saveSecret('sarvam', key.data)
      syncAppChats()
      changed()
      return { ok: true, message: 'Key works and is saved.' }
    } catch (e) {
      return { ok: false, message: friendlyError(e).replace('Check it in Connections.', 'Check it and paste it again.') }
    }
  })
  const Text = z.object({ to: z.string().max(254), subject: z.string().max(200), body: z.string().max(10_000) })
  handle('mail-write', (id) => writeEmail(Id.parse(id)))
  handle('mail-edit', (t) => mail.edit(Text.parse(t)))
  handle('mail-file', (id) => mail.choose(z.number().int().min(0).nullable().parse(id)))
  handle('pick-attachment', (rev) => mail.pickAttachment(z.number().int().parse(rev)))
  handle('check-attachment', (rev) => mail.checkAttachment(z.number().int().parse(rev)))
  handle('check-documents', (on, rev) => mail.setCheckDocuments(z.boolean().parse(on), z.number().int().optional().parse(rev), state.phase === 'email'))
  // The only way to send. It is reached by a click on Send, never by the model or by voice.
  handle('mail-send', (t) => sendEmail(Text.extend({ rev: z.number().int() }).parse(t)))
  handle('mail-draft', (t) => draftEmail(Text.extend({ rev: z.number().int() }).parse(t)))
  handle('set-gmail-promises', (on) => {
    const enable = z.boolean().parse(on)
    if (enable && (!mail.sentReader || sentCursor())) return
    setSent(enable)
  })
  handle('mail-connect', async (own) => {
    const previous = mail.status().address
    sentWatcher.stop()
    await mail.connect(z.boolean().optional().parse(own))
    if (mail.sentReader) sentWatcher.expired = false
    if (previous !== mail.status().address) setSent(false)
    else { syncAppChats(); changed() }
  })
  handle('mail-disconnect', () => {
    sentWatcher.expired = false
    setSent(false)
    return mail.disconnect()
  })
  handle('folder-add', () => mail.addFolder())
  handle('folder-remove', (f) => mail.removeFolder(z.string().parse(f)))
  handle('resume-pick', () => mail.pickResume())
  handle('slack-connect', (value) => {
    const token = z.string().trim().startsWith('xoxp-').max(300).safeParse(value)
    if (!token.success) return { state: 'error', team: '', message: 'Paste the User OAuth Token. It starts with xoxp-.' }
    return slack.connect(token.data)
  })
  handle('slack-disconnect', () => slack.disconnect())
  handle('slack-chats', async () => {
    const chosen = slack.chosen().map((c) => c.id)
    try {
      return { all: await slack.chats(), chosen, error: '' }
    } catch (e) {
      return { all: [], chosen, error: e instanceof Error ? e.message : 'Could not load your chats.' }
    }
  })
  handle('slack-choose', (value) => slack.choose(Chats.parse(value)))
  handle('open-card', () => openInput(''))
  handle('card-state', () => state)
  handle('analyse', (text) => analyse(z.string().parse(text)))
  handle('remember', (value) => {
    const drafts = z.array(DraftInput).min(1).max(20).parse(value)
    const offered = state.phase === 'found' && state.drafts.length === 1 ? state.drafts[0] : undefined
    const saved = drafts.filter((d) => store.add(d, offered)).length
    state = { phase: 'input', reason: '', text: '' }
    changed()
    return { saved, duplicates: drafts.length - saved }
  })
  handle('close-card', () => closeCard())
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', showHome)
  let waitingForReader = false
  let installOnExit: (() => void) | null = null
  app.on('before-quit', (event) => {
    if (waitingForReader) return event.preventDefault()
    if (quitting) return
    quitting = true
    sentWatcher?.stop()
    globalShortcut.unregisterAll()
    const install = updates?.stop()
    if (!install) return appChats?.stop()

    // Keep Electron alive until PowerShell releases the script. A timeout skips the install.
    event.preventDefault()
    waitingForReader = true
    void appChats.stopForUpdate().catch(() => false).then((closed) => {
      if (closed) installOnExit = install
      waitingForReader = false
      app.quit()
    })
  })
  app.on('window-all-closed', () => undefined)
  app.on('will-quit', () => {
    closeSelection()
    slack?.stop()
    store?.close()
    // On Windows quitAndInstall starts NSIS immediately, before its own call to app.quit().
    if (installOnExit) app.once('quit', (_event, code) => {
      if (code === 0) installOnExit?.()
    })
  })
  void app.whenReady().then(() => {
    app.setAppUserModelId('app.saathi.desktop')
    store = new Store(join(app.getPath('userData'), 'saathi.sqlite'))
    // Somebody who already uses Saathi does not need the setup steps.
    if (!store.setting('welcome')) store.setSetting('welcome', loadSecret('sarvam') || store.list().length ? 'done' : 'show')
    slack = new SlackService(store, find, friendlyError, onSlackFound, changed)
    const resources = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
    appChats = new AppChats(join(resources, 'app-chats.ps1'), (signal) => sarvamComplete(loadSecret('sarvam'), signal), queueFound, changed, undefined, () => (store.setting('names') ?? store.setting('slack.name') ?? '').split(','), () => store.setting('discord.name') ?? '')
    locked = powerMonitor.getSystemIdleState(1) === 'locked'
    powerMonitor.on('lock-screen', () => { locked = true; syncAppChats() })
    powerMonitor.on('unlock-screen', () => { locked = false; syncAppChats() })
    powerMonitor.on('suspend', () => { suspended = true; syncAppChats() })
    powerMonitor.on('resume', () => { suspended = false; syncAppChats() })
    mail = new MailService(store, (next) => setCard(next), () => myNames().find((n) => n.trim())?.trim() ?? '', changed)
    sentWatcher = new SentWatcher(sentCursor, c => store.setSetting('gmail.sentCursor', JSON.stringify(c)),
      signal => sarvamComplete(loadSecret('sarvam'), signal), queueFound, changed)
    const installed = installedWindowsApp({
      packaged: app.isPackaged, platform: process.platform,
      test: process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST),
      hasUninstaller: existsSync(join(dirname(process.execPath), 'Uninstall Saathi.exe'))
    })
    // Load the updater only on an installed app's first check.
    const updater = () => (createRequire(__filename)('electron-updater') as typeof import('electron-updater')).autoUpdater
    updates = new AppUpdates(app.getVersion(), installed ? updater : null, changed,
      () => updateBusy({ talking, speaking, phase: state.phase, mailWaits, sending: mail.sending }), () => app.quit())
    registerIpc()
    // Only the card may use the microphone. Every other permission is refused.
    const mayUse = (contents: Electron.WebContents | null, permission: string): boolean => permission === 'media' && contents !== null && contents === card?.webContents
    setInterval(() => void checkSignal(), 20_000)
    setTimeout(() => void checkSignal(), 1500)
    session.defaultSession.setPermissionRequestHandler((contents, permission, done, details) =>
      done(mayUse(contents, permission) && !(details as Electron.MediaAccessPermissionRequest).mediaTypes?.includes('video')))
    session.defaultSession.setPermissionCheckHandler((contents, permission) => mayUse(contents, permission))
    createCard()
    setShortcuts()
    setTray()
    // Without a key nothing works yet, so a new user always sees the window.
    const byWindows = process.argv.includes('--hidden')
    if (loadSecret('sarvam') === '' || !(byWindows || background().quiet)) showHome()
    else if (!byWindows && Notification.isSupported()) {
      const note = new Notification({ title: isOn() ? 'Saathi is running' : 'Saathi is off', body: isOn() && talkShortcut ? `Press ${readable(talkShortcut)} to talk.` : 'Click here to open it.', icon, silent: true })
      note.on('click', showHome)
      note.show()
    }
    void slack.start()
    syncAppChats()
    setInterval(checkReminders, 5_000)
    // The mute ends at midnight, so keep the menu tick right.
    setInterval(buildMenu, 10 * 60_000)
  })
}
