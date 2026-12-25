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

/** The deadline as words for a spoken reminder, such as `by 6:00 pm today`. */
export function spokenDue(value: string | null, now = new Date()): string {
  if (!value) return 'no deadline'
  const { text } = due(value, now)
  const [, day = '', time = ''] = /^(.*), ([^,]+)$/.exec(text) ?? []
  return `by ${time} ${/^(Today|Tomorrow|Yesterday)$/.test(day) ? day.toLowerCase() : `on ${day}`}`
}
