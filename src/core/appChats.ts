import { createHash } from 'node:crypto'
import { z } from 'zod'
import { plain } from './extract'
import type { AppChat, Draft, Found } from './types'

export const appNames = { whatsapp: 'WhatsApp', instagram: 'Instagram', linkedin: 'LinkedIn' } as const

// Only the helper handles UIA objects. No window titles or edit values cross this boundary.
const part = z.object({
  role: z.enum(['Group', 'Text']),
  text: z.string().max(1500),
  center: z.number().min(0).max(1),
  /** Free space beside the message in the chat: 1 is far right, -1 is far left. */
  lean: z.number().min(-1).max(1)
})
export const Snapshot = z.object({
  app: z.enum(['whatsapp', 'instagram', 'linkedin']),
  thread: z.string().min(1).max(256),
  address: z.string().max(512),
  /** The name at the top of the open chat: a person or a group. It stays on this computer. */
  chat: z.string().max(100),
  atEnd: z.boolean(),
  region: z.enum(['window', 'messaging']).optional(),
  rows: z.array(z.object({
    id: z.string().min(1).max(256),
    role: z.enum(['DataItem', 'ListItem', 'Row']),
    editable: z.boolean(),
    parts: z.array(part).max(32)
  })).max(60)
})
export type Snapshot = z.infer<typeof Snapshot>
export type Switches = Record<'whatsapp' | 'instagram', boolean> & { linkedin?: boolean }

interface Message {
  id: string
  text: string
  sender: 'mine' | 'waiting' | 'unknown'
  person: string
}

export interface Candidate {
  app: AppChat
  message: Message
  input: string
  /** The one other person who wrote just before, from the app's own labels. Empty when there are more or none. */
  partner: string
  /** The name at the top of the chat. */
  chat: string
}

const direct = /^https:\/\/(?:www\.)?instagram\.com\/direct\/t\/([a-zA-Z0-9_-]+)\/?$/
const metadata = /^(?:\d{1,2}[:.]\d{2}(?:\s?[ap]\.?m\.?)?|sent|delivered|read|seen|edited|forwarded|(?:today|yesterday|mon|tue|wed|thu|fri|sat|sun)(?:\s(?:at\s)?\d{1,2}[:.]\d{2}(?:\s?[ap]\.?m\.?)?)?|you sent|you:|\d+ unread messages?)$/i

const cleanName = (s: string) => s.normalize('NFKC').replace(/\s+/gu, ' ').trim()
const personName = (s: string) => /^[\p{L}][\p{L}\p{M} .’'-]{0,78}$/u.test(s) &&
  !metadata.test(s) && !/^(?:linkedin|messaging|conversation|online|active now|you|unknown|member|linkedin member)$/i.test(s) ? s : ''

const clock = (s: string): boolean => /^(?:[·•]\s*)?(?:[01]?\d|2[0-3]):[0-5]\d(?:\s?[ap]\.?m\.?)?$/i.test(s)
/** "(He/Him)", "Today", "Dec 28" and dots stand between the name and the message. */
const aside = (s: string): boolean => !/[\p{L}\p{N}]/u.test(s) || metadata.test(s) || /^\([^)]*\)$/.test(s) ||
  /^(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}(?:, \d{4})?)$/i.test(s)

/** The first message of a group shows a name and a time, and the next ones show neither. LinkedIn may also say
 * "Priya Shah sent the following message at 2:40 PM" for screen readers. Two different names, or a time without
 * a name, mean that the sender is not known. */
function linkedInRow(row: Snapshot['rows'][number], previous: string): { author: string; body: string } {
  const names = new Set<string>()
  let head = false
  const words: string[] = []
  const parts = row.parts.map((p) => ({ label: p.role === 'Group', text: cleanName(p.text) }))
  const time = parts.findIndex((p) => clock(p.text))
  for (const [i, p] of parts.entries()) {
    const told = /^(.+?) sent the following messages? at\b/i.exec(p.text)?.[1]
    if (told) {
      head = true
      if (personName(told)) names.add(personName(told))
    } else if (clock(p.text)) head = true
    else if (aside(p.text)) continue
    // Above the time there is only the name. A link in the message itself is not a sender.
    else if (time > i) names.add(personName(p.text) || '?')
    else if (!p.label) words.push(p.text)
  }
  const author = head ? (names.size === 1 && !names.has('?') ? [...names][0]! : '') : previous
  return { author, body: words.at(-1) ?? '' }
}

