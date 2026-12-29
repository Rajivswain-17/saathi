export type Direction = 'mine' | 'waiting'
export type Status = 'pending' | 'done' | 'rejected'
export type AppChat = 'whatsapp' | 'instagram' | 'linkedin' | 'discord'
export type AppChatInfo = { whatsapp: boolean; instagram: boolean; linkedin?: boolean; discord?: boolean; discordName?: string; /** Apps the user also allowed in every supported browser. */ browser?: AppChat[]; error: string }
export type Source = 'shortcut' | 'typed' | 'slack' | AppChat | 'gmail'

/** A promise Sarvam found that the user has not accepted yet. */
export interface Draft {
  direction: Direction
  action: string
  /** Empty when the text does not say. Never guessed. */
  person: string
  /** Local time, `YYYY-MM-DDTHH:mm`. Null when no deadline was given. */
  dueAt: string | null
  quote: string
  /** What the other person said just before, such as `Bapuni: Invoice Monday tak bhej dena`. */
  context: string
}

/** A draft together with where it came from. */
export interface Found extends Draft {
  source: Source
  /** The card must ask who promised before accepting an ambiguous message. */
  needsDirection?: boolean
  /** In-memory evidence only. Never accepted back from the renderer. */
  discordAuthor?: string
  /** Program the text came from, for example `chrome.exe`. */
  app: string
  /** The chat it was made in, such as `Slack #sales`. Empty when unknown. */
  place: string
}

/** What Saathi found in Gmail after sending. Only this makes a promise "verified". */
export interface Proof {
  to: string
  subject: string
  file: string
  at: string
}

/** An email the user kept in Gmail's drafts to send later. */
export interface SavedDraft extends MailText {
  id: string
  /** Gmail gives the draft a new message id with every change, also when it is edited in Gmail. */
  message: string
  /** Full path of the attached file, or empty. */
  file: string
}

export interface Commitment extends Found {
  id: string
  proof: Proof | null
  /** Last verified follow-up on a waiting promise, independent of completion. */
  reminderSentAt?: string | null
  draft: SavedDraft | null
  status: Status
  createdAt: string
}

export interface Reminder extends Commitment {
  stage: 'early' | 'soon' | 'now' | 'late' | 'snoozed'
}

export type VoiceMode = 'off' | 'important' | 'all'

/** What the user can change about a saved promise. */
export interface Edit {
  action: string
  person: string
  dueAt: string | null
}

export interface Step {
  label: string
  state: 'done' | 'now' | 'todo'
}

/** The parts of an email the user can type in. */
export interface MailText {
  to: string
  subject: string
  body: string
}

export interface MailView extends MailText {
  /** Goes up with every change, so only the version on screen can be sent. */
  rev: number
  followUp: boolean
  person: string
  file: { id: number; name: string; size: number; notice: string; content: 'ask' | 'on' | 'off' } | null
  choices: { id: number; name: string; changed: number }[]
  note: string
  error: string
  from: string
  /** What Saathi changed last, to show it to the user. */
  changed: 'to' | 'text' | 'file' | ''
}

export interface MailInfo {
  /** True when the user only has to sign in, without a Google file of their own. */
  oneClick: boolean
  state: 'off' | 'connecting' | 'on' | 'error'
  address: string
  message: string
  folders: string[]
  resume: string
}

export type CardState =
  | { phase: 'working'; text: string; title: string; steps: Step[]; canCancel: boolean }
  | { phase: 'email'; text: string; mail: MailView }
  | { phase: 'sent'; followUp: boolean; text: string; ok: boolean; to: string; checks: { label: string; ok: boolean }[] }
  /** Somebody wrote that a task is finished. Only the user's click closes the promise. */
  | { phase: 'finished'; text: string; mine: boolean; quote: string; items: Commitment[] }
  | { phase: 'drafted'; followUp: boolean; text: string; checks: { label: string; ok: boolean }[] }
  /** Opened by the talk shortcut, with nothing else on screen. */
  | { phase: 'voice'; text: string }
  | { phase: 'remind'; text: string; items: Reminder[] }
  | { phase: 'input'; reason: string; text: string }
  | { phase: 'thinking'; text: string }
  | { phase: 'found'; text: string; drafts: Found[] }
  | { phase: 'none'; text: string }
  | { phase: 'error'; text: string; message: string }

