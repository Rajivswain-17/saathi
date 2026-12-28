import { localDate } from './time'
import type { Commitment } from './types'
import { LIST_SIZE, taskLine } from './voice'

export interface BriefSettings {
  on: boolean
  /** "09:00", in 24-hour local time. */
  time: string
  weekdays: boolean
}

/** A brief that could not be given on time is still useful for this long. After that the day has moved on. */
const LATE_MS = 4 * 60 * 60_000

const timeOn = (time: string, day: Date): Date => {
  const [h, m] = time.split(':').map(Number)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m)
}
const runsOn = (s: BriefSettings, day: Date): boolean => !s.weekdays || (day.getDay() !== 0 && day.getDay() !== 6)

/** `last` is the day of the last brief, so it is given once a day. */
export function briefDue(s: BriefSettings, last: string | null, now: Date): boolean {
  if (!s.on || last === localDate(now) || !runsOn(s, now)) return false
  const late = now.getTime() - timeOn(s.time, now).getTime()
  return late >= 0 && late < LATE_MS
}

/** When the next brief comes, for the settings page. */
export function nextBrief(s: BriefSettings, last: string | null, now: Date): Date {
  for (let i = 0; ; i++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i)
    const at = timeOn(s.time, day)
    if (runsOn(s, day) && last !== localDate(day) && (at > now || briefDue({ ...s, on: true }, last, now))) return at
  }
}

/** What Saathi says, and the promises in it in the same order. From 5 pm it is about tomorrow too. */
export function brief(all: Commitment[], name: string, now = new Date()): { text: string; items: Commitment[] } {
  const hour = now.getHours()
  const hello = `Good ${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}${name && ` ${name}`}!`
  const mine = all.filter((c) => c.status === 'pending' && c.direction === 'mine' && c.dueAt).sort((a, b) => a.dueAt!.localeCompare(b.dueAt!))
  const evening = hour >= 17
  const tomorrow = localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
  const last = evening ? tomorrow : localDate(now)
  const late = mine.filter((c) => new Date(c.dueAt!) < now)
  const coming = mine.filter((c) => new Date(c.dueAt!) >= now && c.dueAt!.slice(0, 10) <= last)
  const when = evening ? 'until tomorrow night' : 'for today'
  const items = [...coming, ...late].slice(0, LIST_SIZE)
  const count = (n: number, what: string): string => `${n === 1 ? 'one' : n} ${what}${n === 1 ? '' : 's'}`
  const start = coming.length ? `You have ${count(coming.length, 'promise')} ${when}${late.length ? `, and ${count(late.length, 'late promise')}` : ''}.`
    : late.length ? `You have nothing new ${when}, but ${count(late.length, 'promise')} ${late.length === 1 ? 'is' : 'are'} late.`
    : `You have no promises ${when}.`
  const more = coming.length + late.length - items.length
  const next = !coming.length && !late.length && mine[0] ? ` The next one is ${taskLine(mine[0], now).replace(/^You (?:have|promised(?: on [A-Za-z]+)?) to /, 'to ')}` : ''
  return { text: `${hello} ${start}${items.map((c) => ` ${taskLine(c, now)}`).join('')}${more ? ` And ${more} more.` : ''}${next}`, items }
}

/** "Aaj ka brief sunao", "give me my morning brief", or only "good morning". */
export const asksBrief = (said: string): boolean => {
  const text = said.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
  return /(?:^| )(?:brief|briefing)(?: |$)/.test(text) && !/ (?:bhej\w*|send|likh\w*|write|submit|document|yaad|remember|client|project) /.test(` ${text} `)
    || /^(?:(?:hi|hello|hey) )?good morning(?: saathi| sathi)?$/.test(text)
}

/** A brief that was set for earlier today starts tomorrow. One set for later today still comes today. */
export const passedToday = (s: BriefSettings, now: Date): boolean => timeOn(s.time, now) <= now
