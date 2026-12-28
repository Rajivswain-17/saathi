import { WebClient } from '@slack/web-api'
import type { DoneNote } from './done'
import type { Draft, SlackChat } from './types'

/** What new messages contain: new promises, and promises that are finished. */
export interface Reading {
  drafts: Draft[]
  done: DoneNote[]
}
import { plain } from './extract'

export interface Message {
  ts: string
  user: string
  text: string
}

/** The few Slack calls Saathi needs. All of them only read. */
export interface SlackApi {
  me(): Promise<{ id: string; team: string }>
  chats(): Promise<SlackChat[]>
  name(userId: string): Promise<string>
  /** Messages after `after`, up to and including `until`, or simply the newest ones. Oldest first. */
  history(chat: string, range: { after: string } | { until: string } | 'newest', limit: number): Promise<Message[]>
}

export function slackApi(token: string, options?: ConstructorParameters<typeof WebClient>[1]): SlackApi {
  const web = new WebClient(token, { retryConfig: { retries: 2 }, ...options })
  const names = new Map<string, string>()
  const name = async (id: string): Promise<string> => {
    const known = names.get(id)
    if (known) return known
    const { user } = await web.users.info({ user: id })
    const found = user?.profile?.display_name || user?.real_name || user?.name || 'Someone'
    names.set(id, found)
    return found
  }
  return {
    name,
    async me() {
      const r = await web.auth.test()
      return { id: r.user_id ?? '', team: r.team ?? 'Slack' }
    },
    async chats() {
      const out: SlackChat[] = []
      let cursor: string | undefined
      do {
        const r = await web.users.conversations({ types: 'public_channel,private_channel,im,mpim', exclude_archived: true, limit: 200, cursor })
        for (const c of r.channels ?? []) {
          if (!c.id || c.user === 'USLACKBOT') continue
          if (c.is_im) out.push({ id: c.id, name: await name(c.user ?? ''), direct: true })
          else out.push({ id: c.id, name: c.is_mpim ? 'Group message' : `#${c.name ?? 'channel'}`, direct: false })
        }
        cursor = r.response_metadata?.next_cursor || undefined
      } while (cursor && out.length < 400)
      return out.sort((a, b) => Number(b.direct) - Number(a.direct) || a.name.localeCompare(b.name))
    },
    async history(channel, range, limit) {
      const r = await web.conversations.history(
        range === 'newest' ? { channel, limit }
          : 'after' in range ? { channel, oldest: range.after, limit }
            : { channel, latest: range.until, inclusive: true, limit }
      )
      return (r.messages ?? [])
        // Joins, bots and edits are not people talking.
        .filter((m) => m.ts && m.user && m.text && !m.bot_id && (!m.subtype || m.subtype === 'file_share' || m.subtype === 'thread_broadcast'))
        .map((m) => ({ ts: m.ts!, user: m.user!, text: m.text! }))
        .reverse()
    }
  }
}

const RESERVED = new Set(['you', 'me', 'main'])

/** A chat name must not be able to pass as the user, or to add a second line. */
export function safeName(name: string): string {
  const clean = name.replace(/[:\s]+/g, ' ').trim().slice(0, 40).trim() || 'Someone'
  return RESERVED.has(plain(clean)) ? `${clean} (Slack)` : clean
}

export async function cleanText(text: string, name: SlackApi['name']): Promise<string> {
  let out = text
  for (const [tag, id] of text.matchAll(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g)) out = out.replace(tag, `@${safeName(await name(id!))}`)
  return out
    .replace(/<(?:[^>|]*)\|([^>]+)>/g, '$1')
    .replace(/<([^>]+)>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

const DAY = 86_400_000
const toTs = (ms: number): string => (ms / 1000).toFixed(6)

export interface Cursors {
  get(chat: string): string | null
  set(chat: string, ts: string): void
}

/** Reads one chosen chat and returns promises made in messages Saathi has not seen before. */
export async function checkChat(
  api: SlackApi, me: string, chat: SlackChat, cursors: Cursors,
  find: (text: string, now: Date, partner: string, fresh: number) => Promise<Reading>, now = Date.now()
): Promise<Reading> {
  const last = cursors.get(chat.id)
  if (last === null) {
    // First look at this chat: start from now, and leave old messages alone.
    cursors.set(chat.id, toTs(now))
    return { drafts: [], done: [] }
  }
  const after = Number(last) * 1000 < now - 2 * DAY ? toTs(now - 2 * DAY) : last
  // One request brings both the new messages and the few before them.
  const recent = await api.history(chat.id, 'newest', 20)
  let fresh = recent.filter((m) => Number(m.ts) > Number(after))
  let old = recent.slice(0, recent.length - fresh.length).slice(-6)
  if (fresh.length && !old.length) {
    // Many messages came at once, so ask for the ones that did not fit.
    fresh = await api.history(chat.id, { after }, 50)
    old = await api.history(chat.id, { until: after }, 6)
  }
  const newest = fresh.at(-1)
  if (!newest) return { drafts: [], done: [] }

  const line = async (m: Message): Promise<string> =>
    `${m.user === me ? 'You' : safeName(await api.name(m.user))}: ${(await cleanText(m.text, api.name)).slice(0, 700)}`
  const freshLines = await Promise.all(fresh.map(line))
  // The newest messages matter most if a busy chat is over the limit.
  const text = [...(await Promise.all(old.map(line))), ...freshLines].join('\n').slice(-6000)

  const found = await find(text, new Date(Number(newest.ts) * 1000), chat.direct ? chat.name : '', fresh.length)
  cursors.set(chat.id, newest.ts)
  const said = ` ${plain(freshLines.join('\n'))} `
  const isNew = (d: { quote: string }): boolean => said.includes(` ${plain(d.quote)} `)
  const named = (d: Draft): Draft => (chat.direct && !d.person ? { ...d, person: safeName(chat.name) } : d)
  return { drafts: found.drafts.filter(isNew).map(named), done: found.done }
}

export function slackError(e: unknown): string {
  const code = (e as { data?: { error?: string } } | null)?.data?.error
  if (code === 'invalid_auth' || code === 'not_authed' || code === 'token_revoked' || code === 'account_inactive') return 'Slack did not accept this token. Copy the User OAuth Token again.'
  if (code === 'missing_scope') return 'The Slack app is missing a permission. Create it again: open Connections and click “Create the Slack app”.'
  if (code) return `Slack said: ${code.replace(/_/g, ' ')}.`
  if (e instanceof Error && e.message.startsWith('This computer')) return e.message
  return 'Could not reach Slack. Check your internet connection.'
}

/** The app a user creates in their own Slack workspace. It can only read. The same text is in docs/slack.md. */
export const MANIFEST = {
  "display_information": {
    "name": "Saathi",
    "description": "Remembers the promises you make in chats you choose"
  },
  "oauth_config": {
    "scopes": {
      "user": [
        "channels:history",
        "channels:read",
        "groups:history",
        "groups:read",
        "im:history",
        "im:read",
        "mpim:history",
        "mpim:read",
        "users:read"
      ]
    }
  },
  "settings": {
    "org_deploy_enabled": false,
    "socket_mode_enabled": false,
    "token_rotation_enabled": false
  }
}

/** Slack's page for a new app, with everything filled in. */
export const newAppUrl = (): string => `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(MANIFEST))}`
