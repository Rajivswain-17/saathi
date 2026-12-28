import { useEffect, useRef, useState } from 'react'
import { Companion } from './Companions'
import { learnLevel, listen, loudnessOf } from './mic'
import type { Listening } from './mic'
import type { ChatTurn, SpeechPart } from '../../core/types'

/** How high each bar of the moving wave can go. */
const WAVE = [0.35, 0.6, 0.85, 0.55, 1, 0.7, 0.9, 0.5, 0.3]

type Step = 'off' | 'speaking' | 'listening' | 'full' | 'thinking' | 'idle'
interface Part {
  sound: HTMLAudioElement
  loudness: (seconds: number) => number
  from: number
  to: number
}

/**
 * The conversation, and the strip that shows when the microphone is on.
 * `small` is for the email: only the last answer, at the top, so the email stays in view.
 */
export function TalkStrip({ small }: { small: boolean }) {
  const [step, setStep] = useState<Step>('off')
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [level, setLevel] = useState(0)
  /** What the user has said so far. */
  const [live, setLive] = useState('')
  const [handsFree, setHandsFree] = useState(false)
  const mic = useRef<Listening | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    let round = 0
    /** The part of the answer that is being spoken, and the parts that wait behind it. */
    let part: Part | null = null
    let queue: Part[] = []
    let complete = false
    /** Somebody is talking, and Saathi does not know yet if it is only an "okay". It speaks on, more quietly. */
    let unsure = false
    /** True when Saathi has stopped for the user. Parts that arrive now wait. */
    let held = false
    /** Which share of the answer was spoken completely. */
    let spokenTo = 0
    /** Goes up when the voice stops, so late parts are dropped. */
    let voice = 0
    let falseAlarms = 0
    let earlyIds = 0
    /** The newest reading on screen. An older one can arrive later. */
    let shownId = 0
    let readingNow = false
    let line: Promise<void> = Promise.resolve()
    /** The microphone while Saathi speaks. It records nothing until the user cuts in. */
    let guard: Listening | null = null

    const stop = (): void => {
      voice++
      part?.sound.pause()
      part = null
      queue = []
      complete = false
      held = false
      unsure = false
      spokenTo = 0
      guard?.cancel()
      guard = null
    }

    /** Stops for the user. The rest is kept, in case it was nothing. */
    const hold = (): void => {
      if (!unsure || held) return
      held = true
      part?.sound.pause()
    }

    /** It was only an "okay", a noise or somebody else, so Saathi goes on. */
    const goOn = (): void => {
      const paused = held
      held = false
      unsure = false
      if (paused) falseAlarms++
      watch()
      setStep(guard ? 'speaking' : 'idle')
      if (!part) return next()
      part.sound.volume = 1
      if (!paused) return
      part.sound.currentTime = Math.max(0, part.sound.currentTime - 0.5)
      void play()
    }

    /** Adds a turn, or fills in the rest of one that is already there. */
    const show = (turn: ChatTurn): void => {
      setLive('')
      setTurns((all) => (all.some((t) => t.id === turn.id) ? all.map((t) => (t.id === turn.id ? turn : t)) : [...all, turn].slice(-6)))
    }

    /** Waits for the sentence, and shows the answer. `cut` is how far Saathi had spoken when somebody began to talk. */
    const take = async (now: Listening, cut?: number, early?: () => number | undefined): Promise<void> => {
      const id = ++round
      mic.current = now
      if (cut === undefined) setStep('listening')
      // The card may close, or a new round may start, while this one is waiting.
      const current = (): boolean => alive && id === round
      try {
        const wav = await now.result
        if (mic.current === now) mic.current = null
        if (!current()) return
        if (!wav && cut !== undefined) return goOn()
        if (!wav) {
          setLive('')
          setStep('idle')
          return window.saathi.voiceEnded()
        }
        if (cut === undefined || held) setStep('thinking')
        const before = voice
        const r = await window.saathi.voiceCommand(wav, cut, early?.())
        if (!current()) return
        if (r?.resume) return goOn()
        if (r && cut === undefined) learnLevel(now.level())
        // A real interruption: the old answer is over, unless a new one has already begun.
        if (cut !== undefined && voice === before) stop()
        if (r?.soon) return
        if (r) show(r)
        setStep(r ? 'idle' : 'off')
      } catch (e) {
        if (mic.current === now) mic.current = null
        console.error('Microphone problem', e)
        if (!current()) return
        setTurns((t) => [...t, { id: -id, heard: '', reply: 'Saathi could not use the microphone. In Windows Settings, open Privacy, then Microphone, and allow desktop apps.' }])
        setStep('idle')
        window.saathi.voiceEnded()
      }
    }

    const start = (auto: boolean): void => {
      // Pressing the shortcut again means "I have finished speaking".
      if (mic.current) return mic.current.finish()
      stop()
      setLive('')
      setHandsFree(auto)
      let early: number | undefined
      const mine = round + 1
      const read = async (id: number, wav: Uint8Array, settled: boolean): Promise<void> => {
        const text = await window.saathi.liveWords(id, wav, settled).catch(() => '')
        if (!alive || mine !== round || id < shownId || !text || !mic.current) return
        shownId = id
        setLive(text)
      }
      const pause = {
        during: (wav: Uint8Array) => {
          if (readingNow) return
          readingNow = true
          void read(++earlyIds, wav, false).finally(() => (readingNow = false))
        },
        begin: (wav: Uint8Array) => void read((early = ++earlyIds), wav, true),
        over: () => (early = undefined),
        full: () => mine === round && setStep('full')
      }
      void take(listen(setLevel, { auto, manual: !auto, pause }), undefined, () => early)
    }

    /** Opens the microphone behind the voice. After three false stops the room is too noisy for it. */
    const watch = (): void => {
      if (guard || falseAlarms >= 3) return
      const now = listen(setLevel, {
        over: {
          playing: () => (part && !part.sound.paused ? part.loudness(part.sound.currentTime) * part.sound.volume : 0),
          onTalk: () => {
            if (guard === now) guard = null
            // Somebody talked before the answer began. The answer still comes.
            if (!part && !spokenTo) return now.cancel()
            unsure = true
            const sound = part?.sound
            if (sound) sound.volume = 0.35
            window.saathi.interrupted()
            // People need a moment to react, so they mean what was said just before.
            const cut = part && sound ? part.from + ((part.to - part.from) * Math.max(0, sound.currentTime - 0.6)) / (sound.duration || 1) : spokenTo
            void take(now, Math.min(1, cut))
          },
          onSure: () => {
            if (!unsure) return
            hold()
            setStep('listening')
          }
        }
      })
      guard = now
      now.ready.catch((e: unknown) => {
        if (guard === now) guard = null
        console.error('Saathi cannot be interrupted by voice now', e)
      })
    }

    const play = async (): Promise<void> => {
      const mine = part
      if (!mine) return
      mine.sound.volume = unsure ? 0.35 : 1
      // Some headsets click or change their sound when the microphone opens, so that comes first.
      if (guard) await Promise.race([guard.ready.catch(() => undefined), new Promise((r) => setTimeout(r, 500))])
      if (part !== mine) return
      setHandsFree(Boolean(guard || unsure))
      setStep('speaking')
      mine.sound.onplaying = () => window.saathi.voiceStarted()
      mine.sound.play().catch((e: unknown) => console.error('Could not play the voice', e))
    }

    /** Goes on with the next part, or ends when all parts were spoken. */
    const next = (): void => {
      part = queue.shift() ?? null
      if (part) return void play()
      // Saathi has finished, but somebody is still talking. What they say decides what comes next.
      if (!complete || unsure) return
      stop()
      setStep((s) => (s === 'speaking' || s === 'thinking' ? 'idle' : s))
      window.saathi.speechEnded()
    }

    const speak = async (p: SpeechPart): Promise<void> => {
      if (p.first) {
        // The microphone may already be getting ready for this answer.
        const ready = p.mayInterrupt ? guard : null
        if (ready) guard = null
        stop()
        guard = ready
        falseAlarms = 0
        if (p.mayInterrupt) watch()
      }
      const id = voice
      if (p.wav) {
        const loudness = p.mayInterrupt ? await loudnessOf(p.wav).catch(() => () => 0) : () => 0
        if (id !== voice) return
        const sound = new Audio(`data:audio/wav;base64,${p.wav}`)
        sound.onended = () => {
          if (id !== voice) return
          spokenTo = p.to
          next()
        }
        queue.push({ sound, loudness, from: p.from, to: p.to })
      }
      if (p.last) complete = true
      if (!part && !held) next()
    }

    const offSpeak = window.saathi.onSpeak((p) => {
      // Parts are handled one after another, so they cannot change places.
      line = line.then(() => speak(p)).catch((e: unknown) => console.error('Voice problem', e))
    })
    const offTurn = window.saathi.onTurn(show)
    const offAnswering = window.saathi.onAnswering(() => {
      stop()
      falseAlarms = 0
      watch()
    })
    const offListen = window.saathi.onListen(start)
    const offHold = window.saathi.onHold(hold)
    const offHush = window.saathi.onHush(stop)
    const offQuiet = window.saathi.onQuiet(() => {
      round++
      stop()
      mic.current?.cancel()
      mic.current = null
      setTurns([])
      setLive('')
      setStep('off')
    })
    return () => {
      alive = false
      stop()
      mic.current?.cancel()
      offSpeak()
      offAnswering()
      offTurn()
      offListen()
      offHush()
      offHold()
      offQuiet()
    }
  }, [])

  useEffect(() => {
    // Always show the newest message.
    if (list.current) list.current.scrollTop = list.current.scrollHeight
    if (!small) end.current?.scrollIntoView({ block: 'nearest' })
  }, [turns, step, small, live])

  if (step === 'off') return null
  const last = turns.findLast((t) => t.reply)
  return (
    <div className={small ? 'chat small' : 'chat'}>
      {small && last && <p className="last">{last.reply}</p>}
      {!small && <div className="turns" role="log" ref={list}>
        {turns.map((t) => (
          <div key={t.id}>
            {t.heard && <p className="mine">{t.heard}</p>}
            {t.reply && <p className="reply">{t.reply}</p>}
          </div>
        ))}
        {live && <div><p className="mine live">{live}</p></div>}
      </div>}
      {small && live && <p className="mine live">{live}</p>}
      <div className="talk" role="status" ref={end}>
        <Companion role="listen" />
        {step === 'listening' && (
          <>
            <b>Listening</b>
            <span className="wave" aria-hidden="true">{WAVE.map((part, i) => <i key={i} style={{ height: `${Math.max(14, Math.min(1, level * 1.6) * part * 100)}%` }} />)}</span>
            <button onClick={() => mic.current?.cancel()}>Cancel</button>
            <button className="go" onClick={() => mic.current?.finish()}>Send</button>
          </>
        )}
        {step === 'full' && (
          <>
            <b className="off">Mic is off</b>
            <button onClick={() => mic.current?.cancel()}>Cancel</button>
            <button className="go" onClick={() => mic.current?.finish()}>Send</button>
          </>
        )}
        {step === 'speaking' && <><b>Speaking</b>{handsFree ? <span>Just talk to interrupt</span> : <button className="again" onClick={() => void window.saathi.talk()}>Talk</button>}</>}
        {step === 'thinking' && <b>Understanding…</b>}
        {step === 'idle' && (
          <>
            <b>Press Talk to speak</b>
            <button className="again" onClick={() => void window.saathi.talk()}>Talk</button>
          </>
        )}
      </div>
    </div>
  )
}