/** Saathi may know only "Rajiv", and LinkedIn may spell a name differently. The person at the top of the chat is
 * never the user. Anybody else, as in a group, could be the user under another name, so then the card asks. */
function whoIs(author: string, own: string[], chat: string): Message['sender'] {
  const name = author.toLowerCase(), other = cleanName(chat).toLowerCase()
  if (!name || !own.length) return 'unknown'
  if (name === other) return 'waiting'
  if (own.includes(name)) return 'mine'
  return other && own.some((n) => n.length > 2 && n.split(' ').every((w) => name.split(' ').includes(w))) ? 'mine' : 'unknown'
}

function linkedInMessages(snapshot: Snapshot, names: string[]): Message[] {
  if (!/^https:\/\/www\.linkedin\.com\/[^\s\\]*$/.test(snapshot.address) ||
    (snapshot.region !== 'window' && !(snapshot.region === 'messaging' && snapshot.address.startsWith('https://www.linkedin.com/messaging/')))) return []
  const own = names.map(n => cleanName(n).toLowerCase()).filter(Boolean)
  const result: Message[] = []
  let author = ''
  for (const row of snapshot.rows) {
    if (row.editable || row.role !== 'ListItem') { author = ''; continue }
    // An empty row was cut off or hidden, so the next one has no known sender.
    if (!row.parts.length) { author = ''; continue }
    const parsed = linkedInRow(row, author)
    author = parsed.author
    if (!parsed.body) continue
    const sender = whoIs(author, own, snapshot.chat)
    result.push({ id: row.id, text: parsed.body.slice(0, 1200), sender, person: sender === 'waiting' ? author : '' })
  }
  return result
}

