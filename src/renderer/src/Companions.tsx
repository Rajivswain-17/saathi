import { useState, type ReactNode } from 'react'
import { localDate } from '../../core/time'
import type { Commitment } from '../../core/types'

const roles = ['remember', 'remind', 'listen', 'prepare', 'verify'] as const
export type Role = typeof roles[number]

export function Companion({ role }: { role: Role }) {
  return <span aria-hidden="true" className={`plush ${role}`} />
}

export function Greeting({ items, names, children }: { items: Commitment[]; names: string; children?: ReactNode }) {
  const now = new Date()
  const time = now.getHours() < 12 ? 'morning' : now.getHours() < 17 ? 'afternoon' : 'evening'
  const name = names.split(',')[0]?.trim().split(/\s+/)[0]
  const count = items.filter((c) => c.direction === 'mine' && c.status === 'pending' && c.dueAt?.startsWith(localDate(now))).length
  const date = now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })
  return (
    <section className="greeting">
      <div>
        <time dateTime={localDate(now)}>{date}</time>
        <h1>Good {time}{name && `, ${name}`}</h1>
        <p>{count || 'No'} {count === 1 ? 'promise' : 'promises'} due today</p>
        {children}
      </div>
      <div className="crew" aria-hidden="true">
        {roles.map((role, i) => <span key={role} style={{ animationDelay: `${1 + 1.45 * i}s` }}><Companion role={role} /></span>)}
      </div>
    </section>
  )
}

const icons = {
  mail: 'M2 5h20v14H2z M2 6l10 7L22 6',
  file: 'M5 2h9l5 5v15H5z M14 2v6h5 M9 12h6m-6 4h6',
  phone: 'M7 3H4Q1 5 6 14T20 21l1-5-5-2-2 2-6-6 2-2z',
  clock: 'M12 3a9 9 0 1 0 .01 0M12 7v5l3 2',
  search: 'M10 3a7 7 0 1 0 .01 0M15 15l6 6',
  check: 'M4 12l5 5L20 6',
  star: 'M10 3Q10 12 2 12Q10 12 10 21Q10 12 18 12Q10 12 10 3ZM19 2v6M16 5h6'
}

export function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>
}

export function TaskIcon({ item }: { item: Commitment }) {
  const icon = item.status === 'done' ? 'check' : /\b(call|phone)\b/i.test(item.action) ? 'phone'
    : /\b(mail|email|send|share)\b/i.test(item.action) ? 'mail' : 'file'
  return <span className={`badge ${icon}`}><Icon name={icon} /></span>
}

export function DeleteAction({ onRemove }: { onRemove: () => void }) {
  const [confirm, setConfirm] = useState(false)
  return confirm ? (
    <span className="confirm" onKeyDown={(e) => { if (e.key === 'Escape') setConfirm(false) }}>
      Delete? <button autoFocus onClick={() => setConfirm(false)}>Cancel</button>
      <button onClick={onRemove}>Delete</button>
    </span>
  ) : <button className="more" aria-label="Delete promise" title="Delete promise" onClick={() => setConfirm(true)}>•••</button>
}
