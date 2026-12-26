import { useEffect, useRef, useState } from 'react'
import { Companion } from './Companions'
import { listen } from './mic'
import type { Listening } from './mic'

type Step = 'off' | 'listening' | 'thinking' | 'idle'
interface Turn {
  heard: string
  reply: string
}

/**
 * The conversation, and the strip that shows when the microphone is on.
 * `small` is for the email: only the last answer, at the top, so the email stays in view.
 */
export function TalkStrip({ small }: { small: boolean }) {
  const [step, setStep] = useState<Step>('off')
  const [turns, setTurns] = useState<Turn[]>([])
  const [level, setLevel] = useState(0)
  const mic = useRef<Listening | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    let round = 0
    const start = async (): Promise<void> => {
      // Pressing the shortcut again means "I have finished speaking".
      if (mic.current) return mic.current.finish()
      const id = ++round
      const now = listen(setLevel)
      mic.current = now
      setStep('listening')
      // The card may close, or a new round may start, while this one is waiting.
      const current = (): boolean => alive && id === round
      try {
        const wav = await now.result
        if (mic.current === now) mic.current = null
        if (!current()) return
        if (!wav) {
          setStep('idle')
          return window.saathi.voiceEnded()
        }
        setStep('thinking')
        const r = await window.saathi.voiceCommand(wav)
        if (!current()) return
        if (r) setTurns((t) => [...t, r].slice(-6))
        setStep(r ? 'idle' : 'off')
      } catch (e) {
        if (mic.current === now) mic.current = null
        console.error('Microphone problem', e)
        if (!current()) return
        setTurns((t) => [...t, { heard: '', reply: 'Saathi could not use the microphone. In Windows Settings, open Privacy, then Microphone, and allow desktop apps.' }])
        setStep('idle')
        window.saathi.voiceEnded()
      }
    }
    const offListen = window.saathi.onListen(() => void start())
    const offQuiet = window.saathi.onQuiet(() => {
      round++
      mic.current?.cancel()
      mic.current = null
      setTurns([])
      setStep('off')
    })
    return () => {
      alive = false
      mic.current?.cancel()
      offListen()
      offQuiet()
    }
  }, [])

  useEffect(() => {
    // Always show the newest message.
    if (list.current) list.current.scrollTop = list.current.scrollHeight
    if (!small) end.current?.scrollIntoView({ block: 'nearest' })
  }, [turns, step, small])

  if (step === 'off') return null
  const last = turns.at(-1)
  return (
    <div className={small ? 'chat small' : 'chat'}>
      {small && last && <p className="last">{last.reply}</p>}
      {!small && <div className="turns" role="log" ref={list}>
        {turns.map((t, i) => (
          <div key={i}>
            {t.heard && <p className="mine">{t.heard}</p>}
            <p className="reply">{t.reply}</p>
          </div>
        ))}
      </div>}
      <div className="talk" role="status" ref={end}>
        <Companion role="listen" />
        {step === 'listening' && (
          <>
            <b>Listening</b>
            <span className="level" aria-hidden="true"><i style={{ width: `${Math.max(6, level * 100)}%` }} /></span>
            <button onClick={() => mic.current?.finish()}>Send</button>
          </>
        )}
        {step === 'thinking' && <b>Understanding…</b>}
        {step === 'idle' && (
          <>
            <b>Anything else?</b>
            <button className="again" onClick={() => void window.saathi.talk()}>Talk</button>
          </>
        )}
      </div>
    </div>
  )
}
