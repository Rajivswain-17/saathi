import { it } from 'vitest'
import { answerLine, findPromises, nextLine, pendingLine, pointedAt, timesFor, timesLine, understand } from '../src/core/voice'
import { englishLine } from '../src/core/speech'
import type { Commitment } from '../src/core/types'
const key = process.env.SARVAM_API_KEY ?? ''
const make = (id: string, action: string, person: string, dueAt: string | null, direction: 'mine' | 'waiting' = 'mine'): Commitment => ({ id, direction, action, person, dueAt, quote: '', context: '', source: 'slack', app: '', place: '', proof: null, draft: null, status: 'pending', createdAt: '2026-12-26T04:00:00Z' })
const list = [make('a', 'Send budget sheet', 'Bapuni', '2026-12-28T18:00'), make('b', 'Call Priya', 'Priya', '2026-12-29T11:00'), make('c', 'Send resume', 'Bapuni', null), make('d', 'Share design files', 'Rahul', '2026-12-28T12:00', 'waiting')]
const mine = list.filter((c) => c.direction === 'mine')
const earlier = [{ heard: 'What all promises are left?', reply: pendingLine(mine) }]
const SAY: [string, string][] = [
  ['Who is the first one for?', 'budget/Bapuni'], ['Pehla wala kisko bhejna hai?', 'budget/Bapuni'], ['Tell me about the second one.', 'b'], ['Dusra wala ho gaya.', 'done b'], ['The last one is done.', 'done c'], ['Teesra wala kal tak kar do.', 'set_time c'],
  ['How many are left?', 'list'], ['Kitne promises baaki hain?', 'list'], ['Repeat that please.', 'list'], ['Phir se bolo.', 'list'], ['What did you say?', 'list'], ['Which one is for today?', 'ask none'], ['Kal ke liye kya hai?', 'ask a'],
  ['Which ones have no deadline?', 'c'], ['Who is waiting for me?', 'mine'], ['Mujhe kaun kya dega?', 'd'], ['What do I have to send to Bapuni?', 'a c'], ['Is anything late?', 'none'], ['Remind me about the call one hour before.', 'snooze?'], ['Move the budget sheet to 30 December.', 'set_time a'],
  ['Delete the resume one.', '?'], ['Resume wala hata do.', '?'], ['Thank you.', 'close'], ['What can you do?', 'help'], ['Tum kya kar sakte ho?', 'help'], ['Pehle wale ke liye mail banao.', 'write_email a'], ['Sabse pehle kya karu?', 'next'], ['Resume bhej diya.', 'done c'], ['Dusre wale ka time kya hai?', 'time b']]
it('talks', async () => {
  await Promise.all(SAY.map(async ([said, want], i) => {
    await new Promise((r) => setTimeout(r, i * 350))
    const p = list.find((x) => x.id === pointedAt(said, ['a', 'b', 'c']))
    const c = await understand(key, said, p ? [p] : list, p?.id ?? null, earlier)
    const say = c.intent === 'times' ? timesLine(timesFor(said, p ? [p] : list, ['a', 'b', 'c'])) : c.intent === 'ask' ? answerLine(await findPromises(key, said, list, earlier)) : c.intent === 'next' ? nextLine(mine).text : c.intent === 'about' ? englishLine(list.find((x) => x.id === c.id)!) : c.intent === 'which' ? 'WHICH ONE?' : ''
    console.log('TALK', said, '| want', want, '|', JSON.stringify(c), say)
  }))
}, 56000)
