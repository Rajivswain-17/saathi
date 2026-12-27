import type { Signal } from '../core/types'

const SARVAM = 'https://api.sarvam.ai/'

/** 3 is good, 2 is medium, 1 is slow. Every answer needs several trips to Sarvam, so each delay counts many times. */
export const levelOf = (ms: number): Signal['level'] => (ms <= 250 ? 3 : ms <= 600 ? 2 : 1)

async function trip(): Promise<number> {
  const start = performance.now()
  await fetch(SARVAM, { method: 'HEAD', signal: AbortSignal.timeout(6000) })
  return performance.now() - start
}

/** Measures a trip to Sarvam and back. Sends no data. Opening the connection takes longer, so the first trip does not count. */
export async function measure(): Promise<Signal> {
  try {
    await trip()
    const ms = Math.round(Math.min(await trip(), await trip()))
    return { level: levelOf(ms), ms }
  } catch {
    return { level: 0, ms: null }
  }
}
