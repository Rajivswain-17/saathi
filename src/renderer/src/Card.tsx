import { Companion, Icon } from './Companions'
import { Drafted, Mail, SentProof, Working } from './Mail'
import { Signal } from './Signal'
import { TalkStrip } from './Talk'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CardState, Commitment, Found as FoundDraft, Reminder } from '../../core/types'
import { countdown, due, madeIn } from '../../core/format'
import { appLabel } from './AppIcon'

export function Card() {
  const [state, setState] = useState<CardState | null>(null)
  const [note, setNote] = useState('')

  useEffect(() => {
    const show = (s: CardState): void => {
      setNote('')
      setState(s)
    }
    void window.saathi.cardState().then(show)
    return window.saathi.onCard(show)
  }, [])

  useEffect(() => {
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') void window.saathi.closeCard()
    }
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [])

  const finished = note !== '' || state?.phase === 'none'
  useEffect(() => {
    if (!finished) return
    const t = setTimeout(() => void window.saathi.closeCard(), 3500)
    return () => clearTimeout(t)
  }, [finished, state])

  const panel = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const root = panel.current
    if (!root) return
    const content = root.querySelector<HTMLElement>('.content')!
    const header = root.previousElementSibling!
    const report = (): void => window.saathi.fitCard(Math.ceil(content.getBoundingClientRect().height + header.getBoundingClientRect().height + 4))
    const observer = new ResizeObserver(report)
    observer.observe(content)
    observer.observe(header)
    report()
    root.scrollTop = 0
    return () => observer.disconnect()
  }, [state, note])

  if (!state) return null
  const save = async (drafts: FoundDraft[]): Promise<void> => {
    try {
      const r = await window.saathi.remember(drafts)
      setNote(r.saved ? (r.saved > 1 ? `${r.saved} promises saved.` : 'Saved. Saathi will remember it.') : 'Saathi already remembers this one.')
    } catch {
      setState({ phase: 'error', text: state.text, message: 'Saathi could not save that. Check the task and the date.' })
    }
  }

  return (
    <main className="card">
      <header>
        <b><Companion role={note || state.phase === 'sent' || state.phase === 'finished' ? 'verify' : state.phase === 'email' || state.phase === 'working' ? 'prepare' : state.phase === 'remind' ? 'remind' : state.phase === 'voice' ? 'listen' : 'remember'} />Saathi</b>
        <Signal />
        <button className="x" aria-label="Close" onClick={() => void window.saathi.closeCard()}>×</button>
      </header>
      <section ref={panel} aria-live="polite">
        <div className="content">
          {note ? <h1>{note}</h1> : <Body state={state} onSave={save} />}
          <TalkStrip small={state.phase === 'email'} />
        </div>
      </section>
    </main>
  )
}

function Body({ state, onSave }: { state: CardState; onSave: (d: FoundDraft[]) => Promise<void> }) {
  switch (state.phase) {
    case 'input':
      return <Input key={state.reason} reason={state.reason} />
    case 'working':
      return <Working state={state} />
    case 'email':
      return <Mail key={state.mail.rev} mail={state.mail} />
    case 'finished':
      return <Finished key={state.items.map((c) => c.id).join()} state={state} />
    case 'drafted':
      return <Drafted state={state} />
    case 'sent':
      return <SentProof state={state} />
    case 'voice':
      return <h1>Talk to Saathi</h1>
    case 'thinking':
      return (
        <>
          <h1>Looking for a promise…</h1>
          <blockquote>{state.text}</blockquote>
          <div className="working" aria-hidden="true" />
        </>
      )
    case 'remind':
      return <Remind items={state.items} />
    case 'found':
      return <Found key={JSON.stringify(state.drafts)} drafts={state.drafts} onSave={onSave} />
    case 'none':
      return (
        <>
          <h1>No promise in this message</h1>
          <blockquote>{state.text}</blockquote>
        </>
      )
    case 'error':
      return (
        <>
          <h1>That did not work</h1>
          <p>{state.message}</p>
          <div className="acts">
            <button className="go" disabled={!state.text} onClick={() => void window.saathi.analyse(state.text)}>Try again</button>
            <button onClick={() => void window.saathi.closeCard()}>Close</button>
          </div>
        </>
      )
  }
}

