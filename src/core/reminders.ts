import { localDate } from './time'
import type { Commitment } from './types'

/** `early` is a quiet heads-up, `soon` and `now` may speak, `late` is a quiet note after a missed deadline. */
export type Stage = 'early' | 'soon' | 'now' | 'late' | 'snoozed'

export interface Schedule {
  /** The last stage shown for this promise. */
  reminded: Stage | ''
  /** Time the user asked to be reminded again, or null. */
  snoozedUntil: string | null
}

const MINUTE = 60_000
const RANK = { '': 0, early: 1, soon: 2, now: 3, late: 3, snoozed: 2 }

/** Decides whether a promise needs a reminder now. */
export function dueStage(c: Commitment, s: Schedule, now: Date): Stage | null {
  if (c.status !== 'pending') return null
  const t = now.getTime()
  if (s.snoozedUntil) return t >= new Date(s.snoozedUntil).getTime() ? 'snoozed' : null
  if (!c.dueAt) return null
  const due = new Date(c.dueAt).getTime()
  const made = new Date(c.createdAt).getTime()
  const left = due - made

  let stage: Stage | null = null
  if (t >= due) stage = c.direction === 'mine' && t < due + 5 * MINUTE ? 'now' : 'late'
  // Someone else's promise is worth a nudge only once it is overdue.
  else if (c.direction === 'mine') {
    // For a promise made just before its deadline, wait until half the time has gone.
    if (t >= Math.max(due - 30 * MINUTE, made + left / 2)) stage = 'soon'
    else if (left > 4 * 60 * MINUTE && t >= due - 120 * MINUTE) stage = 'early'
  }
  return stage && RANK[stage] > RANK[s.reminded] ? stage : null
}

export type Snooze = '10m' | '1h' | 'tomorrow'

export function snoozeTime(choice: Snooze, now: Date): string {
  if (choice === 'tomorrow') return `${localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))}T09:00`
  return new Date(now.getTime() + (choice === '1h' ? 60 : 10) * MINUTE).toISOString()
}
