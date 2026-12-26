import { useEffect, useRef, useState } from 'react'
import { Companion } from './Companions'
import { listen, loudnessOf } from './mic'
import type { Listening } from './mic'

type Step = 'off' | 'speaking' | 'listening' | 'thinking' | 'idle'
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
    let sound: HTMLAudioElement | null = null
    /** The microphone while Saathi speaks. It records nothing until the user cuts in. */
    let guard: Listening | null = null

    const stop = (): void => {
      sound?.pause()
      sound = null
      guard?.cancel()
      guard = null
    }

    /** Waits for the sentence, and shows the answer. `resume` goes on speaking when nobody said a word. */
    const take = async (now: Listening, cut?: number, resume?: () => void): Promise<void> => {
      const id = ++round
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
        const r = await window.saathi.voiceCommand(wav, cut)
        if (!current()) return
        if (r?.resume) return resume?.()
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

    const start = (): void => {
      // Pressing the shortcut again means "I have finished speaking".
      if (mic.current) return mic.current.finish()
      void take(listen(setLevel))
    }

    const speak = async (wav: string, mayInterrupt: boolean): Promise<void> => {
      stop()
      const mine = new Audio(`data:audio/wav;base64,${wav}`)
      sound = mine
      mine.onended = () => {
        if (sound !== mine) return
        stop()
        setStep((s) => (s === 'speaking' ? 'idle' : s))
        window.saathi.speechEnded()
      }
      /** After two false alarms the room is too noisy, and Saathi just finishes its sentence. */
      const play = async (tries: number): Promise<void> => {
        if (mayInterrupt && tries < 2) {
          try {
            const loudness = await loudnessOf(wav)
            if (sound !== mine) return
            const now = listen(setLevel, {
              playing: () => (mine.paused ? 0 : loudness(mine.currentTime)),
              onInterrupt: () => {
                mine.pause()
                guard = null
                window.saathi.interrupted()
                // People need a moment to react, so they mean what was said just before.
                const cut = Math.max(0, mine.currentTime - 0.6) / (mine.duration || 1)
                void take(now, cut, () => {
                  mine.currentTime = Math.max(0, mine.currentTime - 0.5)
                  void play(tries + 1)
                })
              }
            })
            guard = now
            // The microphone opens first, because some headsets click or change their sound when it does.
            await Promise.race([now.ready, new Promise((r) => setTimeout(r, 1200))])
            if (sound !== mine) return
            setStep('speaking')
          } catch (e) {
            guard = null
            console.error('Saathi cannot be interrupted by voice now', e)
          }
        } else setStep((s) => (s === 'thinking' ? 'idle' : s))
        if (sound === mine) mine.play().catch((e: unknown) => console.error('Could not play the voice', e))
      }
      await play(0)
    }

    const offSpeak = window.saathi.onSpeak((wav, mayInterrupt) => void speak(wav, mayInterrupt))
    const offListen = window.saathi.onListen(start)
    const offHush = window.saathi.onHush(stop)
    const offQuiet = window.saathi.onQuiet(() => {
      round++
      stop()
      mic.current?.cancel()
      mic.current = null
      setTurns([])
      setStep('off')
    })
    return () => {
      alive = false
      stop()
      mic.current?.cancel()
      offSpeak()
      offListen()
      offHush()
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
        {step === 'speaking' && <><b>Speaking</b><span>Just talk to interrupt</span></>}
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