/** Who the promise is with, and where it was made. */
function Who({ of: c }: { of: FoundDraft }) {
  const place = appLabel(c.source, madeIn(c))
  if (c.needsDirection) return <>{place}</>
  return <>{c.direction === 'waiting' ? 'From' : 'For'} <b>{c.person || 'someone (not set)'}</b>{place && <> · {place}</>}</>
}

/** The two lines of chat that explain the promise. */
function Talk({ of: c }: { of: FoundDraft }) {
  if (!c.quote) return null
  return <blockquote>{c.context && <span>{c.context}</span>}{c.context && !c.needsDirection && c.direction === 'mine' && <><mark>You</mark> · </>}{c.quote}</blockquote>
}

/** "Bhej diya" in a chat. The promise is closed only by a click. */
function Finished({ state }: { state: Extract<CardState, { phase: 'finished' }> }) {
  const [left, setLeft] = useState(state.items)
  const done = async (these: Commitment[]): Promise<void> => {
    for (const c of these) await window.saathi.setStatus(c.id, 'done')
    const rest = left.filter((c) => !these.includes(c))
    // After one of several, the others can still be marked.
    if (rest.length) setLeft(rest)
    else await window.saathi.closeCard()
  }
  const one = state.items.length === 1 ? state.items[0]! : null
  const chose = left.length < state.items.length
  return (
    <>
      <h1>{one ? 'Is this done?' : chose ? 'Is this one done too?' : 'Which one is done?'}</h1>
      <blockquote>{state.mine && <><mark>You</mark> · </>}{state.quote}</blockquote>
      <div className="found">
        {left.map((c) => (
          <article key={c.id}>
            <h2>{c.action}</h2>
            <p><Who of={c} /></p>
            {!one && <div className="acts"><button className="go" onClick={() => void done([c])}>Yes, this one</button></div>}
          </article>
        ))}
      </div>
      <div className="acts">
        {one && <button className="go" onClick={() => void done([one])}>Yes, it is done</button>}
        {left.length > 1 && <button onClick={() => void done(left)}>{left.length === 2 ? 'Both are done' : `All ${left.length} are done`}</button>}
        <button onClick={() => void window.saathi.closeCard()}>{one ? 'Not yet' : chose ? 'No, close' : 'None of these'}</button>
      </div>
    </>
  )
}

const STAGE: Record<Reminder['stage'], string> = { early: 'Coming up', soon: 'Due soon', now: 'Due now', late: 'Deadline passed', snoozed: 'You asked me to remind you' }

function ReminderButtons({ r }: { r: Reminder }) {
  return (
    <div className="acts reminder-buttons">
      <button className="go" onClick={() => void window.saathi.setStatus(r.id, 'done')}>Done</button>
      <button onClick={() => void window.saathi.snooze(r.id, '10m')}>10 min</button>
      <button onClick={() => void window.saathi.snooze(r.id, '1h')}>1 hour</button>
      <button onClick={() => void window.saathi.snooze(r.id, 'tomorrow')}>Tomorrow</button>
    </div>
  )
}

function Remind({ items }: { items: Reminder[] }) {
  return (
    <>
      <div className="found">
        {items.map((r) => (
          <article key={r.id}>
            <small className={r.stage === 'late' ? 'late' : ''}>{r.direction === 'waiting' ? 'You are waiting for' : STAGE[r.stage]}</small>
            <h1>{r.action}</h1>
            <p><Who of={r} /></p>
            <p><b>{due(r.dueAt).text}</b>{countdown(r.dueAt) && ` · ${countdown(r.dueAt)}`}</p>
            <Talk of={r} />
            {items.length > 1 && <ReminderButtons r={r} />}
          </article>
        ))}
      </div>
      <div className="foot">
        {items.length === 1 && items[0] && <ReminderButtons r={items[0]} />}
        <div className="links">{items.length === 1 && items[0]?.direction === 'mine' && <button onClick={() => void window.saathi.mailWrite(items[0]!.id)}>Write email</button>}<button onClick={() => void window.saathi.mute(true)}>Mute reminders today</button></div>
      </div>
    </>
  )
}

