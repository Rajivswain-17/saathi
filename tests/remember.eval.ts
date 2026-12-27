import { expect, it } from 'vitest'
import { findPromises, newTask, understand } from '../src/core/voice'
import type { Turn } from '../src/core/voice'
import type { Commitment } from '../src/core/types'

const NOW = new Date(2026, 11, 26, 3, 55)
const LIST: Commitment[] = [
  { id: 'a', direction: 'mine', action: 'Send budget sheet', person: 'Bapuni', dueAt: '2026-12-27T18:00', quote: '', context: '', source: 'slack', app: '', place: '', proof: null, draft: null, status: 'pending', createdAt: '2026-12-26T04:00:00Z' }
]
const ASKED = 'Sure. Please tell me what you have to do, for whom and when.'
interface Want {
  action: RegExp
  person: string
  dueAt: string | null
}

const CASES: [Turn[], string, Want][] = [
  [[], 'Yaad rakhna, kal Priya ko invoice bhejna hai.', { action: /send.*invoice/i, person: 'Priya', dueAt: '2026-12-27T18:00' }],
  [[], 'Are main bol raha hoon ki bas yaad matlab promise mein add kar do ki yaad rakhna mujhe kal Priya ko invoice bhejna hai, okay? Mujhe remind kar dena kal.', { action: /send.*invoice/i, person: 'Priya', dueAt: '2026-12-27T18:00' }],
  [[], 'Mujhe Monday subah remind karna ki Rahul ko call karna hai.', { action: /call/i, person: 'Rahul', dueAt: '2026-12-28T09:00' }],
  [[], 'Remember that I have to submit the project report by 5 pm today.', { action: /submit.*report/i, person: '', dueAt: '2026-12-26T17:00' }],
  [[], 'Bijli ka bill bharna hai, yaad rakhna.', { action: /pay.*bill/i, person: '', dueAt: null }],
  // Said by the owner. The new task must not be mixed with the one before.
  [[{ heard: 'Yaad rakhna, kal Bapuni ko budget sheet bhejna hai', reply: 'Okay, maine ise save kar liya hai.' }], 'Aur ek add aur ek add kar lo, yaad rakhna kal Bapuni ko resume bhi bhejna hai.', { action: /^send (?:the |my |a )?resume$/i, person: 'Bapuni', dueAt: '2026-12-27T18:00' }],
  [[{ heard: 'Ek nayi cheez yaad rakhna', reply: ASKED }], 'Kal Amit ko contract bhejna hai.', { action: /send.*contract/i, person: 'Amit', dueAt: '2026-12-27T18:00' }]
]

it('remembers a task told by voice', async () => {
  const key = process.env.SARVAM_API_KEY
  if (!key) throw new Error('Set SARVAM_API_KEY to run this.')
  let passed = 0
  await Promise.all(
    CASES.map(async ([earlier, said, want], i) => {
      await new Promise((r) => setTimeout(r, i * 2500))
      const command = await understand(key, said, LIST, 'a', earlier).catch((e: Error) => ({ intent: e.message }))
      const got = await newTask(key, said, earlier.map((t) => t.heard), NOW).catch((e: Error) => e.message)
      const ok = command.intent === 'remember' && got !== null && typeof got === 'object' && want.action.test(got.action) && got.person === want.person && got.dueAt === want.dueAt
      if (ok) passed++
      console.log(`remember ${ok ? 'PASS' : 'FAIL'} ${said.slice(0, 45)} -> ${command.intent} ${JSON.stringify(got)}`)
    })
  )
  console.log(`remember: ${passed}/${CASES.length} correct`)
  expect(passed).toBeGreaterThanOrEqual(5)
})

const READ: Turn[] = [{ heard: 'Aaj mera kya pending hai?', reply: 'Aapke 5 pending promises hain. Aapko client report send karni hai. 2 aur hain. Kya aap unhe sunna chahte hain?' }]
const MORE: [string, string][] = [
  ['Aur do aur kya kya hai, thoda batayenge?', 'more'],
  ['Haan, batao.', 'more'],
  ['Baaki ke do bata do.', 'more'],
  ['Yes, tell me the rest.', 'more'],
  ['Nahi, bas.', 'close']
]

it('continues a list that was cut short', async () => {
  const key = process.env.SARVAM_API_KEY ?? ''
  let passed = 0
  await Promise.all(
    MORE.map(async ([said, want], i) => {
      await new Promise((r) => setTimeout(r, i * 1500))
      const got = await understand(key, said, LIST, null, READ).catch((e: Error) => ({ intent: e.message }))
      if (got.intent === want) passed++
      console.log(`more ${got.intent === want ? 'PASS' : 'FAIL'} ${said} -> ${got.intent}`)
    })
  )
  expect(passed).toBe(MORE.length)
})

const make = (id: string, action: string, person: string, dueAt: string | null, direction: 'mine' | 'waiting' = 'mine'): Commitment => ({ ...LIST[0]!, id, action, person, dueAt, direction })
const MANY = [
  make('report', 'Send client report', '', '2026-12-25T19:45'),
  make('list', 'Send client list', 'Bapuni', '2026-12-27T18:00'),
  make('sheet', 'Send budget sheet', 'Bapuni', '2026-12-27T18:00'),
  make('invoice', 'Send invoice', 'Priya', '2026-12-28T18:00'),
  make('call', 'Call Rahul', 'Rahul', '2026-12-26T09:00'),
  make('offer', 'Send offer letter', 'Neha', '2026-12-26T17:00', 'waiting')
]
// The first two are the exact words that failed on the owner's laptop.
const ASK: [string, string, string[]?][] = [
  ['I mean to the current time, which one should I need to complete first? Tell me.', 'next'],
  ['I mean find out which one should I finish first, which one which deadline is near, so I can finish that first.', 'next'],
  ['Sabse pehle kaunsa kaam karna chahiye?', 'next'],
  ['Kiski deadline sabse paas hai?', 'next'],
  ['Bapuni ko kya kya bhejna hai?', 'ask', ['list', 'sheet']],
  ['Aaj ke liye kya hai mera?', 'ask', ['call']],
  ['Kaunse kaam late ho gaye hain?', 'ask', ['report']],
  ['Kaun mujhe kuch bhejne wala hai?', 'ask', ['offer']],
  ['Monday ko kya karna hai?', 'ask', ['invoice']]
]

it('answers questions about the promises', async () => {
  const key = process.env.SARVAM_API_KEY ?? ''
  let passed = 0
  await Promise.all(
    ASK.map(async ([said, want, ids], i) => {
      await new Promise((r) => setTimeout(r, i * 2500))
      const got = await understand(key, said, MANY, null).catch((e: Error) => ({ intent: e.message }))
      const found = ids ? (await findPromises(key, said, MANY, [], NOW).catch(() => [])).map((c) => c.id).sort() : undefined
      const ok = got.intent === want && JSON.stringify(found) === JSON.stringify(ids)
      if (ok) passed++
      console.log(`ask ${ok ? 'PASS' : 'FAIL'} ${said.slice(0, 60)} -> ${got.intent} ${found?.join(',') ?? ''}`)
    })
  )
  console.log(`ask: ${passed}/${ASK.length} correct`)
  expect(passed).toBeGreaterThanOrEqual(8)
})