/** Structural labels count as sender evidence. Words in a message never do. */
export function messages(snapshot: Snapshot, names: string[] = []): Message[] {
  if (snapshot.app === 'linkedin') return linkedInMessages(snapshot, names)
  if (snapshot.app === 'instagram' && !direct.test(snapshot.address)) return []
  if (snapshot.app === 'whatsapp' && snapshot.address !== '') return []
  const out: Message[] = []
  for (const row of snapshot.rows) {
    if (row.editable || (row.role !== 'DataItem' && !(snapshot.app === 'instagram' && (row.role === 'ListItem' || row.role === 'Row')))) continue
    const labels = row.parts.filter((p) => p.role === 'Group').map((p) => p.text.trim())
    const body = row.parts.filter((p) => p.role === 'Text' && !metadata.test(p.text.trim()) && p.text.trim())
    if (!body.length) continue
    // Ignore a message preview on the left, and use the text bounds, not a full-width row.
    const bubble = body.at(-1)!
    if (bubble.center < 0.30) continue
    const text = bubble.text.replace(/[\u200e\u200f]/g, '').replace(/\s+/gu, ' ').trim().slice(0, 1200)
    let sender: Message['sender'] = 'unknown'
    let person = ''
    const self = labels.some((s) => /^You(?::| sent:?)$/i.test(s))
    const others = labels.filter((s) => !/^(?:You|Reply|Forwarded|Edited|Message|Status|Sent|Read|Delivered|Seen|Unknown)\b/i.test(s) &&
      /^[\p{L}][\p{L}\p{M} .’'-]{0,78}:$/u.test(s))
    if (self && !others.length) sender = 'mine'
    else if (!self && others.length === 1) {
      sender = 'waiting'
      person = others[0]!.slice(0, -1).trim()
    }
    if (snapshot.app === 'instagram') {
      // A long message is not far to the right, but it still has more free space on its left.
      const side = bubble.lean >= 0.25 ? 'mine' : bubble.lean <= -0.25 ? 'waiting' : 'unknown'
      if (!labels.length) sender = side
      else if (side !== 'unknown' && side !== sender) {
        sender = 'unknown'
        person = ''
      }
    }
    out.push({ id: row.id, text, sender, person })
  }
  return out
}

export function worthChecking(text: string): boolean {
  const words = text.split(/\s+/u).filter((w) => /[\p{L}\p{N}]/u.test(w))
  return words.length >= 3 && /\p{L}/u.test(text) && words.some((w) => !/^(?:ok|okay|k)$/.test(plain(w)))
}

/** Words that an app shows at the top when it has no name there. */
const chatName = (s: string): string => (/^(?:online|typing.*|last seen.*|active.*|click here.*|tap here.*|instagram|whatsapp|messages?|chats?|search)$/i.test(s.trim()) ? '' : s.trim().slice(0, 80))

const digest = (value: string): string => createHash('sha256').update(value).digest('base64url')
const line = (m: Message): string => (m.sender === 'mine' ? 'You' : m.sender === 'unknown' ? 'Unknown' : m.person || 'Other person') + ': ' + m.text

/** A click on the popup, or a quick look at another window, does not start the chat again. */
const AWAY_MS = 60_000

/** Finds new messages by comparing the chat with how it looked before. Only fingerprints are kept, never the chat.
 * The order of the words on screen decides, because apps give a message a new ID after it is sent.
 * Without a clear match, everything on screen counts as old. */
export class ChatTimeline {
  private scope = ''
  private last: string[] = []
  private seen = new Set<string>()
  private awaySince = 0

  /** Forgets the chat. What is on screen next is old. */
  leave(): void {
    this.scope = ''
    this.last = []
    this.seen.clear()
    this.awaySince = 0
  }

  /** Where the known messages end in the new view, or -1. */
  private known(keys: string[], ids: string[]): number {
    const old = this.last
    for (let end = keys.length - 1; end >= 0; end--) {
      const depth = Math.min(old.length, end + 1, 4)
      // One short word can be in any chat, so alone it must also be the very same message.
      if (depth < 2 && old.length > 1 && !this.seen.has(ids[end]!)) break
      let same = 0
      while (same < depth && keys[end - same] === old[old.length - 1 - same]) same++
      if (depth > 0 && same === depth) return end
    }
    return -1
  }

  read(frame: Snapshot | null, enabled: Switches, now = Date.now(), names: string[] = []): Candidate[] {
    if (!frame) {
      this.awaySince ||= now
      return []
    }
    if (!enabled[frame.app]) {
      this.leave()
      return []
    }
    if (!frame.atEnd) return []
    const rows = messages(frame, names)
    const scope = digest(frame.app + '|' + (direct.exec(frame.address)?.[1] ?? '') + '|' + frame.thread + (frame.app === 'linkedin' ? '|' + frame.chat : ''))
    if (scope !== this.scope || (this.awaySince && now - this.awaySince > AWAY_MS)) this.leave()
    this.awaySince = 0
    const keys = rows.map((m) => digest(m.text.normalize('NFKC')))
    const ids = rows.map((m) => digest(m.id))
    const previous = this.known(keys, ids)
    const fresh: Candidate[] = []
    if (previous >= 0) for (const [i, message] of rows.entries()) {
      // A message that was edited keeps its ID, and is not new.
      if (i <= previous || this.seen.has(ids[i]!) || !worthChecking(message.text)) continue
      const shown = rows.slice(Math.max(0, i - 3), i + 1)
      const others = new Set(shown.map((m) => m.person).filter(Boolean))
      fresh.push({ app: frame.app, message, input: shown.map(line).join('\n'), partner: others.size === 1 ? [...others][0]! : '', chat: chatName(frame.chat) })
    }
    this.scope = scope
    this.last = keys
    for (const id of ids) this.seen.add(id)
    return fresh
  }
}

/** "Tum kal file bhej dena" asks somebody else. Nobody has promised anything yet. */
const ASKS = / (?:(?:bhej|kar|de|bata|likh|la|dila|dekh|send) ?(?:dena|dijiye|dijiyega|dijiega|do na|de na)|bhejna please|please send|can you|could you) /
const WILL = / (?:\S*(?:unga|ungi|oonga|oongi|enge|engi)|i will|ill|i ll|we will|haan|ha|ok|okay|sure|yes) /

/** A promise quoted from context is old. The model cannot supply a sender or a contact. */
export function appDrafts(candidate: Candidate, drafts: Draft[]): Found[] {
  const { app, message } = candidate
  const text = ' ' + plain(message.text) + ' '
  if (ASKS.test(text) && !WILL.test(text)) return []
  const person = message.sender === 'unknown' ? '' : message.sender === 'mine' ? (app === 'linkedin' ? personName(candidate.chat) : candidate.partner) : message.person
  return drafts.filter((d) => plain(d.quote) && text.includes(' ' + plain(d.quote) + ' ')).map((d) => ({
    ...d, source: app, app: appNames[app],
    // In a group, the person and the group have different names, and the card shows both.
    place: person && candidate.chat && person !== candidate.chat ? `${appNames[app]} · ${candidate.chat}` : appNames[app],
    person: app === 'linkedin' ? person : person || candidate.chat,
    direction: message.sender === 'unknown' ? d.direction : message.sender,
    ...(message.sender === 'unknown' ? { needsDirection: true } : {})
  }))
}
