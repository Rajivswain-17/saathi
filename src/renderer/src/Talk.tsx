import { useEffect, useRef, useState } from 'react'
import { Companion } from './Companions'
import { listen } from './mic'
import type { Listening } from './mic'

type Talk = { step: 'off' } | { step: 'listening' } | { step: 'thinking' } | { step: 'answered'; heard: string; reply: string }

/** The strip that shows when the microphone is on, what was heard, and what Saathi did. */
export function TalkStrip() {
  const [talk, setTalk] = useState<Talk>({ step: 'off' })
  const [level, setLevel] = useState(0)
  const mic = useRef<Listening | null>(null)

  useEffect(() => {
    let alive = true
    const start = async (): Promise<void> => {
      // Pressing the shortcut again means "I have finished speaking".
      if (mic.current) return mic.current.finish()
      const now = listen(setLevel)
      mic.current = now
      setTalk({ step: 'listening' })
      try {
        const wav = await now.result
        if (mic.current !== now) return
        mic.current = null
        if (!alive) return
        if (!wav) {
          setTalk({ step: 'off' })
          return window.saathi.voiceEnded()
        }
        setTalk({ step: 'thinking' })
        const r = await window.saathi.voiceCommand(wav)
        if (alive && r) setTalk({ step: 'answered', ...r })
      } catch (e) {
        if (mic.current === now) mic.current = null
        console.error('Microphone problem', e)
        if (alive) setTalk({ step: 'answered', heard: '', reply: 'Saathi could not use the microphone. In Windows Settings, open Privacy, then Microphone, and allow desktop apps.' })
      }
    }
    const offListen = window.saathi.onListen(() => void start())
    const offQuiet = window.saathi.onQuiet(() => {
      mic.current?.cancel()
      mic.current = null
      setTalk({ step: 'off' })
    })
    return () => {
      alive = false
      mic.current?.cancel()
      offListen()
      offQuiet()
    }
  }, [])

  if (talk.step === 'off') return null
  return (
    <div className="talk" role="status">
      <Companion role="listen" />
      {talk.step === 'listening' && (
        <>
          <b>Listening</b>
          <span className="level" aria-hidden="true"><i style={{ width: `${Math.max(6, level * 100)}%` }} /></span>
          <button onClick={() => mic.current?.finish()}>Send</button>
        </>
      )}
      {talk.step === 'thinking' && <b>Understanding…</b>}
      {talk.step === 'answered' && <p>{talk.heard && <span>“{talk.heard}”</span>}<b>{talk.reply}</b></p>}
    </div>
  )
}
