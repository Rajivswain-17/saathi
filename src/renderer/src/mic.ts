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

/**
 * Decides when the user talks over Saathi. It knows how loud Saathi is at this moment, and learns how much
 * of that comes back through the microphone, so a loud speaker does not stop its own sentence.
 */
export class BargeGate {
  private noise = 0.004
  /** How much of Saathi's voice comes back. Close to 0 with earphones. */
  leak = 0
  private learnedMs = 0
  private loudMs = 0

  /** Returns true once somebody has really been talking for about a third of a second in total. */
  hear(loudness: number, playing: number, ms: number): boolean {
    const speaking = playing > 0.01
    const learning = speaking && this.learnedMs < 450
    const loud = !learning && loudness > Math.max(0.02, this.noise * 3, this.leak * playing * 2)
    if (speaking && !loud) {
      this.learnedMs += ms
      const back = Math.min(0.5, loudness / playing)
      this.leak += (back - this.leak) * (learning && back > this.leak ? 0.4 : 0.05)
    }
    if (!speaking && !loud) this.noise += (loudness - this.noise) * (loudness < this.noise ? 0.3 : 0.05)
    // Echo cancelling cuts the user's words into pieces while both are talking, so gaps count back slowly.
    this.loudMs = loud ? this.loudMs + ms : Math.max(0, this.loudMs - ms * 0.2)
    return this.loudMs >= 280
  }
}

/** What Saathi is saying while the microphone waits for the user to cut in. */
export interface Over {
  /** How loud Saathi's own voice is right now. */
  playing(): number
  onInterrupt(): void
}
/** Kept from before the interruption was noticed, so the first word is not lost. */
const PRE_ROLL_MS = 1500
/** Below this, Saathi's voice does not reach the microphone, as with earphones. */
const NO_ECHO = 0.03

/** Reads how loud a WAV file is over time. The result covers the last third of a second, for slow speakers. */
export async function loudnessOf(base64: string): Promise<(seconds: number) => number> {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  const data = (await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes.buffer)).getChannelData(0)
  const step = RATE / 20
  const levels = Array.from({ length: Math.ceil(data.length / step) }, (_, i) => {
    const part = data.subarray(i * step, (i + 1) * step)
    return Math.sqrt(part.reduce((n, v) => n + v * v, 0) / part.length)
  })
  return (seconds) => Math.max(0, ...levels.slice(Math.max(0, Math.floor(seconds * 20) - 7), Math.floor(seconds * 20) + 2))
}

export interface Listening {
  /** Settles when the microphone is open. */
  ready: Promise<void>
  /** The recording, or null when nobody spoke or it was cancelled. */
  result: Promise<Uint8Array | null>
  finish(): void
  cancel(): void
}

/**
 * Opens the microphone for one sentence, and always closes it again. With `over`, it first waits for the user
 * to talk over Saathi. Until then nothing is kept but the last moment, and nothing leaves this computer.
 */
export function listen(onLevel: (level: number) => void, over?: Over): Listening {
  let open: () => void = () => undefined
  let fail: (e: unknown) => void = () => undefined
  const ready = new Promise<void>((yes, no) => ((open = yes), (fail = no)))
  ready.catch(() => undefined)
  let waiting = over !== undefined
  let end: (how: 'done' | 'silent' | 'cancel') => void = () => undefined
  const ended = new Promise<'done' | 'silent' | 'cancel'>((r) => (end = r))
  const run = async (): Promise<Uint8Array | null> => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: !over } })
    // Echo cancelling also removes the user's first words while Saathi speaks. With earphones there is no echo,
    // so the plain sound is better. Both are kept until it is clear which one to use.
    const plain = over ? await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false } }).catch(() => null) : null
    const audio = new AudioContext({ sampleRate: RATE })
    const readers: ScriptProcessorNode[] = []
    const read = (from: MediaStream, hear: (data: Float32Array, loudness: number, ms: number) => void): void => {
      const reader = audio.createScriptProcessor(1024, 1, 1)
      reader.onaudioprocess = (e) => {
        const data = new Float32Array(e.inputBuffer.getChannelData(0))
        hear(data, Math.sqrt(data.reduce((n, v) => n + v * v, 0) / data.length), (data.length / RATE) * 1000)
      }
      audio.createMediaStreamSource(from).connect(reader)
      reader.connect(audio.destination)
      readers.push(reader)
    }
    try {
      const chunks: Float32Array[] = []
      const plainChunks: Float32Array[] = []
      const gate = new SpeechGate()
      const barge = new BargeGate()
      const plainBarge = new BargeGate()
      let usePlain = false
      /** Returns true at the moment the user cuts in. */
      const cutIn = (kept: Float32Array[], by: BargeGate, loudness: number, ms: number): boolean => {
        if (kept.length * ms > PRE_ROLL_MS) kept.shift()
        if (!by.hear(loudness, over!.playing(), ms)) return false
        waiting = false
        gate.spoke = true
        usePlain = plain !== null && plainBarge.leak < NO_ECHO
        over!.onInterrupt()
        return true
      }
      if (plain) read(plain, (data, loudness, ms) => {
        plainChunks.push(data)
        if (waiting) cutIn(plainChunks, plainBarge, loudness, ms)
      })
      read(stream, (data, loudness, ms) => {
        chunks.push(data)
        onLevel(Math.min(1, loudness * 9))
        if (waiting) return void cutIn(chunks, barge, loudness, ms)
        const next = gate.hear(loudness, ms)
        if (next !== 'wait') end(next)
      })
      open()
      const how = await ended
      readers.forEach((r) => (r.onaudioprocess = null))
      return how === 'done' && gate.spoke ? toWav(usePlain ? plainChunks : chunks) : null
    } finally {
      for (const s of [stream, plain]) s?.getTracks().forEach((t) => t.stop())
      void audio.close()
    }
  }
  const result = run()
  result.catch(fail)
  return { ready, result, finish: () => end('done'), cancel: () => end('cancel') }
}
