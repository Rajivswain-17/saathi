import { expect, it } from 'vitest'
import { correction, newTasks, understand } from '../src/core/voice'
import type { Commitment } from '../src/core/types'

const key = process.env.SARVAM_API_KEY ?? ''
const NOW = new Date(2026, 11, 28, 10, 0)
const make = (id: string, action: string, person: string): Commitment => ({ id, direction: 'mine', action, person, dueAt: '2026-12-29T18:00', quote: '', context: '', source: 'typed', app: '', place: '', proof: null, draft: null, status: 'pending', createdAt: '2026-12-28T04:00:00Z' })
const R = make('r', 'Send invoice and ratio', 'resume')
const list = [R, make('j', 'Send birthday card', 'Virat Kohli')]
const short = (t: { action: string; person: string }): string => `${t.action.toLowerCase().replace(/\b(the|a|an) /g, '')}>${t.person}`

/** Several tasks in one sentence, as said by the owner and others. */
const SPLIT: [string, string[]][] = [
  ['Kal Priya ko invoice aur Rahul ko resume bhejna hai', ['send invoice>Priya', 'send resume>Rahul']],
  // One promise or two are both right here, as long as Priya gets both things.
  ['Priya ko kal invoice aur report bhejna hai', ['send invoice and report>Priya']],
  ['Remind me to call Amit today at 5 pm and send the budget sheet to Bapuni tomorrow', ['call amit>Amit', 'send budget sheet>Bapuni']],
  ['Yaad rakhna, kal Priya ko call karna hai aur Rahul ko photos bhejna hai', ['call priya>Priya', 'send photos>Rahul']],
  ['Kal shaam tak Bapuni ko resume bhejna hai', ['send resume>Bapuni']],
  ['Hey, kal Priya ko invoice aur Rahul ko resume bhejna hai.', ['send invoice>Priya', 'send resume>Rahul']]
]
/** Corrections of a misheard promise. */
const FIX: [string, string, string][] = [
  ['Change that ratio to resume, that not ratio, that is resume.', 'send invoice and resume', ''],
  ['Ratio nahi, resume hai.', 'send invoice and resume', ''],
  ['Usme ratio ki jagah resume likho.', 'send invoice and resume', '']
]

it('corrects and splits', async () => {
  let ok = 0
  let n = 0
  const check = (name: string, good: boolean, got: unknown): void => {
    n++
    if (good) ok++
    else console.log(`correct FAIL ${name} ${JSON.stringify(got)}`)
  }
  await Promise.all([
    ...SPLIT.map(async ([said, want], i) => {
      await new Promise((r) => setTimeout(r, i * 2500))
      const got = await newTasks(key, said, [], NOW)
      const names = got.map(short)
      check(said, (names.join() === 'send invoice>Priya,send report>Priya' && want[0]!.includes('report')) || names.length === want.length && want.every((w) => names.some((g) => g === w || (w.startsWith('call') && g.startsWith('call') && g.endsWith(w.slice(w.indexOf('>')))))) && got.every((t) => t.dueAt), got)
    }),
    ...FIX.map(async ([said, action, person], i) => {
      await new Promise((r) => setTimeout(r, 1200 + i * 2500))
      const c = await understand(key, said, list, 'r')
      const got = c.intent === 'change' ? await correction(key, said, R) : null
      check(said, got !== null && got.action.toLowerCase() === action && got.person === person, [c, got])
    }),
    (async () => {
      await new Promise((r) => setTimeout(r, 9000))
      for (const said of ['Okay, to whom to send invoice and resume?', 'To whom to send, kisko bhejna hai?']) check(said, (await understand(key, said, list, 'r')).intent === 'about', said)
      const all = await understand(key, 'Okay, saare promises clear ho gaye hain, sabko done kar do.', list, 'r')
      check('sabko done', all.intent === 'many', all)
    })()
  ])
  console.log(`correct: ${ok}/${n} correct`)
  expect(ok).toBeGreaterThanOrEqual(n - 1)
}, 55_000)