export interface SlackChat {
  id: string
  name: string
  direct: boolean
}

export interface SlackInfo {
  state: 'off' | 'on' | 'error'
  team: string
  message: string
}

/** How good the connection to Sarvam is: 0 none, 1 slow, 2 medium, 3 good. */
export interface Signal {
  level: 0 | 1 | 2 | 3
  /** One trip to Sarvam and back. */
  ms: number | null
}

/** Where the time of the last spoken answer went, in milliseconds after the user finished. */
export interface Speed {
  words: number
  understood: number
  voice: number
  heard: number
}

/** How Saathi runs in the background. */
export interface Background {
  /** False when the user has turned Saathi off. It then reads, listens and reminds nothing. */
  on: boolean
  /** Start without opening the window. */
  quiet: boolean
  /** Show the icon near the clock. */
  tray: boolean
  /** Start with Windows. Null when Saathi is not installed, because Windows then has nothing to start. */
  login: boolean | null
}

export interface BriefInfo {
  on: boolean
  /** "09:00" */
  time: string
  weekdays: boolean
  /** Local date and time of the next one. */
  next: string
}

export type HelpPage = 'slack' | 'slack-app' | 'gmail'

export interface UpdateStatus {
  version: string
  state: 'disabled' | 'idle' | 'checking' | 'current' | 'downloading' | 'ready' | 'error'
  later: boolean
}

export interface Info {
  updates: UpdateStatus
  brief: BriefInfo
  /** Show the setup steps for a new user. */
  welcome: boolean
  background: Background
  signal: Signal | null
  speed: Speed | null
  slack: SlackInfo
  mail: MailInfo
  gmailPromises: boolean
  gmailLoginExpired: boolean
  gmailChecked: { at: string; ok: boolean } | null
  appChats: AppChatInfo
  checkDocuments: boolean
  slackPaused: boolean
  voice: VoiceMode
  /** Open the microphone for a few seconds after a spoken reminder. */
  autoListen: boolean
  /** Let the user talk over Saathi. */
  interrupt: boolean
  /** Empty when every talk shortcut is used by another app. */
  talkShortcut: string
  /** The user's names in chats, separated by commas. */
  names: string
  /** True when reminders are muted until midnight. */
  muted: boolean
  hasKey: boolean
  shortcut: string
  shortcutOk: boolean
  /** True where the user chose their own keys. */
  ownShortcuts: { talk: boolean; capture: boolean }
}

/** One question and its answer. The same id comes again when more of it is known. */
export interface ChatTurn {
  id: number
  heard: string
  reply: string
}
export interface VoiceAnswer extends ChatTurn {
  /** Nothing was meant for Saathi, so it goes on with its sentence. */
  resume?: boolean
  /** The voice and the text follow in a moment. */
  soon?: boolean
}

export interface SpeechPart {
  /** Base64 WAV. Empty when a part could not be made. */
  wav: string
  /** Which share of the whole answer this is, from 0 to 1. */
  from: number
  to: number
  first: boolean
  last: boolean
  mayInterrupt: boolean
}

