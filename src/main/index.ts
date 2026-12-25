import { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, screen, Tray } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { z } from 'zod'
import icon from '../../assets/icon.png?asset'
import { extract, friendlyError, sarvamComplete } from '../core/extract'
import { Store } from '../core/store'
import { dueStage, snoozeTime } from '../core/reminders'
import { sayReminder } from '../core/speech'
import { localDate, parseLocal } from '../core/time'
import type { CardState, Commitment, Draft, Found, Info, Reminder, SlackChat, Source, VoiceMode } from '../core/types'
import { loadSecret, saveSecret } from './secrets'
import { closeSelection, readSelection } from './selection'
import { SlackService } from './slack'

const SHORTCUT = 'Control+Shift+Space'

let store: Store
let slack: SlackService
/** Slack finds that arrived while the card was busy. */
let waiting: Found[] = []
let tray: Tray | null = null
let home: BrowserWindow | null = null
let card: BrowserWindow | null = null
let quitting = false
let shortcutOk = false
let state: CardState = { phase: 'input', reason: '', text: '' }
let origin: { source: Source; app: string } = { source: 'typed', app: '' }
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
    width: 394, height: 320, transparent: true, backgroundColor: '#00000000', show: false, frame: false, resizable: false, maximizable: false, minimizable: false,
    alwaysOnTop: true, skipTaskbar: true, title: 'Saathi card', icon, webPreferences
  })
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

// The renderer reports natural content height in CSS pixels. Resize once per
// layout change and keep the lower-right corner fixed, even after a drag.
let desiredHeight = 320

function fitCard(height: number): void {
  if (!card || card.isDestroyed()) return
  desiredHeight = Math.ceil(height)
  const rect = card.getBounds()
  const a = screen.getDisplayMatching(rect).workArea
  const h = Math.min(Math.max(142, desiredHeight), 650, a.height - 32)
  const y = Math.max(a.y + 16, Math.min(rect.y + rect.height, a.y + a.height - 16) - h)
  if (rect.height !== h || rect.y !== y) card.setBounds({ ...rect, y, height: h })
}

function placeCard(focus: boolean): void {
  if (!card) return
  const { workArea: a } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const width = Math.min(394, a.width - 32)
  const height = Math.min(650, desiredHeight, a.height - 32)
  card.setBounds({ x: a.x + a.width - width - 16, y: a.y + a.height - height - 16, width, height })
  // Without focus, the app the user is typing in stays in front.
  if (focus) card.show()
  else card.showInactive()
}

function closeCard(): void {
  run++
  quiet()
  setCard({ phase: 'input', reason: '', text: '' })
  if (waiting.length) return showWaiting()
  card?.hide()
}

/** Puts an unanswered Slack or reminder card back in the queue when something else needs the card. */
function keepSlackCard(): void {
  quiet()
  // An interrupted reminder comes back at the next check.
  if (state.phase === 'remind') for (const r of state.items) store.setSchedule(r.id, before.get(r.id) ?? { reminded: '', snoozedUntil: null })
  if (state.phase === 'found') waiting.unshift(...state.drafts.filter((d) => d.source === 'slack'))
  state = { phase: 'input', reason: '', text: '' }
}

function showWaiting(): void {
  const drafts = waiting
  waiting = []
  setCard({ phase: 'found', text: '', drafts })
  placeCard(false)
}

function onSlackFound(drafts: Draft[], chat: SlackChat): void {
  waiting.push(...drafts.map((d): Found => ({ ...d, source: 'slack', app: 'Slack', place: chat.direct ? 'Slack' : `Slack ${chat.name}` })))
  if (!card?.isVisible()) showWaiting()
}

const myNames = (): string[] => [...(store.setting('names') ?? '').split(','), store.setting('slack.name') ?? '']
const muted = (): boolean => store.setting('muted.on') === localDate(new Date())
const voice = (): VoiceMode => (store.setting('voice') as VoiceMode | null) ?? 'important'

/** What each promise's schedule was before the reminder now on screen. */
const before = new Map<string, ReturnType<Store['schedule']>>()
let speech = 0

/** Stops the voice, and drops a voice line that is still being made. */
function quiet(): void {
  speech++
  card?.webContents.send('quiet')
}

async function say(c: Commitment): Promise<void> {
  const id = ++speech
  const key = loadSecret('sarvam')
  if (!key) throw new Error('Add your Sarvam API key in Settings first.')
  const audio = await sayReminder(key, c)
  if (id === speech) card?.webContents.send('speak', audio)
}

function checkReminders(): void {
  // One card at a time. A reminder waits until the current card is answered.
  if (muted() || card?.isVisible()) return
  const now = new Date()
  const items = store.list().flatMap((c): Reminder[] => {
    const stage = dueStage(c, store.schedule(c.id), now)
    return stage ? [{ ...c, stage }] : []
  })
  if (!items.length) return
  before.clear()
  for (const r of items) {
    const old = store.schedule(r.id)
    before.set(r.id, old)
    // After a snooze, the usual last note at the deadline can still come.
    const late = r.dueAt !== null && new Date(r.dueAt) <= now
    store.setSchedule(r.id, { reminded: late ? 'late' : r.stage === 'snoozed' ? 'soon' : r.stage, snoozedUntil: null })
  }
  setCard({ phase: 'remind', text: '', items })
  placeCard(false)
  const mode = voice()
  const first = items.find((r) => mode === 'all' || r.stage === 'soon' || r.stage === 'now' || r.stage === 'snoozed')
  // The card is already on screen, so a voice problem is only logged.
  if (mode !== 'off' && first) say(first).catch((e: unknown) => console.error('Reminder voice failed:', friendlyError(e)))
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
    keepSlackCard()
    closeCard()
  }
  buildMenu()
  changed()
}

