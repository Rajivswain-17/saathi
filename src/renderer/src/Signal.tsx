import { useEffect, useState } from 'react'
import type { Signal as Strength } from '../../core/types'

const WORDS = ['No internet', 'Slow internet', 'Medium internet', 'Good internet'] as const

/** Signal bars for the connection to Sarvam: red, orange or green. */
export function Signal() {
  const [signal, setSignal] = useState<Strength | null>(null)
  useEffect(() => {
    void window.saathi.info().then((i) => setSignal((now) => now ?? i.signal))
    return window.saathi.onSignal(setSignal)
  }, [])
  if (!signal) return null
  const { level, ms } = signal
  const text = `${WORDS[level]}${ms === null ? '' : ` (${ms} ms)`}`
  return (
    <span className={`signal level${level}`} role="img" aria-label={text} title={text}>
      {level < 2 && <small>{WORDS[level]}</small>}
      <svg viewBox="0 0 22 18" width="22" height="18" aria-hidden="true">
        {[1, 2, 3].map((bar) => <rect key={bar} className={bar <= level ? 'on' : ''} x={(bar - 1) * 8} y={18 - bar * 6} width="5" height={bar * 6} rx="1.5" />)}
      </svg>
    </span>
  )
}
