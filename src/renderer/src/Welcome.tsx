import { useEffect, useRef, useState } from 'react'
import type { Commitment, Info } from '../../core/types'
import { Companion } from './Companions'

const STEPS = ['Connect', 'About you', 'Try it']

/** The first thing a new user sees. Three short steps, and each one can be skipped. */
export function Welcome({ info, items }: { info: Info; items: Commitment[] }) {
  const [step, setStep] = useState(0)
  const close = (): void => void window.saathi.setWelcome(false)
  return (
    <main className="home welcome">
      <header><Companion role="listen" />Saathi<button className="skip" onClick={close}>Skip setup</button></header>
      <div className="scroll">
        <ol className="steps" aria-label="Setup steps">
          {STEPS.map((s, i) => <li key={s} aria-current={i === step ? 'step' : undefined} className={i < step ? 'past' : undefined}>{s}</li>)}
        </ol>
        {step === 0 && <Connect hasKey={info.hasKey} next={() => setStep(1)} />}
        {step === 1 && <You info={info} next={() => setStep(2)} />}
        {step === 2 && <Try info={info} items={items} back={() => setStep(0)} close={close} />}
      </div>
    </main>
  )
}

function Connect({ hasKey, next }: { hasKey: boolean; next: () => void }) {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const save = async (): Promise<void> => {
    if (hasKey && !key.trim()) return next()
    setBusy(true)
    setMessage('Checking the key with Sarvam…')
    const r = await window.saathi.saveKey(key)
    setBusy(false)
    if (r.ok) next()
    else setMessage(r.message)
  }
  return (
    <form className="step" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <Companion role="listen" />
      <h1>Hi, I’m Saathi.</h1>
      <p>You promise, I deliver. I remember what you promised, remind you by voice, and help you finish it.</p>
      <label htmlFor="welcome-key">{hasKey ? 'Your Sarvam key is saved. Paste a new one only to change it.' : 'Paste your Sarvam API key'}</label>
      <input autoFocus id="welcome-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
      <p>It is stored encrypted on this computer. <button type="button" className="link" onClick={() => void window.saathi.getKey()}>Get a key from Sarvam</button></p>
      <p role="status">{message}</p>
      <button className="go" disabled={busy || (!hasKey && key.trim().length < 8)}>{busy ? 'Checking…' : 'Next'}</button>
    </form>
  )
}

function You({ info, next }: { info: Info; next: () => void }) {
  const names = info.names
  const [name, setName] = useState(names)
  const [brief, setBrief] = useState(true)
  const [time, setTime] = useState(info.brief.time)
  const save = async (): Promise<void> => {
    if (name.trim() !== names) await window.saathi.setNames(name)
    if (brief !== info.brief.on || time !== info.brief.time) await window.saathi.setBrief({ on: brief, time: time || '09:00' })
    next()
  }
  return (
    <form className="step" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <Companion role="remember" />
      <h1>What is your name?</h1>
      <p>I use it to tell your messages from other people’s, so I only save promises that are yours.</p>
      <label htmlFor="welcome-name">Your name, as it appears in chats</label>
      <input autoFocus id="welcome-name" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
      <div className="daily">
        <label><input type="checkbox" checked={brief} onChange={() => setBrief(!brief)} />Tell me my promises every day at</label>
        <input type="time" aria-label="Time of the morning brief" disabled={!brief} value={time} onChange={(e) => setTime(e.target.value)} />
      </div>
      <button className="go">Next</button>
    </form>
  )
}

function Try({ info, items, back, close }: { info: Info; items: Commitment[]; back: () => void; close: () => void }) {
  // Only a promise made during this step counts.
  const before = useRef(new Set(items.map((c) => c.id)))
  const made = items.find((c) => !before.current.has(c.id))
  useEffect(() => { document.querySelector<HTMLButtonElement>('.step .go')?.focus() }, [made])
  if (made) return (
    <section className="step">
      <Companion role="verify" />
      <h1>Saved!</h1>
      <p role="status">“{made.action}{made.person && ` · ${made.person}`}” is in your promises. I will remind you on time.</p>
      <button className="go" onClick={close}>Open my promises</button>
    </section>
  )
  return (
    <section className="step">
      <Companion role="remind" />
      <h1>Tell me your first promise</h1>
      <p>Click Talk and say, in any Indian language:</p>
      <blockquote>“Yaad rakhna, kal Priya ko invoice bhejna hai”</blockquote>
      {info.hasKey
        ? <button className="go" onClick={() => void window.saathi.talk()}>Talk</button>
        : <><p className="alert">I need your Sarvam key to understand you.</p><button className="go" onClick={back}>Add key</button></>}
      {info.talkShortcut && <p>Later, press {info.talkShortcut} in any app to talk to me.</p>}
    </section>
  )
}
