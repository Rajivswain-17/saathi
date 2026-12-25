const pad = (n: number): string => String(n).padStart(2, '0')

export const localDate = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const localDateTime = (d: Date): string => `${localDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`

/** Dates for the next two weeks, so the model looks a weekday up and does no date arithmetic. */
export function calendar(now: Date): string {
  return Array.from({ length: 15 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i)
    const name = d.toLocaleDateString('en-US', { weekday: 'long' })
    const tag = i === 0 ? ' (today, aaj)' : i === 1 ? ' (tomorrow, kal for a future promise)' : i === 2 ? ' (parso)' : ''
    return `${name} ${localDate(d)}${tag}`
  }).join('\n')
}

/** Returns the value only if it is a real local date and time, so `2026-02-31T10:00` is refused. */
export function parseLocal(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null
  const d = new Date(value)
  return !Number.isNaN(d.getTime()) && localDateTime(d) === value ? value : null
}

/** Reads the model's date and time even with extra words, such as `Saturday 2026-12-26`. */
export function parseDue(date: string, time: string): string | null {
  const day = /\d{4}-\d{2}-\d{2}/.exec(date)?.[0]
  if (!day) return null
  const clock = /(?<!\d)([01]\d|2[0-3]):[0-5]\d(?!\d)/.exec(time)?.[0] ?? '18:00'
  return parseLocal(`${day}T${clock}`)
}
