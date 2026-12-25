export type Direction = 'mine' | 'waiting'
export type Status = 'pending' | 'done' | 'rejected'
export type Source = 'shortcut' | 'typed'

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

export interface Commitment extends Draft {
  id: string
  source: Source
  /** Program the text came from, for example `slack.exe`. */
  app: string
  status: Status
  createdAt: string
}

export type CardState =
  | { phase: 'input'; reason: string; text: string }
  | { phase: 'thinking'; text: string }
  | { phase: 'found'; text: string; drafts: Draft[] }
  | { phase: 'none'; text: string }
  | { phase: 'error'; text: string; message: string }

export interface Info {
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
  openCard(): Promise<void>
  cardState(): Promise<CardState>
  analyse(text: string): Promise<void>
  remember(drafts: Draft[]): Promise<{ saved: number; duplicates: number }>
  closeCard(): Promise<void>
  onCard(fn: (s: CardState) => void): () => void
  onChanged(fn: () => void): () => void
}
