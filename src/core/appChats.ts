import { createHash } from 'node:crypto'
import { z } from 'zod'
import { plain } from './extract'
import type { AppChat, Draft, Found } from './types'

export const appNames = { whatsapp: 'WhatsApp', instagram: 'Instagram', linkedin: 'LinkedIn', discord: 'Discord' } as const

// Only the helper handles UIA objects. No window titles or edit values cross this boundary.
const part = z.object({
  role: z.enum(['Group', 'Text']),
  text: z.string().max(1500),
  center: z.number().min(0).max(1),
  /** Free space beside the message in the chat: 1 is far right, -1 is far left. */
  lean: z.number().min(-1).max(1)
})
export const Snapshot = z.object({
  app: z.enum(['whatsapp', 'instagram', 'linkedin', 'discord']),
  thread: z.string().min(1).max(256),
  address: z.string().max(512),
  /** The name at the top of the open chat: a person or a group. It stays on this computer. */
  chat: z.string().max(100),
  atEnd: z.boolean(),
  region: z.enum(['window', 'messaging']).optional(),
  /** Counts for the check mode. */
  look: z.string().max(40).optional(),
  rows: z.array(z.object({
    id: z.string().min(1).max(256),
    role: z.enum(['DataItem', 'ListItem', 'Row']),
    editable: z.boolean(),
    discordHeader: z.boolean().optional(),
    discordButton: z.string().max(80).optional(),
    parts: z.array(part).max(32)
  })).max(60)
})
export type Snapshot = z.infer<typeof Snapshot>
export type Switches = Record<'whatsapp' | 'instagram', boolean> & { linkedin?: boolean; discord?: boolean; /** Apps the user also allowed in every supported browser. */ browser?: AppChat[] }

