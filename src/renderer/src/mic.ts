const RATE = 16_000
const START_MS = 8_000
const MAX_MS = 25_000
const SILENCE_MS = 1_100
/** Sarvam reads at most 30 seconds at once. */
const FULL_MS = 28_000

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

  /** Sounds below `min` never count. `silence` is the pause that ends a sentence. */
  constructor(private min = 0.012, public silence = SILENCE_MS) {}

  /** True while words are coming, with only small gaps. */
  get quiet(): number {
    return this.quietMs
  }
  get talking(): boolean {
    return this.quietMs < 350
  }

  /** Returns `wait` while listening, `done` when the user has finished, `silent` when nobody spoke. */
  hear(loudness: number, ms: number): 'wait' | 'done' | 'silent' {
    this.totalMs += ms
    const loud = loudness > Math.max(this.min, this.noise * 3)
    // Follow the room's background sound, quickly down and slowly up.
    if (!loud) this.noise += (loudness - this.noise) * (loudness < this.noise ? 0.3 : 0.05)
    this.loudMs = loud ? this.loudMs + ms : 0
    this.quietMs = loud ? 0 : this.quietMs + ms
    // A door or a key press is shorter than a word.
    if (this.loudMs >= 160) this.spoke = true
    if (!this.spoke) return this.totalMs >= START_MS && !loud ? 'silent' : 'wait'
    return this.quietMs >= this.silence || this.totalMs >= MAX_MS ? 'done' : 'wait'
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

  constructor(private min = 0.02) {}

  /** Returns true once somebody has really been talking for about a third of a second in total. */
  hear(loudness: number, playing: number, ms: number): boolean {
    const speaking = playing > 0.01
    const learning = speaking && this.learnedMs < 450
    const loud = !learning && loudness > Math.max(this.min, this.noise * 3, this.leak * playing * 2)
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

/** What Saathi is saying while the microphone waits for the user. */
export interface Over {
  /** How loud Saathi's own voice is right now. */
  playing(): number
  /** Somebody began to talk. It may be only an "okay". */
  onTalk(): void
  /** They are still talking, so it is more than an "okay". */
  onSure(): void
}
/** Gets the recording so far, for the words on screen. `begin` is a pause, and `over` means that the user went on. */
export interface Pause {
  during?(wav: Uint8Array): void
  /** The recording is as long as it can be, and the microphone is off. */
  full?(): void
  begin(wav: Uint8Array): void
  over(): void
}
const PAUSE_MS = 450
/** An "okay, okay" is over by then. */
const SURE_MS = 1500
/** How loud the user is, learned when they talk to Saathi. People and a TV behind them are quieter. */
const LEVEL = 'voice-level'
const userLevel = (): number => Number(localStorage.getItem(LEVEL)) || 0
export function learnLevel(level: number): void {
  if (!(level > 0.002)) return
  const old = userLevel()
  localStorage.setItem(LEVEL, String(old ? old * 0.6 + level * 0.4 : level))
}

/** Makes a quiet recording louder for speech recognition. */
function louder(chunks: Float32Array[]): Float32Array[] {
  let peak = 0
  for (const c of chunks) for (const v of c) peak = Math.max(peak, Math.abs(v))
  const gain = peak > 0 ? Math.min(20, 0.7 / peak) : 1
  return gain > 1 ? chunks.map((c) => c.map((v) => v * gain)) : chunks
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
  /** How loud the user was. */
  level(): number
  finish(): void
  cancel(): void
}

/**
 * Opens the microphone for one sentence, and always closes it again. With `over`, it first waits for the user
 * to talk over Saathi. Until then nothing is kept but the last moment, and nothing leaves this computer.
 * `auto` means Saathi opened it by itself, so voices much quieter than the user's are ignored.
 * `manual` means the user pressed a button: a pause does not end the sentence, only `finish` does.
 */
export function listen(onLevel: (level: number) => void, { over, auto = false, manual = false, pause }: { over?: Over; auto?: boolean; manual?: boolean; pause?: Pause } = {}): Listening {
  let open: () => void = () => undefined
  let fail: (e: unknown) => void = () => undefined
  const ready = new Promise<void>((yes, no) => ((open = yes), (fail = no)))
  ready.catch(() => undefined)
  let waiting = over !== undefined
  let end: (how: 'done' | 'silent' | 'cancel') => void = () => undefined
  const ended = new Promise<'done' | 'silent' | 'cancel'>((r) => (end = r))
  /** How loud the user was, without any automatic volume. */
  const heard: number[] = []
  const run = async (): Promise<Uint8Array | null> => {
    const usual = userLevel()
    // The plain sound has no automatic volume, which would make a far voice as loud as a near one. It also keeps
    // the first words, which echo cancelling removes while Saathi speaks. With earphones there is no echo.
    const plainAsked = navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).catch(() => null)
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: !over, autoGainControl: !over || !usual } })
    /** It joins when it is ready. Waiting for it would only cost time. */
    let plain: MediaStream | null = null
    let closed = false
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
      const gate = over ? new SpeechGate(usual ? usual * 0.3 : 0.012, 700) : new SpeechGate()
      const barge = new BargeGate(usual ? usual * 0.45 : 0.02)
      const plainBarge = new BargeGate(usual ? usual * 0.45 : 0.02)
      let usePlain = false
      let sinceMs = 0
      let shownMs = 0
      let sure = false
      let paused = false
      let nearMs = 0
      const cutIn = (kept: Float32Array[], by: BargeGate, loudness: number, ms: number): void => {
        if (kept.length * ms > PRE_ROLL_MS) kept.shift()
        if (!by.hear(loudness, over!.playing(), ms) || !waiting) return
        waiting = false
        gate.spoke = true
        // The plain sound counts only if it was there before the user began.
        usePlain = plainChunks.length * ms >= 900 && plainBarge.leak < NO_ECHO
        over!.onTalk()
      }
      /** Decides when the user has finished, and whether it is more than an "okay". */
      const follow = (loudness: number, ms: number): void => {
        const next = gate.hear(loudness, ms)
        if (next === 'silent' || (next === 'done' && !manual)) return end(next)
        sinceMs += ms
        shownMs += ms
        if (manual && sinceMs >= FULL_MS) {
          // The microphone closes, but nothing is sent until the user presses the button.
          readers.forEach((r) => (r.onaudioprocess = null))
          for (const s of [stream, plain]) s?.getTracks().forEach((t) => t.stop())
          pause?.full?.()
          return pause?.begin(toWav(chunks))
        }
        // Longer recordings are read less often.
        if (pause?.during && gate.spoke && gate.talking && shownMs >= 900 + sinceMs * 0.08) {
          shownMs = 0
          pause.during(toWav(chunks))
        }
        if (pause && gate.spoke && !paused && gate.quiet >= PAUSE_MS) {
          paused = true
          pause.begin(toWav(chunks))
        } else if (pause && paused && gate.quiet === 0) {
          paused = false
          pause.over()
        }
        if (!over || sure || sinceMs < SURE_MS || !gate.talking) return
        sure = true
        // A real sentence may have a short pause in it.
        gate.silence = SILENCE_MS
        over.onSure()
      }
      void plainAsked.then((opened) => {
        if (!opened) return
        if (closed) return opened.getTracks().forEach((t) => t.stop())
        plain = opened
        read(opened, (data, loudness, ms) => {
        plainChunks.push(data)
        if (waiting) return cutIn(plainChunks, plainBarge, loudness, ms)
        if (over) return usePlain ? follow(loudness, ms) : undefined
        if (loudness > 0.003) heard.push(loudness)
        // Quieter than the user for a while: somebody else.
        nearMs = loudness >= usual * 0.35 ? 250 : Math.max(0, nearMs - ms)
        })
      })
      read(stream, (data, loudness, ms) => {
        chunks.push(data)
        onLevel(Math.min(1, loudness * 9))
        if (waiting) return cutIn(chunks, barge, loudness, ms)
        if (over) return usePlain ? undefined : follow(loudness, ms)
        follow(auto && usual && plain && nearMs === 0 ? Math.min(loudness, 0.005) : loudness, ms)
      })
      open()
      const how = await ended
      readers.forEach((r) => (r.onaudioprocess = null))
      return how === 'done' && (gate.spoke || manual) && chunks.length ? toWav(over ? louder(usePlain ? plainChunks : chunks) : chunks) : null
    } finally {
      closed = true
      for (const s of [stream, plain]) s?.getTracks().forEach((t) => t.stop())
      void audio.close()
    }
  }
  const result = run()
  result.catch(fail)
  // The louder sounds are speech, and the rest is pauses.
  const level = (): number => [...heard].sort((a, b) => b - a)[Math.floor(heard.length * 0.2)] ?? 0
  return { ready, result, level, finish: () => end('done'), cancel: () => end('cancel') }
}
