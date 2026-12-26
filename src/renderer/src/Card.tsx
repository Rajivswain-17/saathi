import { Companion, Icon } from './Companions'
import { Drafted, Mail, SentProof, Working } from './Mail'
import { TalkStrip } from './Talk'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CardState, Found as FoundDraft, Reminder } from '../../core/types'
import { countdown, due, madeIn } from '../../core/format'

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
    let sound: HTMLAudioElement | null = null
    const stop = (): void => {
      sound?.pause()
      sound = null
    }
    const offSpeak = window.saathi.onSpeak((wav) => {
      stop()
      sound = new Audio(`data:audio/wav;base64,${wav}`)
      sound.onended = () => window.saathi.speechEnded()
      sound.play().catch((e: unknown) => console.error('Could not play the reminder', e))
    })
    const offQuiet = window.saathi.onQuiet(stop)
    const offHush = window.saathi.onHush(stop)
    return () => {
      stop()
      offSpeak()
      offQuiet()
      offHush()
    }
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
        <b><Companion role={note || state.phase === 'sent' ? 'verify' : state.phase === 'email' || state.phase === 'working' ? 'prepare' : state.phase === 'remind' ? 'remind' : state.phase === 'voice' ? 'listen' : 'remember'} />Saathi</b>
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
  const place = madeIn(c)
  return <>{c.direction === 'waiting' ? 'From' : 'For'} <b>{c.person || 'someone (not set)'}</b>{place && ` · ${place}`}</>
}

/** The two lines of chat that explain the promise. */
function Talk({ of: c }: { of: FoundDraft }) {
  if (!c.quote) return null
  return <blockquote>{c.context && <span>{c.context}</span>}{c.context && c.direction === 'mine' && <><mark>You</mark> · </>}{c.quote}</blockquote>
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
                <small className="stage"><Icon name="star" />{d.direction === 'mine' ? 'You promised' : 'You are waiting for'}</small>
                <h1>{d.action}</h1>
                <p><Who of={d} /></p>
                <p className="deadline"><Icon name="clock" /><b>{due(d.dueAt).text}</b></p>
                <Talk of={d} />
              </>
            )}
            {editing !== i && asked.has(d.quote) && (
              <input aria-label="Who is this for?" placeholder="Who is this for?" value={d.person} maxLength={80} onChange={(e) => change(i, { person: e.target.value })} />
            )}
            <div className="links">
              <button disabled={editing === i && !d.action.trim()} onClick={() => setEditing(editing === i ? null : i)}>{editing === i ? 'Done editing' : 'Edit'}</button>
              <button onClick={() => drop(i)}>Not a promise</button>
            </div>
          </article>
        ))}
      </div>
      <div className="acts">
        <button className="go" disabled={left.some((d) => !d.action.trim())} onClick={() => void onSave(left)}>
          {left.length > 1 ? `Remember all ${left.length}` : 'Remember'}
        </button>
      </div>
    </>
  )
}