function pauseSlack(on: boolean): void {
  slack.pause(on)
  buildMenu()
}

function buildMenu(): void {
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Saathi', click: showHome },
      { label: 'Add a promise', click: () => openInput('') },
      { type: 'separator' },
      { label: 'Mute reminders today', type: 'checkbox', checked: muted(), click: (i) => mute(i.checked) },
      { label: 'Pause Slack', type: 'checkbox', checked: slack.paused(), click: (i) => pauseSlack(i.checked) },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() }
    ])
  )
}

/** Finds promises in a text, or explains what is missing. */
async function find(text: string, now?: Date): Promise<Draft[]> {
  const key = loadSecret('sarvam')
  if (!key) throw new Error('Add your Sarvam API key in Settings first.')
  return extract(text, sarvamComplete(key), now, myNames())
}

async function analyse(text: string): Promise<void> {
  const id = ++run
  setCard({ phase: 'thinking', text })
  let next: CardState
  try {
    const from = origin
    const drafts = (await find(text)).map((d): Found => ({ ...d, ...from, place: '' }))
    next = drafts.length ? { phase: 'found', text, drafts } : { phase: 'none', text }
  } catch (e) {
    next = { phase: 'error', text, message: friendlyError(e) }
  }
  // Ignore a late answer if the card was closed or a newer message was chosen.
  if (id === run) setCard(next)
}

function openInput(reason: string): void {
  run++
  keepSlackCard()
  origin = { source: 'typed', app: '' }
  setCard({ phase: 'input', reason, text: '' })
  placeCard(true)
}

function onShortcut(): void {
  const picked = readSelection()
  if (!picked) return openInput('Saathi could not read a selection there. Paste the message here.')
  keepSlackCard()
  origin = { source: 'shortcut', app: picked.app }
  placeCard(false)
  void analyse(picked.text)
}

const DraftInput = z.object({
  direction: z.enum(['mine', 'waiting']),
  action: z.string().trim().min(1).max(200),
  person: z.string().trim().max(80),
  dueAt: z.string().nullable().refine((v) => v === null || parseLocal(v) !== null),
  quote: z.string().max(500),
  source: z.enum(['shortcut', 'typed', 'slack']),
  app: z.string().max(260),
  place: z.string().max(220),
  context: z.string().max(300)
})
const Chats = z.array(z.object({ id: z.string().regex(/^[A-Z0-9]+$/), name: z.string().max(200), direct: z.boolean() })).max(50)
const Id = z.uuid()

function handle<T>(channel: string, fn: (...args: unknown[]) => T): void {
  ipcMain.handle(channel, (e: IpcMainInvokeEvent, ...args: unknown[]) => {
    // Only Saathi's own two windows may call the app.
    if (e.sender !== home?.webContents && e.sender !== card?.webContents) throw new Error('Not allowed')
    return fn(...args)
  })
}

const changed = (): void => home?.webContents.send('changed')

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
  handle('set-names', (names) => {
    store.setSetting('names', z.string().max(200).parse(names).trim() || null)
    changed()
  })
  handle('try-voice', async () => {
    const sample: Commitment = {
      id: '', direction: 'mine', action: 'Send the report', person: 'Priya', dueAt: `${localDate(new Date())}T18:00`, quote: 'Haan, shaam tak report bhej dunga', context: '',
      source: 'slack', app: '', place: '', status: 'pending', createdAt: new Date().toISOString()
    }
    try {
      await say(sample)
      return { ok: true, message: '' }
    } catch (e) {
      return { ok: false, message: friendlyError(e) }
    }
  })
  handle('pause-slack', (on) => pauseSlack(z.boolean().parse(on)))
  handle('info', (): Info => ({ hasKey: loadSecret('sarvam') !== '', slack: slack.status(), slackPaused: slack.paused(), voice: voice(), names: store.setting('names') ?? store.setting('slack.name') ?? '', muted: muted(), shortcut: 'Ctrl+Shift+Space', shortcutOk }))
  handle('save-key', async (value) => {
    const key = z.string().trim().min(8).max(300).safeParse(value)
    if (!key.success) return { ok: false, message: 'That does not look like an API key.' }
    try {
      await sarvamComplete(key.data)('Reply with an empty items list.', '{"text":"hello"}')
      saveSecret('sarvam', key.data)
      return { ok: true, message: 'Key works and is saved.' }
    } catch (e) {
      return { ok: false, message: friendlyError(e) }
    }
  })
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
    const saved = drafts.filter((d) => store.add(d)).length
    const duplicates = drafts.length - saved
    setCard({ phase: 'saved', text: '', saved, duplicates })
    changed()
    return { saved, duplicates }
  })
  handle('close-card', () => closeCard())
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', showHome)
  app.on('before-quit', () => (quitting = true))
  app.on('window-all-closed', () => undefined)
  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
    closeSelection()
    slack?.stop()
    store?.close()
  })
  void app.whenReady().then(() => {
    app.setAppUserModelId('app.saathi.desktop')
    store = new Store(join(app.getPath('userData'), 'saathi.sqlite'))
    slack = new SlackService(store, find, friendlyError, onSlackFound, changed)
    registerIpc()
    createCard()
    showHome()
    shortcutOk = globalShortcut.register(SHORTCUT, onShortcut)
    tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 16, height: 16 }))
    tray.setToolTip('Saathi')
    buildMenu()
    tray.on('click', showHome)
    void slack.start()
    setInterval(checkReminders, 5_000)
    // The mute ends at midnight, so keep the menu tick right.
    setInterval(buildMenu, 10 * 60_000)
  })
}
