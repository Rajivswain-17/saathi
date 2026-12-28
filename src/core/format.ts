import { localDate } from './time'

export function due(value: string | null, now = new Date()): { text: string; late: boolean } {
  if (!value) return { text: 'No deadline', late: false }
  const d = new Date(value)
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
  const day = (n: number): string => localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n))
  const on = localDate(d)
  const label =
    on === day(0) ? 'Today' : on === day(1) ? 'Tomorrow' : on === day(-1) ? 'Yesterday'
      : d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
  return { text: `${label}, ${time}`, late: d < now }
}

export const appName = (program: string): string => {
  const name = program.replace(/\.exe$/i, '').replace(/^.*[\\/]/, '')
  return name ? name[0]!.toUpperCase() + name.slice(1) : ''
}

/** Where a promise was made, for example `Slack #sales`. */
export const madeIn = (c: { place: string; app: string }): string => c.place || appName(c.app)

/** How far away the deadline is, for example `in 5 min`. Empty when it is more than a day away. */
export function countdown(value: string | null, now = new Date()): string {
  if (!value) return ''
  const minutes = Math.round((new Date(value).getTime() - now.getTime()) / 60_000)
  const size = Math.abs(minutes)
  if (size >= 24 * 60) return ''
  if (size === 0) return 'now'
  const text = size < 60 ? `${size} min` : `${Math.round(size / 60)} hr`
  return minutes > 0 ? `in ${text}` : `${text} ago`
}

const dayAndTime = (value: string, now: Date): { day: string; time: string } => {
  const [, day = '', time = ''] = /^(.*), ([^,]+)$/.exec(due(value, now).text) ?? []
  return { day: /^(Today|Tomorrow|Yesterday)$/.test(day) ? day.toLowerCase() : `on ${day}`, time }
}

/** The deadline as words for a spoken reminder, such as `by 6:00 pm today`. */
export function spokenDue(value: string | null, now = new Date()): string {
  if (!value) return 'no deadline'
  const { day, time } = dayAndTime(value, now)
  return `by ${time} ${day}`
}

/** Says clearly that a deadline is over. "Kal" alone can mean yesterday or tomorrow. */
/** "09:00" as "9:00 am". */
export function clock(time: string): string {
  const [h, m] = time.split(':').map(Number)
  return `${h! % 12 || 12}:${String(m).padStart(2, '0')} ${h! < 12 ? 'am' : 'pm'}`
}

export function spokenLate(value: string, now = new Date()): string {
  const { day, time } = dayAndTime(value, now)
  return `It is late, the deadline was ${day} at ${time}.`
}

/** " on WhatsApp", for promises that were found in a chat app. */
export const onApp = (c: { source?: string }): string => (({ slack: ' on Slack', whatsapp: ' on WhatsApp', instagram: ' on Instagram', linkedin: ' on LinkedIn', discord: ' on Discord', gmail: ' in an email' }) as Record<string, string>)[c.source ?? ''] ?? ''
