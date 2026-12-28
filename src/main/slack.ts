import type { Store } from '../core/store'
import { checkChat, slackApi, slackError } from '../core/slack'
import type { Reading, SlackApi } from '../core/slack'
import type { SlackChat, SlackInfo } from '../core/types'
import { deleteSecret, loadSecret, saveSecret } from './secrets'

// One chat per step. 40 requests a minute stays under Slack's limit of 50, however many chats are chosen.
const STEP_MS = 1500
// A chat where people are talking right now is checked every second step.
const ACTIVE_MS = 2 * 60_000

export class SlackService {
  private api: SlackApi | null = null
  private me = ''
  private timer: NodeJS.Timeout | null = null
  private turn = 0
  private steps = 0
  private active: { id: string; at: number } | null = null
  private info: SlackInfo = { state: 'off', team: '', message: '' }

  constructor(
    private store: Store,
    private find: (text: string, now: Date, partner: string, fresh: number) => Promise<Reading>,
    private explain: (e: unknown) => string,
    private onFound: (found: Reading, chat: SlackChat) => void,
    private onChange: () => void
  ) {}

  status(): SlackInfo {
    return this.info
  }

  chosen(): SlackChat[] {
    return JSON.parse(this.store.setting('slack.chats') ?? '[]') as SlackChat[]
  }

  async start(): Promise<void> {
    const token = loadSecret('slack')
    if (token) await this.connect(token, false)
  }

  async connect(token: string, save = true): Promise<SlackInfo> {
    this.stop()
    try {
      const api = slackApi(token)
      const me = await api.me()
      if (save) {
        saveSecret('slack', token)
        // A different account must not inherit the old choice of chats.
        if (this.store.setting('slack.me') !== me.id) this.store.setSetting('slack.chats', '[]')
        this.store.setSetting('slack.me', me.id)
      }
      this.api = api
      this.me = me.id
      // Knowing the user's name lets the shortcut read a whole copied conversation.
      api.name(me.id).then((n) => this.store.setSetting('slack.name', n), () => undefined)
      this.set({ state: 'on', team: me.team, message: '' })
      this.next()
    } catch (e) {
      this.set({ state: 'error', team: '', message: slackError(e) })
      // Saathi may start before the internet is ready, so keep trying a saved token.
      if (!save) this.timer = setTimeout(() => void this.connect(token, false), 30_000)
    }
    return this.info
  }

  disconnect(): void {
    this.stop()
    deleteSecret('slack')
    this.store.setSetting('slack.chats', '[]')
    this.set({ state: 'off', team: '', message: '' })
  }

  async chats(): Promise<SlackChat[]> {
    if (!this.api) return []
    try {
      return await this.api.chats()
    } catch (e) {
      throw new Error(slackError(e))
    }
  }

  choose(chats: SlackChat[]): void {
    const before = new Set(this.chosen().map((c) => c.id))
    // Newly chosen chats start from now, even if they were chosen some time ago.
    for (const c of chats) if (!before.has(c.id)) this.store.setSetting(`slack.last.${c.id}`, null)
    this.store.setSetting('slack.chats', JSON.stringify(chats))
    this.onChange()
  }

  paused(): boolean {
    return this.store.setting('slack.paused') === '1'
  }

  /** Also true while Saathi is turned off. */
  private resting(): boolean {
    return this.paused() || this.store.setting('app.off') === '1'
  }

  /** Forgets where it was, so messages sent while Saathi did not read stay private. */
  startFromNow(): void {
    for (const c of this.chosen()) this.store.setSetting(`slack.last.${c.id}`, null)
  }

  pause(on: boolean): void {
    this.store.setSetting('slack.paused', on ? '1' : null)
    if (!on) this.startFromNow()
    this.onChange()
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.api = null
  }

  private set(info: SlackInfo): void {
    const same = info.state === this.info.state && info.message === this.info.message && info.team === this.info.team
    this.info = info
    if (!same) this.onChange()
  }

  private next(wait = STEP_MS): void {
    const api = this.api
    this.timer = setTimeout(async () => {
      const began = Date.now()
      const delay = await this.step(api!)
      // Skip if Slack was disconnected or reconnected during the check.
      if (this.api === api) this.next(Math.max(100, delay - (Date.now() - began)))
    }, wait)
  }

  private async step(api: SlackApi): Promise<number> {
    if (this.resting()) return STEP_MS
    const chats = this.chosen()
    const busy = this.active && Date.now() - this.active.at < ACTIVE_MS ? chats.find((c) => c.id === this.active!.id) : undefined
    const chat = busy && this.steps++ % 2 === 0 ? busy : chats[this.turn++ % Math.max(chats.length, 1)]
    if (!chat) return STEP_MS
    let analysing = false
    try {
      const cursors = {
        get: (id: string) => this.store.setting(`slack.last.${id}`),
        set: (id: string, ts: string) => this.store.setSetting(`slack.last.${id}`, ts)
      }
      const found = await checkChat(api, this.me, chat, cursors, (text, now, partner, fresh) => {
        analysing = true
        this.active = { id: chat.id, at: Date.now() }
        return this.find(text, now, partner, fresh)
      })
      const wanted = !this.resting() && this.chosen().some((c) => c.id === chat.id)
      if (this.api === api && wanted && (found.drafts.length || found.done.length)) this.onFound(found, chat)
      if (this.api === api) this.set({ ...this.info, state: 'on', message: '' })
      return STEP_MS
    } catch (e) {
      // The chat's place is not moved on, so the same messages are tried again later.
      if (this.api === api) this.set({ ...this.info, state: 'error', message: analysing ? this.explain(e) : slackError(e) })
      return analysing ? 8_000 : 30_000
    }
  }
}
