import { expect, it } from 'vitest'
import { pendingLine, pointedAt, saysMore, understand } from '../src/core/voice'
import type { Commitment } from '../src/core/types'

const key = process.env.SARVAM_API_KEY ?? ''
const make = (id: string, action: string, person: string, dueAt: string | null): Commitment => ({ id, direction: 'mine', action, person, dueAt, quote: '', context: '', source: 'slack', app: '', place: '', proof: null, draft: null, status: 'pending', createdAt: '2026-12-26T04:00:00Z' })
const list = [make('a', 'Send budget sheet', 'Bapuni', '2027-01-04T18:00'), make('b', 'Call Priya', 'Priya', '2027-01-05T11:00'), make('c', 'Send resume', 'Bapuni', null)]
const earlier = [{ heard: 'What all promises are left?', reply: pendingLine(list) }]

/** What people say after hearing their list. */
const SAY: [string, string][] = [
  ['Okay, tell the timing of each one.', 'times'], ['Sabka time batao.', 'times'], ['Inki deadline kya hai?', 'times'], ['Kitna time bacha hai?', 'times'], ['Sabu ra samaya kuha.', 'times'],
  ['Pehla wala kisko bhejna hai?', 'about a'], ['Dusra wala ho gaya.', 'done b'], ['The last one is done.', 'done c'], ['Teesra wala kal tak kar do.', 'set_time c'], ['Pehle wale ke liye mail banao.', 'write_email a'],
  ['Kitne promises baaki hain?', 'list'], ['Phir se bolo.', 'repeat'], ['What did you say?', 'repeat'], ['Kal ke liye kya hai?', 'ask'], ['Sabse pehle kya karu?', 'next'],
  ['Resume wala hata do.', 'remove c'], ['Delete the resume one.', 'remove c'], ['Resume bhej diya.', 'done c'], ['What can you do?', 'help'], ['Thank you.', 'close'],
  ['Okay, bye, done.', 'close'], ["It's not done, I just said to you bye, okay?", 'undo'], ['Nahi nahi, abhi nahi hua, wapas karo.', 'undo'], ['Chalo bye.', 'close']
]

it('understands follow-up questions', async () => {
  let ok = 0
  await Promise.all(SAY.map(async ([said, want], i) => {
    await new Promise((r) => setTimeout(r, i * 800))
    const pointed = list.find((c) => c.id === pointedAt(said, ['a', 'b', 'c']))
    const c = await understand(key, said, pointed ? [pointed] : list, pointed?.id ?? null, earlier)
    const got = 'id' in c && c.id ? `${c.intent} ${c.id}` : c.intent
    if (got === want) ok++
    else console.log(`talk FAIL ${said} ${got}, not ${want}`)
  }))
  console.log(`talk: ${ok}/${SAY.length} correct`)
  expect(ok).toBeGreaterThanOrEqual(SAY.length - 2)
}, 55_000)

/** Said by the owner right after hearing everything. Each one must read the list again, not "that was all". */
const AGAIN = ['Kya hai thoda bataoge mujhe?', 'Sorry, mere kya kya promises hain batao mujhe.', 'Matlab kya kya pending promises hain, mujhe batao thoda.', 'Are kya hai vo to batao pehle.', 'Mujhe fir se sunao mere promises.', 'What are my promises?', 'Mera kya kya baaki hai?']

it('reads the list again when asked again', async () => {
  let ok = 0
  await Promise.all(AGAIN.map(async (said, i) => {
    await new Promise((r) => setTimeout(r, i * 1200))
    const { intent } = await understand(key, said, list, null, earlier)
    if (intent === 'list' || intent === 'repeat' || (intent === 'more' && !saysMore(said))) ok++
    else console.log(`again FAIL ${said} ${intent}`)
  }))
  console.log(`again: ${ok}/${AGAIN.length} correct`)
  expect(ok).toBeGreaterThanOrEqual(AGAIN.length - 1)
}, 55_000)

const MANY: [string, string][] = [
  ['Okay, ye donon pending promises completed hai, so in donon ko done kar do.', 'done ab'], ['Sab completed hain mere promises.', 'done abc'], ['Both are done.', 'done ab'],
  ['Budget sheet aur resume dono bhej diye.', 'done ac'], ['Resume chhod ke sab ho gaya.', 'done ab'], ['Dono delete kar do.', 'remove ab'], ['Dono ke liye ek ghante baad yaad dilana.', 'snooze ab'], ['Duita jaka hoi gala.', 'done ab']
]

it('understands several promises at once', async () => {
  let ok = 0
  await Promise.all(MANY.map(async ([said, want], i) => {
    await new Promise((r) => setTimeout(r, i * 1200))
    const c = await understand(key, said, list, null, earlier, false, ['a', 'b'])
    const got = c.intent === 'many' ? `${c.what} ${[...c.ids].sort().join('')}` : c.intent
    if (got === want) ok++
    else console.log(`many FAIL ${said} ${JSON.stringify(c)}, not ${want}`)
  }))
  console.log(`many: ${ok}/${MANY.length} correct`)
  expect(ok).toBeGreaterThanOrEqual(MANY.length - 1)
}, 55_000)