interface Message {
  id: string
  text: string
  sender: 'mine' | 'waiting' | 'unknown'
  author?: string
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
function linkedInRow(row: Snapshot['rows'][number], previous: string, known: string[] = []): { author: string; body: string } {
  const names = new Set<string>()
  let head = false
  const words: string[] = []
  const parts = row.parts.map((p) => ({ label: p.role === 'Group', text: cleanName(p.text) }))
  // The name and the time can also be one piece: "Nila Rao • 7:50 PM". Without the dot, only an exact known name counts.
  const joined = parts.length > 1 ? /^(.{2,80}?)(\s*[·•]\s*|\s+)(\d{1,2}:\d\d(?:\s?[ap]\.?m\.?)?)$/i.exec(parts[0]!.text) : null
  if (joined && clock(joined[3]!) && (known.includes(joined[1]!.toLowerCase()) || (/[·•]/.test(joined[2]!) && personName(joined[1]!)))) {
    parts.splice(0, 1, { label: parts[0]!.label, text: joined[1]! }, { label: false, text: joined[3]! })
  }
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
  let author = head ? (names.size === 1 && !names.has('?') ? [...names][0]! : '') : previous
  if (!head) {
    // On the full Messaging page the time can be missing. The row then starts with two links about one person:
    // "View Priya's profile" and "Priya Shah". One link alone could be a mention inside the message.
    const links = parts.slice(0, parts.findIndex((p) => !p.label)).filter((p) => !aside(p.text)).map((p) => p.text)
    const name = links.at(-1) ?? '', first = plain(name).split(' ')[0]!
    if (links.length >= 2 && personName(name) && links.every((s) => plain(s).split(' ').includes(first)) &&
      links.some((s) => s !== name && plain(s).split(' ').some((w) => !plain(name).split(' ').includes(w)))) author = name
  }
  if (head && !author) {
    // LinkedIn can put more words beside the name, such as "View Priya's profile". The exact name of the user, or of
    // the person at the top of the chat, still counts then. A name that belongs to somebody else keeps it unclear.
    const beside = [...names, ...parts.slice(0, Math.max(time, 0)).filter((p) => !aside(p.text)).map((p) => p.text)].filter((n) => n !== '?')
    const exact = beside.filter((n) => known.includes(n.toLowerCase()))
    const first = plain(exact[0] ?? '').split(' ')[0]!
    if (first && beside.every((n) => plain(n).split(' ').includes(first)) && new Set(exact.map((n) => n.toLowerCase())).size === 1) author = exact[0]!
  }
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

/** For the check mode: what kind of words stand in a row, never the words. */
export function linkedInShape(row: Snapshot['rows'][number], names: string[], chat: string): string {
  const own = names.map((n) => cleanName(n).toLowerCase()).filter(Boolean), other = cleanName(chat).toLowerCase()
  return row.parts.map((p) => {
    const s = cleanName(p.text), low = s.toLowerCase()
    const has = (n: string): boolean => !!n && low.includes(n)
    return (p.role === 'Group' ? 'link:' : '') + (own.includes(low) ? 'ME' : low === other ? 'THEM' : clock(s) ? 'time'
      : / sent the following messages? at/i.test(s) ? 'sent-line' : aside(s) ? 'aside'
      : `${s.split(' ').length}w${own.some(has) ? '+me' : ''}${has(other) ? '+them' : ''}`)
  }).join(' ') || 'empty'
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
    // The first row of a chat is a small profile: the name, "1st" and the job. Nobody said that.
    if (row.parts.some((p) => /(?:^|[·•\s])(?:1st|2nd|3rd\+?)(?: degree connection)?$/i.test(cleanName(p.text)) && p.text.length < 100)
      && !row.parts.some((p) => clock(cleanName(p.text)))) { author = ''; continue }
    const parsed = linkedInRow(row, author, [...own, cleanName(snapshot.chat).toLowerCase()].filter(Boolean))
    author = parsed.author
    if (!parsed.body) continue
    const sender = whoIs(author, own, snapshot.chat)
    result.push({ id: row.id, text: parsed.body.slice(0, 1200), sender, person: sender === 'waiting' ? author : '' })
  }
  return result
}

const discordRoute = /^https:\/\/discord\.com\/channels\/(@me|\d{1,24})\/(\d{1,24})(?:\/\d{1,24})?\/?$/
const discordClock = /(?:(?:today|yesterday|\w+day)\s+(?:at\s+)?|\d{1,4}[./-]\d{1,2}[./-]\d{1,4}[, ]+(?:at\s+)?)?\b\d{1,2}:\d\d(?::\d\d)?(?:\s?[ap]\.?m\.?)?/i

const WORDS_OF_DISCORD = /^(?:reply|react|add reaction|edit|more|today|yesterday|edited|\(edited\)|unknown|message|forward|you|app|bot|new)$/i
/** Discord names may have emoji and signs in them, such as "Raj ⚡ | dev". */
const discordName = (s: string): string => (/[\p{L}\p{N}]/u.test(s) && s.length <= 80 && !WORDS_OF_DISCORD.test(s) && !/^\d+$/.test(s) ? s : '')
/** What is left of a label without its time, such as "Nila" of "Nila Today at 10:30 AM". */
const untimed = (s: string): string => s.replace(discordClock, ' ').replace(/[\s,[\]·—–-]+$|^[\s,[\]·—–-]+/gu, '').trim()
/** Only days, months, years and clock times, such as "Tuesday, 29 December 2026 at 03:52". */
const isTime = (s: string): boolean => (untimed(s).match(/[\p{L}\p{N}]+/gu) ?? []).every((w) =>
  /^(?:today|yesterday|at|on|(?:mon|tue|tues|wed|wednes|thu|thur|thurs|fri|sat|satur|sun)(?:day)?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)|january|february|march|april|june|july|august|september|october|november|december|\d{1,2}(?:st|nd|rd|th)?|\d{4}|am|pm)$/i.test(w))

/** The button of the first message in a group is the name. The next ones have it only in the name of their group,
 * which is "name , message , time". A name is never carried over a gap. */