export interface SaathiApi {
  list(): Promise<Commitment[]>
  setStatus(id: string, status: Status): Promise<void>
  remove(id: string): Promise<void>
  update(id: string, edit: Edit): Promise<{ ok: boolean; message: string }>
  snooze(id: string, choice: '10m' | '1h' | 'tomorrow'): Promise<void>
  mute(on: boolean): Promise<void>
  setVoice(mode: VoiceMode): Promise<void>
  setAutoListen(on: boolean): Promise<void>
  setInterrupt(on: boolean): Promise<void>
  setBackground(name: keyof Background, on: boolean): Promise<void>
  quit(): Promise<void>
  checkUpdates(): Promise<void>
  restartUpdate(): Promise<boolean>
  laterUpdate(): Promise<void>
  /** While the user presses new keys, the old shortcuts must not act. */
  pickShortcut(picking: boolean): Promise<void>
  /** Null goes back to the usual one. */
  setShortcut(which: 'talk' | 'capture', shortcut: string | null): Promise<{ ok: boolean; message: string }>
  setBrief(change: Partial<Omit<BriefInfo, 'next'>>): Promise<void>
  /** Gives the brief at once. */
  hearBrief(): Promise<void>
  setWelcome(on: boolean): Promise<void>
  /** Opens Sarvam's page for API keys in the browser. */
  getKey(): Promise<void>
  /** Opens the steps for an app, or Slack's page for a new app, in the browser. */
  openHelp(page: HelpPage): Promise<void>
  /** Sends one recorded sentence. Returns null when the card already shows the answer. */
  /** `cut` is how far Saathi had spoken, from 0 to 1, when the user interrupted it. `resume` means nobody spoke. */
  voiceCommand(wav: Uint8Array, cut?: number, early?: number): Promise<VoiceAnswer | null>
  /** The words so far, while the user speaks. `settled` means a pause, so these may be all of them. */
  liveWords(id: number, wav: Uint8Array, settled: boolean): Promise<string>
  /** The first sound of an answer. */
  voiceStarted(): void
  /** Starts listening again from the button on the card. */
  talk(): Promise<void>
  /** Nobody spoke, or the reminder has finished speaking. */
  voiceEnded(): void
  speechEnded(): void
  /** The user started talking over Saathi. */
  interrupted(): void
  setNames(names: string): Promise<void>
  tryVoice(): Promise<{ ok: boolean; message: string }>
  pauseSlack(on: boolean): Promise<void>
  setAppChat(app: AppChat, on: boolean): Promise<void>
  /** The name next to the user's messages on Discord. */
  setDiscordName(name: string): Promise<void>
  info(): Promise<Info>
  saveKey(key: string): Promise<{ ok: boolean; message: string }>
  /** Writes an email for a promise and shows it. Sends nothing. */
  mailWrite(id: string): Promise<void>
  mailEdit(text: MailText): Promise<void>
  mailFile(id: number | null): Promise<void>
  pickAttachment(rev: number): Promise<void>
  checkAttachment(rev: number): Promise<string>
  checkDocuments(on: boolean, rev?: number): Promise<void>
  /** Keeps the email in Gmail's drafts. Sends nothing. */
  mailDraft(text: MailText & { rev: number }): Promise<void>
  /** Called only by the Send button. */
  mailSend(text: MailText & { rev: number }): Promise<void>
  setGmailPromises(on: boolean): Promise<void>
  mailConnect(ownFile?: boolean): Promise<void>
  mailDisconnect(): Promise<void>
  folderAdd(): Promise<void>
  folderRemove(folder: string): Promise<void>
  resumePick(): Promise<void>
  slackConnect(token: string): Promise<SlackInfo>
  slackDisconnect(): Promise<void>
  slackChats(): Promise<{ all: SlackChat[]; chosen: string[]; error: string }>
  slackChoose(chats: SlackChat[]): Promise<void>
  openCard(): Promise<void>
  fitCard(height: number): void
  cardState(): Promise<CardState>
  analyse(text: string): Promise<void>
  remember(drafts: Found[]): Promise<{ saved: number; duplicates: number }>
  closeCard(): Promise<void>
  onCard(fn: (s: CardState) => void): () => void
  /** One part of what Saathi says. The first part starts the voice, the last one ends it. */
  onSpeak(fn: (part: SpeechPart) => void): () => void
  onTurn(fn: (turn: ChatTurn) => void): () => void
  onSignal(fn: (signal: Signal) => void): () => void
  /** An answer is coming, so the microphone can get ready for an interruption. */
  onAnswering(fn: () => void): () => void
  /** `auto` means Saathi opens the microphone by itself after speaking. */
  onListen(fn: (auto: boolean) => void): () => void
  /** Somebody really wants something, so Saathi stops speaking. */
  onHold(fn: () => void): () => void
  /** Stop the voice, but keep the microphone. */
  onHush(fn: () => void): () => void
  onQuiet(fn: () => void): () => void
  onChanged(fn: () => void): () => void
}
