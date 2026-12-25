import { useEffect, useState } from 'react'
import type { CardState, Found as FoundDraft, Reminder } from '../../core/types'
import { due } from '../../core/format'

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
      sound.play().catch((e: unknown) => console.error('Could not play the reminder', e))
    })
    const offQuiet = window.saathi.onQuiet(stop)
    return () => {
      stop()
      offSpeak()
      offQuiet()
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
        <b>Saathi</b>
        <button className="x" aria-label="Close" onClick={() => void window.saathi.closeCard()}>×</button>
      </header>
      <section aria-live="polite">
        {note ? <h1>{note}</h1> : <Body state={state} onSave={save} />}
      </section>
    </main>
  )
}

function Body({ state, onSave }: { state: CardState; onSave: (d: FoundDraft[]) => Promise<void> }) {
  switch (state.phase) {
    case 'input':
      return <Input key={state.reason} reason={state.reason} />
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

const STAGE: Record<Reminder['stage'], string> = { early: 'Coming up', soon: 'Due soon', late: 'Deadline passed', snoozed: 'You asked me to remind you' }

function Remind({ items }: { items: Reminder[] }) {
  return (
    <>
      <div className="found">
        {items.map((r) => (
          <article key={r.id}>
            <small className={r.stage === 'late' ? 'late' : ''}>{r.direction === 'waiting' ? 'You are waiting for' : STAGE[r.stage]}</small>
            <h1>{r.action}</h1>
            <p>{r.person ? `${r.direction === 'waiting' ? 'From' : 'With'} ${r.person} · ` : ''}{due(r.dueAt).text}</p>
            {items.length === 1 && r.quote && <blockquote>{r.quote}</blockquote>}
            <div className="acts">
              <button className="go" onClick={() => void window.saathi.setStatus(r.id, 'done')}>Done</button>
              <button onClick={() => void window.saathi.snooze(r.id, '10m')}>10 min</button>
              <button onClick={() => void window.saathi.snooze(r.id, '1h')}>1 hour</button>
              <button onClick={() => void window.saathi.snooze(r.id, 'tomorrow')}>Tomorrow</button>
            </div>
          </article>
        ))}
      </div>
      <div className="links foot"><button onClick={() => void window.saathi.mute(true)}>Mute reminders today</button></div>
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
                <small>{d.direction === 'mine' ? 'You promised' : 'You are waiting for'}{d.source === 'slack' ? ' · from Slack' : ''}</small>
                <h1>{d.action}</h1>
                <p>{d.person ? `With ${d.person}` : 'Person not known'} · {due(d.dueAt).text}</p>
                {d.quote && <blockquote>{d.quote}</blockquote>}
              </>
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
