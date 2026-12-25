import { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, screen, Tray } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { z } from 'zod'
import icon from '../../assets/icon.png?asset'
import { extract, friendlyError, sarvamComplete } from '../core/extract'
import { Store } from '../core/store'
import { parseLocal } from '../core/time'
import type { CardState, Draft, Found, Info, Source } from '../core/types'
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

const webPreferences = { preload: join(__dirname, '../preload/index.js'), sandbox: true, contextIsolation: true, spellcheck: false }

function showHome(): void {
  if (!home) {
    home = new BrowserWindow({ width: 920, height: 680, minWidth: 420, minHeight: 480, title: 'Saathi', icon, show: false, autoHideMenuBar: true, webPreferences })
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
    width: 400, height: 420, show: false, frame: false, resizable: false, maximizable: false, minimizable: false,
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

function placeCard(focus: boolean): void {
  if (!card) return
  const { workArea: a } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const [w = 400, h = 420] = card.getSize()
  card.setPosition(a.x + a.width - w - 16, a.y + a.height - h - 16)
  // Without focus, the app the user is typing in stays in front.
  if (focus) card.show()
  else card.showInactive()
}

function closeCard(): void {
  run++
  setCard({ phase: 'input', reason: '', text: '' })
  if (waiting.length) return showWaiting()
  card?.hide()
}

/** Puts an unanswered Slack card back in the queue when something else needs the card. */
function keepSlackCard(): void {
  if (state.phase === 'found') waiting.unshift(...state.drafts.filter((d) => d.source === 'slack'))
  state = { phase: 'input', reason: '', text: '' }
}

function showWaiting(): void {
  const drafts = waiting
  waiting = []
  setCard({ phase: 'found', text: '', drafts })
  placeCard(false)
}

function onSlackFound(drafts: Draft[]): void {
  waiting.push(...drafts.map((d): Found => ({ ...d, source: 'slack', app: 'Slack' })))
  if (!card?.isVisible()) showWaiting()
}

/** Finds promises in a text, or explains what is missing. */
async function find(text: string, now?: Date): Promise<Draft[]> {
  const key = loadSecret('sarvam')
  if (!key) throw new Error('Add your Sarvam API key in Settings first.')
  return extract(text, sarvamComplete(key), now)
}

async function analyse(text: string): Promise<void> {
  const id = ++run
  setCard({ phase: 'thinking', text })
  let next: CardState
  try {
    const from = origin
    const drafts = (await find(text)).map((d): Found => ({ ...d, ...from }))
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
  app: z.string().max(260)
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
  handle('list', () => store.list())
  handle('set-status', (id, status) => {
    store.setStatus(Id.parse(id), z.enum(['pending', 'done', 'rejected']).parse(status))
    changed()
  })
  handle('remove', (id) => {
    store.remove(Id.parse(id))
    changed()
  })
  handle('info', (): Info => ({ hasKey: loadSecret('sarvam') !== '', slack: slack.status(), shortcut: 'Ctrl+Shift+Space', shortcutOk }))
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
    state = { phase: 'input', reason: '', text: '' }
    changed()
    return { saved, duplicates: drafts.length - saved }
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
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Saathi', click: showHome },
        { label: 'Add a promise', click: () => openInput('') },
        { type: 'separator' },
        { label: 'Quit', click: () => app.quit() }
      ])
    )
    tray.on('click', showHome)
    void slack.start()
  })
}