function Input({ reason }: { reason: string }) {
  const [text, setText] = useState('')
  const send = (): void => {
    if (text.trim()) void window.saathi.analyse(text)
  }
  return (
    <>
      <h1>What did you promise?</h1>
      {reason && <p>{reason}</p>}
      <textarea
        id="promise" autoFocus rows={5} maxLength={6000} value={text} aria-label="Message or promise"
        placeholder="Haan, kal 11 baje tak report bhej dunga."
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            send()
          }
        }}
      />
      <div className="acts">
        <button className="go" disabled={!text.trim()} onClick={send}>Find promise</button>
      </div>
    </>
  )
}

function Found({ drafts, onSave }: { drafts: FoundDraft[]; onSave: (d: FoundDraft[]) => Promise<void> }) {
  const [left, setLeft] = useState(drafts)
  const [editing, setEditing] = useState<number | null>(null)
  // Keep the question on screen while the user types the answer.
  const [asked] = useState(() => new Set(drafts.filter((d) => !d.person).map((d) => d.quote)))
  const change = (i: number, part: Partial<FoundDraft>): void => setLeft(left.map((d, j) => (j === i ? { ...d, ...part } : d)))
  const drop = (i: number): void => {
    const next = left.filter((_, j) => j !== i)
    setEditing(null)
    if (next.length) setLeft(next)
    else void window.saathi.closeCard()
  }
  return (
    <>
      <div className="found">
        {left.map((d, i) => (
          <article key={i}>
            {editing === i ? (
              <div className="edit">
                <label>Task<input value={d.action} maxLength={200} onChange={(e) => change(i, { action: e.target.value })} /></label>
                <label>Person<input value={d.person} maxLength={80} onChange={(e) => change(i, { person: e.target.value })} /></label>
                <label>Due<input type="datetime-local" value={d.dueAt ?? ''} onChange={(e) => change(i, { dueAt: e.target.value || null })} /></label>
              </div>
            ) : (
              <>
                <small className="stage"><Icon name="star" />{d.needsDirection ? 'Possible promise' : d.direction === 'mine' ? 'You promised' : 'You are waiting for'}</small>
                <h1>{d.action}</h1>
                <p><Who of={d} /></p>
                <p className="deadline"><Icon name="clock" /><b>{due(d.dueAt).text}</b></p>
                <Talk of={d} />
              </>
            )}
            {d.needsDirection !== undefined && (
              <select aria-label="Who made this promise?" value={d.needsDirection ? '' : d.direction}
                onChange={(e) => {
                  const direction = e.target.value === 'mine' ? 'mine' : 'waiting'
                  const person = direction === 'waiting' ? d.person || d.discordAuthor || ''
                    : d.person === d.discordAuthor ? '' : d.person
                  change(i, { direction, needsDirection: false, person })
                }}>
                <option value="" disabled>Who made this promise?</option>
                <option value="mine">I did</option>
                <option value="waiting">The other person did</option>
              </select>
            )}
            {editing !== i && asked.has(d.quote) && (
              <input aria-label={d.direction === 'waiting' && !d.needsDirection ? 'Who promised?' : 'Person'} placeholder={d.needsDirection ? 'Other person’s name' : d.direction === 'waiting' ? 'Who promised?' : 'Who is this for?'} value={d.person} maxLength={80} onChange={(e) => change(i, { person: e.target.value })} />
            )}
            <div className="links">
              <button disabled={editing === i && !d.action.trim()} onClick={() => setEditing(editing === i ? null : i)}>{editing === i ? 'Done editing' : 'Edit'}</button>
              <button onClick={() => drop(i)}>{d.source === 'whatsapp' || d.source === 'instagram' || d.source === 'linkedin' || d.source === 'discord' || d.source === 'gmail' ? 'Not now' : 'Not a promise'}</button>
            </div>
          </article>
        ))}
      </div>
      <div className="acts">
        <button className="go" disabled={left.some((d) => d.needsDirection || !d.action.trim())} onClick={() => void onSave(left)}>
          {left.length > 1 ? `Remember all ${left.length}` : 'Remember'}
        </button>
      </div>
    </>
  )
}