function discordAuthor(row: Snapshot['rows'][number], body: string, previous: string): string {
  const label = cleanName(row.parts.find((p) => p.role === 'Group')?.text ?? '')
  const button = row.discordHeader ? discordName(cleanName(row.discordButton ?? '')) : ''
  const at = label.indexOf(body)
  // The words around the message are a name and a time, in either order.
  const around = at < 0 ? [] : [label.slice(0, at), label.slice(at + body.length)].flatMap((s) => s.split(',')).map((s) => s.trim())
  const names = [...new Set(around.filter((s) => s && !isTime(s)).map(untimed).filter(discordName))]
  // The button is the name, unless the label clearly shows somebody else.
  if (button) return !names.length || names.some((n) => n.includes(button) || button.includes(n)) ? button : ''
  if (names.length === 1) return names[0]!
  if (previous && !row.discordHeader && (!label || label.startsWith(previous) || names.includes(previous))) return previous
  return ''
}

function discordMessages(snapshot: Snapshot, names: string[], learned: string): Message[] {
  if (!discordRoute.test(snapshot.address)) return []
  const direct = discordRoute.exec(snapshot.address)![1] === '@me'
  const own = [...names, learned].map(n => cleanName(n).toLowerCase()).filter(Boolean)
  const result: Message[] = []
  let author = ''
  for (const row of snapshot.rows) {
    if (row.editable || row.role !== 'ListItem') { author = ''; continue }
    const values = row.parts.filter(p => p.role === 'Text').map(p => cleanName(p.text)).filter(Boolean)
    // An emoji, a bold word or a mention cuts a message into pieces. Times and "(edited)" are not part of it.
    const time = (v: string): boolean => discordClock.test(v) && isTime(v)
    const body = values.filter((v, k) => !(time(v) && k < values.length - 1) && !/^\(edited\)$/i.test(v) && /[\p{L}\p{N}]/u.test(v)).join(' ')
    if (!body || metadata.test(body) || time(body)) {
      // A picture in between: the same person may go on after it.
      if (!values.length) author = ''
      continue
    }
    author = discordAuthor(row, body, author)
    const sender = !author ? 'unknown' : own.includes(author.toLowerCase()) ? 'mine'
      // In a private chat, the person at the top is never the user.
      : learned || (direct && author.toLowerCase() === cleanName(snapshot.chat).toLowerCase()) ? 'waiting' : 'unknown'
    result.push({ id: row.id, text: body.slice(0, 1200), sender, author, person: sender === 'waiting' ? author : '' })
  }
  return result
}

