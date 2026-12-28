import { createHash } from 'node:crypto'
import { z } from 'zod'
import { plain } from './extract'
import type { AppChat, Draft, Found } from './types'

export const appNames = { whatsapp: 'WhatsApp', instagram: 'Instagram' } as const

// Only the helper handles UIA objects. No window titles or edit values cross this boundary.
const part = z.object({
  role: z.enum(['Group', 'Text']),
  text: z.string().max(1500),
  center: z.number().min(0).max(1),
  // Empty space on each side of the bubble, as fractions of the visible chat pane.
  space: z.object({ left: z.number().min(0).max(1), right: z.number().min(0).max(1) }).optional()
})
export const Snapshot = z.object({
  app: z.enum(['whatsapp', 'instagram']),
  thread: z.string().min(1).max(256),
  address: z.string().max(512),
  atEnd: z.boolean(),
  rows: z.array(z.object({
    id: z.string().min(1).max(256),
    role: z.enum(['DataItem', 'ListItem', 'Row']),
    editable: z.boolean(),
    parts: z.array(part).max(32)
  })).max(60)
})
export type Snapshot = z.infer<typeof Snapshot>
export type Switches = Record<AppChat, boolean>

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
}

const direct = /^https:\/\/(?:www\.)?instagram\.com\/direct\/t\/([a-zA-Z0-9_-]+)\/?$/
const metadata = /^(?:\d{1,2}[:.]\d{2}(?:\s?[ap]\.?m\.?)?|sent|delivered|read|seen|edited|forwarded|today|yesterday|you sent|you:)$/i

export function isChat(snapshot: Snapshot): boolean {
  return snapshot.app === 'whatsapp' ? snapshot.address === '' : direct.test(snapshot.address)
}

function instagramSide(bubble: z.infer<typeof part>): Message['sender'] {
  // Older row providers only supplied a point, so require a much clearer side there.
  const { left, right } = bubble.space ?? { left: bubble.center - .30, right: 1 - bubble.center }
  if (Math.abs(left - right) <= (bubble.space ? .05 : .30)) return 'unknown'
  return left > right ? 'mine' : 'waiting'
}

/** Structural labels count as sender evidence. Words in a message never do. */
export function messages(snapshot: Snapshot): Message[] {
  if (!isChat(snapshot)) return []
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
      const side = instagramSide(bubble)
      if (!labels.length) sender = side
      else if (side === 'unknown' || side !== sender) {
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

const digest = (value: string): string => createHash('sha256').update(value).digest('base64url')
const line = (m: Message): string => (m.sender === 'mine' ? 'You' : m.sender === 'unknown' ? 'Unknown' : m.person || 'Other person') + ': ' + m.text

/** Only a continuous view with a known previous tail is evidence of an append.
 * Keep fingerprints, not chat histories. Changing views establishes a new baseline.
 * A virtualized row may get a new runtime ID, so deduplication also checks its text. */
export class ChatTimeline {
  private seen = new Set<string>()
  private seenRows = new Set<string>()
  private tail = ''

  leave(): void {
    this.tail = ''
  }

  read(frame: Snapshot | null, enabled: Switches): Candidate[] {
    if (!frame || !enabled[frame.app]) {
      this.leave()
      return []
    }
    const rows = messages(frame)
    // WhatsApp exposes no stable conversation ID. Err on the side of skipping
    // identical text across its chats instead of uploading the same row twice.
    const scope = frame.app + '|' + (direct.exec(frame.address)?.[1] ?? '')
    const keys = rows.map((m) => digest(scope + '|' + m.text.normalize('NFKC')))
    const ids = rows.map((m) => digest(scope + '|' + frame.thread + '|' + m.id))
    const anchors = ids.map((id, i) => id + keys[i])
    const previous = anchors.lastIndexOf(this.tail)
    this.tail = frame.atEnd ? anchors.at(-1) ?? '' : ''
    const fresh: Candidate[] = []
    for (const [i, message] of rows.entries()) {
      const key = keys[i]!
      const id = ids[i]!
      const repeated = this.seen.has(key) || this.seenRows.has(id)
      this.seen.add(key)
      this.seenRows.add(id)
      if (repeated || !frame.atEnd || previous < 0 || i <= previous || !worthChecking(message.text)) continue
      const input = rows.slice(Math.max(0, i - 3), i + 1).map(line).join('\n')
      fresh.push({ app: frame.app, message, input })
    }
    return fresh
  }
}

/** A promise quoted from context is old. The model cannot supply a sender or a contact. */
export function appDrafts(candidate: Candidate, drafts: Draft[]): Found[] {
  const { app, message } = candidate
  const text = ' ' + plain(message.text) + ' '
  return drafts.filter((d) => plain(d.quote) && text.includes(' ' + plain(d.quote) + ' ')).map((d) => ({
    ...d, source: app, app: appNames[app], place: appNames[app], person: message.person,
    direction: message.sender === 'unknown' ? d.direction : message.sender,
    ...(message.sender === 'unknown' ? { needsDirection: true } : {})
  }))
}
