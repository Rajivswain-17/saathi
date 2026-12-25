export type Direction = 'mine' | 'waiting'
export type Status = 'pending' | 'done' | 'rejected'
export type Source = 'shortcut' | 'typed' | 'slack'

/** A promise Sarvam found that the user has not accepted yet. */
export interface Draft {
  direction: Direction
  action: string
  /** Empty when the text does not say. Never guessed. */
  person: string
  /** Local time, `YYYY-MM-DDTHH:mm`. Null when no deadline was given. */
  dueAt: string | null
  quote: string
}

/** A draft together with where it came from. */
export interface Found extends Draft {
  source: Source
  /** Program the text came from, for example `chrome.exe`. */
  app: string
}

export interface Commitment extends Found {
  id: string
  status: Status
  createdAt: string
}

export type CardState =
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

export interface Info {
  slack: SlackInfo
  hasKey: boolean
  shortcut: string
  shortcutOk: boolean
}

export interface SaathiApi {
  list(): Promise<Commitment[]>
  setStatus(id: string, status: Status): Promise<void>
  remove(id: string): Promise<void>
  info(): Promise<Info>
  saveKey(key: string): Promise<{ ok: boolean; message: string }>
  slackConnect(token: string): Promise<SlackInfo>
  slackDisconnect(): Promise<void>
  slackChats(): Promise<{ all: SlackChat[]; chosen: string[]; error: string }>
  slackChoose(chats: SlackChat[]): Promise<void>
  openCard(): Promise<void>
  cardState(): Promise<CardState>
  analyse(text: string): Promise<void>
  remember(drafts: Found[]): Promise<{ saved: number; duplicates: number }>
  closeCard(): Promise<void>
  onCard(fn: (s: CardState) => void): () => void
  onChanged(fn: () => void): () => void
}
