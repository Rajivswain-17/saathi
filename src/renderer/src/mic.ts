const RATE = 16_000
const START_MS = 8_000
const MAX_MS = 25_000
const SILENCE_MS = 1_400

/** Builds a 16-bit mono WAV file. */
export function toWav(chunks: Float32Array[], rate = RATE): Uint8Array {
  const length = chunks.reduce((n, c) => n + c.length, 0)
  const view = new DataView(new ArrayBuffer(44 + length * 2))
  const text = (at: number, s: string): void => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  view.setUint32(4, 36 + length * 2, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, length * 2, true)
  let at = 44
  for (const chunk of chunks) for (const v of chunk) {
    view.setInt16(at, Math.max(-1, Math.min(1, v)) * 0x7fff, true)
    at += 2
  }
  return new Uint8Array(view.buffer)
}

/** Decides from loudness alone when the user has started and finished speaking. */
export class SpeechGate {
  private noise = 0.004
  private loudMs = 0
  private quietMs = 0
  private totalMs = 0
  spoke = false

  /** Returns `wait` while listening, `done` when the user has finished, `silent` when nobody spoke. */
  hear(loudness: number, ms: number): 'wait' | 'done' | 'silent' {
    this.totalMs += ms
    const loud = loudness > Math.max(0.012, this.noise * 3)
    // Follow the room's background sound, quickly down and slowly up.
    if (!loud) this.noise += (loudness - this.noise) * (loudness < this.noise ? 0.3 : 0.05)
    this.loudMs = loud ? this.loudMs + ms : 0
    this.quietMs = loud ? 0 : this.quietMs + ms
    // A door or a key press is shorter than a word.
    if (this.loudMs >= 160) this.spoke = true
    if (!this.spoke) return this.totalMs >= START_MS && !loud ? 'silent' : 'wait'
    return this.quietMs >= SILENCE_MS || this.totalMs >= MAX_MS ? 'done' : 'wait'
  }
}

export interface Listening {
  /** The recording, or null when nobody spoke or it was cancelled. */
  result: Promise<Uint8Array | null>
  finish(): void
  cancel(): void
}

/** Opens the microphone for one sentence, and always closes it again. */
export function listen(onLevel: (level: number) => void): Listening {
  let end: (how: 'done' | 'silent' | 'cancel') => void = () => undefined
  const ended = new Promise<'done' | 'silent' | 'cancel'>((r) => (end = r))
  const run = async (): Promise<Uint8Array | null> => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
    const audio = new AudioContext({ sampleRate: RATE })
    try {
      const chunks: Float32Array[] = []
      const gate = new SpeechGate()
      const source = audio.createMediaStreamSource(stream)
      const reader = audio.createScriptProcessor(1024, 1, 1)
      reader.onaudioprocess = (e) => {
        const data = e.inputBuffer.getChannelData(0)
        chunks.push(new Float32Array(data))
        let sum = 0
        for (const v of data) sum += v * v
        const loudness = Math.sqrt(sum / data.length)
        onLevel(Math.min(1, loudness * 9))
        const next = gate.hear(loudness, (data.length / RATE) * 1000)
        if (next !== 'wait') end(next)
      }
      source.connect(reader)
      reader.connect(audio.destination)
      const how = await ended
      reader.onaudioprocess = null
      return how === 'done' && gate.spoke ? toWav(chunks) : null
    } finally {
      stream.getTracks().forEach((t) => t.stop())
      void audio.close()
    }
  }
  return { result: run(), finish: () => end('done'), cancel: () => end('cancel') }
}