/** Structural labels count as sender evidence. Words in a message never do. */
export function messages(snapshot: Snapshot, names: string[] = [], discordName = ''): Message[] {
  if (snapshot.app === 'discord') return discordMessages(snapshot, names, discordName)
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
  // Runtime IDs are local to a channel. Keep only hashes across short chat switches.
  private discordSeen = new Set<string>()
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

  read(frame: Snapshot | null, enabled: Switches, now = Date.now(), names: string[] = [], discordName = ''): Candidate[] {
    if (!frame) {
      this.awaySince ||= now
      return []
    }
    if (!enabled[frame.app]) {
      this.leave()
      return []
    }
    if (!frame.atEnd) return []
    const rows = messages(frame, names, discordName)
    const route = frame.app === 'discord' ? discordRoute.exec(frame.address) : null
    const scope = digest(frame.app + '|' + (direct.exec(frame.address)?.[1] ?? '') + '|' + (route ? route[1] + '/' + route[2] : frame.thread) + (frame.app === 'linkedin' ? '|' + frame.chat : ''))
    if (scope !== this.scope || (this.awaySince && now - this.awaySince > AWAY_MS)) this.leave()
    this.awaySince = 0
    const keys = rows.map((m) => digest(m.text.normalize('NFKC')))
    const ids = rows.map((m) => digest(m.id))
    const discordIds = route ? ids.map(id => digest(scope + '|' + id)) : []
    const previous = this.known(keys, ids)
    const fresh: Candidate[] = []
    if (previous >= 0) for (const [i, message] of rows.entries()) {
      // A message that was edited keeps its ID, and is not new.
      if (i <= previous || this.seen.has(ids[i]!) || !worthChecking(message.text)) continue
      // A server message must be positively identified as mine before analysis.
      if (route && this.discordSeen.has(discordIds[i]!)) continue
      if (route && route[1] !== '@me' && message.sender !== 'mine') continue
      const shown = rows.slice(Math.max(0, i - 3), i + 1)
      const contacts = route?.[1] === '@me' ? rows.slice(0, i) : shown.slice(0, -1)
      const others = route
        ? new Set(contacts.filter(m => m.sender !== 'mine' && m.author && m.author !== message.author).map(m => m.author!))
        : new Set(shown.map((m) => m.person).filter(Boolean))
      if (route && contacts.some(m => !m.author)) others.clear()
      fresh.push({ app: frame.app, message, input: shown.map(line).join('\n'), partner: others.size === 1 ? [...others][0]! : '', chat: route && route[1] !== '@me' && frame.chat ? '#' + chatName(frame.chat).replace(/^#/, '') : chatName(frame.chat) })
    }
    this.scope = scope
    this.last = keys
    for (const id of discordIds) this.discordSeen.add(id)
    for (const id of ids) this.seen.add(id)
    return fresh
  }
}

/** "Tum kal file bhej dena" asks somebody else. Nobody has promised anything yet. */
const ASKS = / (?:(?:bhej|kar|de|bata|likh|la|dila|dekh|send) ?(?:dena|dijiye|dijiyega|dijiega|do na|de na)|bhejna please|please send|can you|could you) /
const WILL = / (?:\S*(?:unga|ungi|oonga|oongi|enge|engi)|i will|ill|i ll|we will|haan|ha|ok|okay|sure|yes) /

/** The model sometimes answers only about the older lines. Then the new message is worth one more look, alone. */
export const lookAgain = (candidate: Candidate, drafts: Draft[], cards: Found[]): string | null =>
  drafts.length && !cards.length && WILL.test(' ' + plain(candidate.message.text) + ' ') && candidate.input.includes('\n') ? line(candidate.message) : null

/** A promise quoted from context is old. The model cannot supply a sender or a contact. */
export function appDrafts(candidate: Candidate, drafts: Draft[]): Found[] {
  const { app, message } = candidate
  const text = ' ' + plain(message.text) + ' '
  if (ASKS.test(text) && !WILL.test(text)) return []
  const person = message.sender === 'unknown' ? '' : message.sender === 'mine' ? (app === 'linkedin' ? personName(candidate.chat) : candidate.partner) : message.person
  /** A channel is a place and nobody's name. */
  const channel = app === 'discord' && candidate.chat.startsWith('#')
  // Some apps lose a space while typing ("I willsend it"), and the model may put it back.
  const tight = (s: string): string => plain(s).replaceAll(' ', '')
  const said = (quote: string): boolean => !!plain(quote) && (text.includes(' ' + plain(quote) + ' ') || (tight(quote).length >= 12 && tight(message.text).includes(tight(quote))))
  return drafts.filter((d) => said(d.quote)).map((d) => ({
    // Words of nobody explain nothing on the card.
    ...d, context: /^(?:Unknown|Other person):/.test(d.context) ? '' : d.context, source: app, app: appNames[app],
    // In a group, the person and the group have different names, and the card shows both.
    place: channel || (person && candidate.chat && person !== candidate.chat) ? `${appNames[app]} · ${candidate.chat}` : appNames[app],
    person: app === 'linkedin' || channel ? person : person || candidate.chat,
    direction: message.sender === 'unknown' ? d.direction : message.sender,
    ...(app === 'discord' && message.sender === 'unknown' && message.author ? { discordAuthor: message.author } : {}),
    ...(message.sender === 'unknown' ? { needsDirection: true } : {})
  }))
}
