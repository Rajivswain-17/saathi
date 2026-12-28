import { describe, expect, it } from 'vitest'
import { answerLine, minutesText, whenText, nextLine, parseCommand, parseTask, pendingLine, search, heardItem, clockTime, givesTime, inEnglish, isBare, clocks, closing, isEcho, isNod, minutesUntil, movedTo, nameOnly, parseChange, parseParts, onlyStop, saysMore, saysYes, severalMeant, swapWord, whichEmail, nothingMore, pointedAt, timesFor, timesLine, withoutCommand, withoutModel } from '../src/core/voice'
import { BargeGate, SpeechGate, toWav } from '../src/renderer/src/mic'
import { levelOf } from '../src/main/signal'
import type { Commitment } from '../src/core/types'

const make = (id: string, action: string, person: string): Commitment => ({
  id, direction: 'mine', action, person, dueAt: '2026-12-26T18:00', quote: '', context: '', source: 'slack', app: '', place: '', proof: null, draft: null, status: 'pending', createdAt: '2026-12-26T04:00:00Z'
})
const A = make('a', 'Send invoice', 'Bapuni')
const B = make('b', 'Call Priya', 'Priya')
const say = (intent: string, named = '', number = 0, minutes = 0, person = ''): string => JSON.stringify({ intent, named, number, person, minutes })

describe('voice commands', () => {
  it('acts on the promise the user named', () => {
    expect(parseCommand(say('done', 'प्रिया', 2), 'प्रिया वाला हो गया', [A, B], 'a')).toEqual({ intent: 'done', id: 'b' })
    expect(parseCommand(say('snooze', 'invoice', 1, 30), 'invoice baad mein', [A, B], null)).toEqual({ intent: 'snooze', id: 'a', minutes: 30 })
  })
  it('uses the reminder on screen when nothing was named, whatever the model says', () => {
    expect(parseCommand(say('done', '', 2), 'ho gaya', [A, B], 'a')).toEqual({ intent: 'done', id: 'a' })
    expect(parseCommand(say('write_email', 'formal style mein', 0), 'uske liye mail ready karo formal style mein', [A, B], 'a')).toEqual({ intent: 'write_email', id: 'a' })
    expect(parseCommand(say('write_email', 'Bapuni', 0), 'uske liye mail ready karo', [A, B], 'a')).toEqual({ intent: 'write_email', id: 'a' })
    expect(parseCommand(say('write_email', 'Sharma sir', 0), 'Sharma sir ke liye mail banao', [A, B], 'a')).toEqual({ intent: 'write_email', id: null })
    expect(parseCommand(say('write_email', 'उसके लिए', 2), 'उसके लिए मेल बनाओ', [A, B], 'a')).toEqual({ intent: 'write_email', id: 'a' })
  })
  it('keeps to the promise just talked about when its person is named', () => {
    const C = make('c', 'Send resume', 'Bapuni')
    const said = 'Uske liye mail ready karo Bapuni ke liye.'
    expect(parseCommand(say('write_email', 'Bapuni', 0), said, [A, B, C], 'c')).toEqual({ intent: 'write_email', id: 'c' })
    expect(parseCommand(say('write_email', 'Bapuni', 0), said, [A, B, C], null)).toEqual({ intent: 'write_email', id: null })
    expect(whichEmail(said, [A, B, C])).toBe('Which promise to Bapuni is the email for? send invoice or send resume?')
    expect(whichEmail('Sharma sir ko mail karo', [A, B, C])).toBeNull()
  })
  it('notes who a promise is for, only with a name the user said', () => {
    expect(parseCommand(say('set_person', '', 0, 0, 'Priya'), 'wo Priya ke liye hai', [A, B], 'a')).toEqual({ intent: 'set_person', id: 'a', person: 'Priya' })
    expect(parseCommand(say('set_person', 'Amit', 0, 0, 'Amit'), 'wo Amit ke liye hai', [A, B], 'a')).toEqual({ intent: 'set_person', id: 'a', person: 'Amit' })
    expect(parseCommand(say('set_person', '', 0, 0, 'Amit'), 'wo Priya ke liye hai', [A, B], 'a')).toEqual({ intent: 'unclear' })
  })
  it('trusts the words that were said over the model', () => {
    expect(parseCommand(say('done'), 'Invoice ho gaya', [A, B], 'b')).toEqual({ intent: 'done', id: 'a' })
    expect(parseCommand(say('done', 'Priya', 1), 'Priya wala ho gaya', [A, B], 'a')).toEqual({ intent: 'done', id: 'b' })
    const C = make('c', 'Send invoice', 'Rahul')
    expect(parseCommand(say('done'), 'invoice ho gaya', [A, C], null)).toEqual({ intent: 'which' })
    expect(parseCommand(say('done'), 'Rahul wala invoice ho gaya', [A, C], null)).toEqual({ intent: 'done', id: 'c' })
  })
  it('asks instead of guessing', () => {
    expect(parseCommand(say('done', 'Priya', 2), 'प्रिया वाला हो गया', [A, B], 'a')).toEqual({ intent: 'which' })
    expect(parseCommand(say('done', 'Bapuni', 1), 'बापुनी वाला हो गया', [A, B], 'a')).toEqual({ intent: 'done', id: 'a' })
    expect(parseCommand(say('done', '', 1), 'ho gaya', [A, B], null)).toEqual({ intent: 'which' })
    expect(parseCommand(say('done', 'report', 0), 'report ho gaya', [A, B], 'a')).toEqual({ intent: 'which' })
    expect(parseCommand(say('done'), 'ho gaya', [], null)).toEqual({ intent: 'which' })
  })
  it('uses the only promise, and safe snooze times', () => {
    expect(parseCommand(say('done'), 'ho gaya', [A], null)).toEqual({ intent: 'done', id: 'a' })
    expect(parseCommand(say('snooze'), 'baad mein', [A], 'a')).toMatchObject({ minutes: 10 })
    expect(parseCommand(say('snooze', '', 0, 999999), 'baad mein', [A], 'a')).toMatchObject({ minutes: 10080 })
  })
  it('says what to do first, from the real time', () => {
    const now = new Date(2026, 11, 26, 10)
    const at = (id: string, dueAt: string | null): Commitment => ({ ...make(id, `Send ${id}`, 'Priya'), dueAt })
    const soon = at('soon', '2026-12-26T13:00'), later = at('later', '2026-12-28T09:00'), late = at('late', '2026-12-25T19:45'), none = at('none', null)
    expect(nextLine([later, none, soon], now)).toMatchObject({ id: 'soon', text: expect.stringMatching(/^This one has the nearest deadline\. You promised on Slack to send soon to Priya by 1:00.pm today\. You have about 3 hours left\.$/i) })
    expect(nextLine([later, soon, late], now)).toMatchObject({ id: 'late', text: expect.stringMatching(/^Do this one first, because it is already late\. .*send late .*After that, .*send soon/) })
    expect(nextLine([none], now).id).toBe('none')
    expect(nextLine([], now).id).toBeNull()
  })
  it('searches the promises exactly', () => {
    const now = new Date(2026, 11, 26, 20)
    const other: Commitment = { ...make('w', 'Send offer', 'Neha'), direction: 'waiting', dueAt: '2026-12-27T09:00' }
    const all = [A, B, other]
    const any = { who_does_it: 'any' as const, person: '', only_late: false, date: '' }
    const ids = (f: object): string[] => search(all, { ...any, ...f }, now).map((c) => c.id)
    expect(ids({})).toEqual(['a', 'b', 'w'])
    expect(ids({ person: 'bapuni' })).toEqual(['a'])
    expect(ids({ who_does_it: 'other_person' })).toEqual(['w'])
    expect(ids({ only_late: true })).toEqual(['a', 'b'])
    expect(ids({ date: '2026-12-27' })).toEqual(['w'])
  })
  it('answers questions only from saved facts', () => {
    const now = new Date(2026, 11, 26, 10)
    expect(answerLine([], now)).toBe('I found no pending promise like that.')
    expect(answerLine([A, { ...B, direction: 'waiting' }], now)).toMatch(/^I found 2\. You promised on Slack to send invoice to Bapuni by .* Priya has to call Priya for you by /)
    expect(parseCommand(say('about'), 'which one should I finish', [A, B], null)).toEqual({ intent: 'ask' })
  })
  it('reads out what is pending', () => {
    const now = new Date(2026, 11, 26, 10)
    expect(pendingLine([], now)).toBe('You have no pending promises.')
    const all = [A, B, make('c', 'Send list', 'Amit'), make('d', 'Pay bill', ''), make('e', 'Book ticket', '')]
    expect(pendingLine(all, now)).toMatch(/^You have 5 pending promises\. You promised on Slack to send invoice to Bapuni by 6:00.pm today\. .*There are 2 more\. Do you want to hear them\?$/i)
    expect(pendingLine(all, now, 3)).toMatch(/^Here are the next 2\. You promised on Slack to pay bill .* You promised on Slack to book ticket by 6:00.pm today\.$/i)
    expect(parseCommand(say('list'), 'Aur do aur kya kya hai, thoda batayenge?', all, null)).toEqual({ intent: 'more' })
    expect(parseCommand(say('ask'), 'Aaj mera kya pending hai?', all, null)).toEqual({ intent: 'list' })
    expect(parseCommand(say('list'), 'Aaj mera kya pending hai?', all, null)).toEqual({ intent: 'list' })
    expect(pendingLine([A], new Date(2026, 11, 27, 10))).toMatch(/^You have one pending promise\. You promised on Slack to send invoice to Bapuni\. It is late, the deadline was yesterday at 6:00.pm\.$/i)
    expect([minutesText(1), minutesText(30), minutesText(60), minutesText(120)]).toEqual(['1 minute', '30 minutes', '1 hour', '2 hours'])
  })
})

describe('a task told by voice', () => {
  const t = { action: 'send invoice', person: 'Priya', deadline_words: 'kal', due_date: '2026-12-27', due_time: '18:00' }
  it('keeps what was said, also from the sentence before', () => {
    expect(parseTask(JSON.stringify(t), 'Yaad rakhna, kal Priya ko invoice bhejna hai', [])).toEqual({ action: 'Send invoice', person: 'Priya', dueAt: '2026-12-27T18:00' })
    expect(parseTask(JSON.stringify(t), 'promise mein add kar do', ['kal Priya ko invoice bhejna hai'])).toMatchObject({ person: 'Priya', dueAt: '2026-12-27T18:00' })
  })
  it('drops details that nobody said', () => {
    expect(parseTask(JSON.stringify({ ...t, action: '', deadline_words: '' }), 'kal shaam tak', [], true)).toMatchObject({ dueAt: '2026-12-27T18:00' })
    expect(parseTask(JSON.stringify(t), 'invoice bhejna hai', [])).toEqual({ action: 'Send invoice', person: '', dueAt: null })
    expect(parseTask(JSON.stringify({ ...t, action: ' ' }), 'yaad rakhna', [])).toBeNull()
  })
})

describe('knowing when the user has finished', () => {
  const run = (gate: SpeechGate, loudness: number, ms: number): string => {
    let r = 'wait'
    for (let t = 0; t < ms && r === 'wait'; t += 64) r = gate.hear(loudness, 64)
    return r
  }
  it('closes after 8 seconds of silence', () => {
    const g = new SpeechGate()
    expect(run(g, 0.003, 7800)).toBe('wait')
    expect(run(g, 0.003, 400)).toBe('silent')
  })
  it('waits through a short pause, then stops', () => {
    const g = new SpeechGate()
    expect(run(g, 0.1, 1000)).toBe('wait')
    expect(run(g, 0.003, 900)).toBe('wait')
    expect(run(g, 0.1, 500)).toBe('wait')
    expect(run(g, 0.003, 1500)).toBe('done')
  })
  it('ignores a click, and never records for more than 25 seconds', () => {
    const g = new SpeechGate()
    run(g, 0.3, 64)
    expect(g.spoke).toBe(false)
    expect(run(new SpeechGate(), 0.1, 26_000)).toBe('done')
  })
  it('writes a WAV file', () => {
    const w = toWav([new Float32Array([0, 1, -1])])
    expect(w.length).toBe(50)
    expect(new TextDecoder().decode(w.slice(0, 4))).toBe('RIFF')
    expect(new DataView(w.buffer).getInt16(46, true)).toBe(32767)
  })
})

describe('interrupting', () => {
  /** Saathi speaks at changing loudness, and `echo` of it comes back through the microphone. */
  const talkOver = (echo: number, user: number, from: number, until = 6000): number | null => {
    const g = new BargeGate()
    for (let t = 0; t < 6000; t += 64) {
      const own = 0.1 + 0.08 * Math.sin(t / 130)
      const said = t >= from && t < until ? user * (0.8 + 0.5 * Math.sin(t / 90)) : 0
      if (g.hear(0.004 + own * echo + said, 0.18, 64)) return t
    }
    return null
  }
  it('is not stopped by its own voice, from quiet to loud speakers', () => {
    for (const echo of [0, 0.05, 0.2, 0.45]) expect(talkOver(echo, 0, 0)).toBeNull()
  })
  it('stops within half a second when the user talks', () => {
    for (const echo of [0, 0.05, 0.2]) {
      const at = talkOver(echo, 0.12, 2000)
      expect(at).toBeGreaterThanOrEqual(2200)
      expect(at).toBeLessThan(2600)
    }
  })
  it('notices words that echo cancelling has cut into pieces', () => {
    const g = new BargeGate()
    const run = (loudness: number, frames: number): boolean => Array.from({ length: frames }, () => g.hear(loudness, 0.3, 64)).some(Boolean)
    expect(run(0.002, 10)).toBe(false)
    expect(run(0.25, 2)).toBe(false)
    expect(run(0, 7)).toBe(false)
    expect(run(0.3, 4)).toBe(true)
  })
  it('ignores a door or a key press', () => {
    expect(talkOver(0.05, 0.3, 2000, 2180)).toBeNull()
  })
  it('knows which promise was being read', () => {
    const line = 'You have 2 pending promises. You have to send invoice to Bapuni today. You have to call Priya tomorrow.'
    const at = (cut: number): number => heardItem(line, ['Send invoice', 'Call Priya'], cut)
    expect([at(0.1), at(0.5), at(0.9)]).toEqual([-1, 0, 1])
  })
  it('knows that "okay, okay" is listening, not interrupting', () => {
    for (const t of ['Okay okay okay', 'Haan haan, samajh gaya.', 'Accha, theek hai.', 'Hmm', 'Okay, okay, I understand.', 'haan bhai sahi hai']) expect(isNod(t)).toBe(true)
    for (const t of ['Haan ho gaya', 'Nahi', 'Okay ruko', 'Haan bhej diya', 'Theek hai, kal yaad dilana', '']) expect(isNod(t)).toBe(false)
  })
  it('accepts "wait" and "okay" that Sarvam recognised in another language', () => {
    expect(parseCommand(say('stop'), 'Tike ruha', [A, B], 'a')).toEqual({ intent: 'stop' })
    expect(parseCommand(say('nod'), 'Han bujhigali', [A, B], 'a')).toEqual({ intent: 'nod' })
  })
  it('ignores voices that are much quieter than the user', () => {
    const cuts = (loudness: number, min?: number): boolean => { const g = new BargeGate(min); return Array.from({ length: 40 }, (_, i) => g.hear(i < 10 ? 0.002 : loudness, 0, 64)).some(Boolean) }
    expect(cuts(0.05)).toBe(true)
    expect(cuts(0.05, 0.2 * 0.45)).toBe(false)
    expect(cuts(0.2, 0.2 * 0.45)).toBe(true)
  })
  it('tells "wait" from a real request, and from its own echo', () => {
    for (const t of ['Ruko.', 'Ek minute ruko', 'Wait, wait', 'Arre bas', 'Okay stop']) expect(onlyStop(t)).toBe(true)
    for (const t of ['Ruko, ye wala ho gaya', 'Ek minute baad yaad dilana', 'Haan', '10 minute']) expect(onlyStop(t)).toBe(false)
    expect(isEcho('Bapuni ko invoice send karna hai', 'Aapko aaj Bapuni ko invoice send karna hai.')).toBe(true)
    expect(isEcho('Bapuni ko invoice send kar diya', 'Aapko aaj Bapuni ko invoice send karna hai.')).toBe(false)
    expect(isEcho('ho gaya', 'ho gaya hai ye')).toBe(false)
  })
})

describe('signal', () => {
  it('shows three bars only for a quick connection', () => {
    expect([40, 250, 400, 601, 5000].map(levelOf)).toEqual([3, 3, 2, 1, 1])
  })
})

describe('times', () => {
  const now = new Date('2026-12-27T19:30:00')
  const at = (c: Commitment, dueAt: string | null): Commitment => ({ ...c, dueAt })
  const list = [at(A, '2026-12-28T18:00'), at(B, '2026-12-27T19:00'), at(make('c', 'Send resume', 'Bapuni'), null)]
  it('says when each one is due, how much time is left, and what has no time', () => {
    expect(timesLine(list, now)).toBe('You had to call Priya. It is late, the deadline was today at 7:00 pm. By 6:00 pm tomorrow, you have to send invoice to Bapuni. You have about 23 hours left. You have not set a time to send resume to Bapuni. When do you want to finish it?')
  })
  it('is about the promises just read out, unless one is named', () => {
    const ids = (said: string, read: string[]): string[] => timesFor(said, list, read).map((c) => c.id)
    expect(ids('tell the timing of each one', ['a', 'b'])).toEqual(['a', 'b'])
    expect(ids('sabka time batao', [])).toEqual(['a', 'b', 'c'])
    expect(ids('Priya wala kab tak?', ['a', 'b'])).toEqual(['b'])
    expect(ids('invoice kab tak bhejna hai', [])).toEqual(['a'])
  })
})

describe('follow-up questions', () => {
  it('finds the promise by its place in the list that was read', () => {
    const at = (said: string): string | null => pointedAt(said, ['a', 'b', 'c'])
    expect(['Pehla wala', 'Dusra wala ho gaya', 'the second one', 'teesre wale ka mail', 'The last one is done'].map(at)).toEqual(['a', 'b', 'b', 'c', 'c'])
    expect(at('Sabse pehle kya karu?')).toBeNull()
    expect(pointedAt('Dusra wala', [])).toBeNull()
  })
  it('does not take "bhej diya" as a name', () => {
    expect(parseCommand(say('done', 'bhej diya', 0), 'Ho gaya, bhej diya.', [A, B], 'a')).toEqual({ intent: 'done', id: 'a' })
    expect(parseCommand(say('done', 'invoice', 0), 'Ho gaya, bhej diya.', [A, B], 'b')).toEqual({ intent: 'done', id: 'b' })
    expect(parseCommand(say('done', 'Sharma', 0), 'Sharma wala ho gaya', [A, B], 'a')).toEqual({ intent: 'which' })
    expect(parseCommand(say('ask'), 'Invoice kab tak bhejna hai?', [A, B], null)).toEqual({ intent: 'about', id: 'a' })
  })
  it('deletes only when asked, and does not mix it up with done', () => {
    expect(parseCommand(say('remove', 'invoice', 1), 'invoice wala hata do', [A, B], null)).toEqual({ intent: 'remove', id: 'a' })
    expect(parseCommand(say('list'), 'Kitne promises baaki hain?', [A, B], null)).toEqual({ intent: 'list' })
  })
})

describe('ending a talk', () => {
  it('does not take "okay, bye, done" as a finished promise', () => {
    expect(parseCommand(say('done'), 'Okay, bye, done.', [A], 'a')).toEqual({ intent: 'close' })
    expect(parseCommand(say('done', 'invoice', 1), 'Invoice done, bye', [A, B], null)).toEqual({ intent: 'done', id: 'a' })
    expect(parseCommand(say('done'), 'Ho gaya', [A], 'a')).toEqual({ intent: 'done', id: 'a' })
  })
  it('leaves out the words that only ask to add something', () => {
    expect(withoutCommand('Aur ek add aur ek add kar lo, yaad rakhna kal Bapuni ko resume bhi bhejna hai.')).toBe('yaad rakhna kal Bapuni ko resume bhi bhejna hai.')
    expect(withoutCommand('Kal address bhejna hai Priya ko')).toBe('Kal address bhejna hai Priya ko')
    expect(withoutCommand('Add karo')).toBe('Add karo')
  })
  it('hears "okay, done, thank you" as the end of the talk', () => {
    expect(['Okay, done. Okay, done. Thank you.', 'Thank you so much', 'Bas, shukriya', 'Theek hai, thank you Saathi'].map(closing)).toEqual(['sure', 'sure', 'sure', 'sure'])
    expect(['Okay, done.', 'Bas'].map(closing)).toEqual(['maybe', 'maybe'])
    expect(['Invoice done, thank you', 'Bhej diya, thank you', 'Dono done', 'Okay', 'Ho gaya'].map(closing)).toEqual([null, null, null, null, null])
  })
  it('knows "done" right after saving means nothing more to add', () => {
    expect(['Done.', 'Okay done', 'Bas itna hi', "That's all, thanks", 'Okay, ho gaya'].map(nothingMore)).toEqual([true, true, true, true, true])
    expect(['Invoice done', 'Ye wala ho gaya', 'Kal tak done karna hai', 'Ek aur add karo'].map(nothingMore)).toEqual([false, false, false, false])
  })
})

describe('asking for the list again', () => {
  it('reads the whole list, even when the model says "more"', () => {
    for (const said of ['Mere kya kya promises hain batao mujhe.', 'Matlab kya kya pending promises hain, mujhe batao thoda.', 'Mere kitne promises baaki hain batao', 'Tell me my promises'])
      expect([said, parseCommand(say('more'), said, [A, B], null).intent]).toEqual([said, 'list'])
    expect(parseCommand(say('more'), 'Aur promises batao', [A, B], null)).toEqual({ intent: 'more' })
  })
  it('knows which words really ask for more', () => {
    expect(['Aur kya hai?', 'Baaki do batao', 'What else?', 'The rest please'].map(saysMore)).toEqual([true, true, true, true])
    expect(['Kya hai thoda bataoge mujhe?', 'Are kya hai vo to batao pehle.', 'Kya baaki hai?'].map(saysMore)).toEqual([false, false, false])
  })
})

describe('several promises at once', () => {
  const P = make('p', 'Send photo', 'Bapuni')
  const S = make('s', 'Send resume', 'Bapuni')
  const all = [A, B, P, S]
  const ids = (said: string, near: string[] = [], list = all): string | null => severalMeant(said, list, near)?.map((c) => c.id).join('') ?? null
  it('finds the promises that are meant', () => {
    expect(ids('Okay, ye donon pending promises completed hai, so in donon ko done kar do.', ['a', 'p'])).toBe('ap')
    expect(ids('Dono ho gaye', [], [A, P])).toBe('ap')
    expect(ids('Sab completed hain mere promises.')).toBe('abps')
    expect(ids('Ye sab ho gaye', ['a', 'b', 'p'])).toBe('abp')
    expect(ids('Photo aur invoice ho gaye')).toBe('pa')
    expect(ids('Pehla aur teesra wala ho gaya', ['a', 'b', 'p'])).toBe('ap')
    expect(ids('Bapuni ke sab ho gaye')).toBe('aps')
    expect(ids('Invoice chhod ke sab ho gaya')).toBe('bps')
    expect(ids('Sab ho gaya, bas resume baaki hai')).toBe('abp')
    expect(ids('Bapuni ko chhod ke sab ho gaye')).toBe('b')
  })
  it('asks instead of guessing', () => {
    expect([ids('Dono ho gaye'), ids('Dono nahi hue', ['a', 'p']), ids('Invoice ho gaya aur photo kal bhejunga'), ids('Sab nahi hua')]).toEqual(['', '', '', ''])
  })
  it('leaves sentences about one promise alone', () => {
    expect([ids('Invoice ho gaya'), ids('Bapuni ko invoice bhej diya'), ids('Photo sab bhej diye'), ids('Sabse pehle wala ho gaya'), ids('Ho gaya')]).toEqual([null, null, null, null, null])
  })
  it('makes one command of it', () => {
    expect(parseCommand(say('list'), 'Okay, ye donon pending promises completed hai, so in donon ko done kar do.', [A, P], null)).toMatchObject({ intent: 'many', what: 'done', ids: ['a', 'p'] })
    expect(parseCommand(say('list'), 'Kaunse promises done kar diye?', [A, P], null)).toEqual({ intent: 'list' })
    expect(parseCommand(say('done'), 'Dono ho gaye', [A, P], 'a')).toEqual({ intent: 'many', what: 'done', ids: ['a', 'p'], minutes: 10 })
    expect(parseCommand(say('done'), 'Dono ho gaye, bye', [A, P], 'a')).toMatchObject({ intent: 'many' })
    expect(parseCommand(say('done'), 'Dono ho gaye', all, 'a')).toEqual({ intent: 'which' })
  })
  it('knows a yes from a no', () => {
    expect(['Haan', 'Haan, delete kar do', 'Yes, all of them'.replace(' of', ''), 'Ok kar do'].map(saysYes)).toEqual([true, true, true, true])
    expect(['Na', 'Nahi', 'Haan par sirf invoice delete karo', 'Ruko'].map(saysYes)).toEqual([false, false, false, false])
  })
  it('hears "aur mere kya kya promises hain" as the whole list', () => {
    for (const i of ['list', 'more']) expect(parseCommand(say(i), 'Aur mere kya kya promises hain abhi?', all, null)).toEqual({ intent: 'list' })
    expect(parseCommand(say('more'), 'Aur kya kya promises hain abhi?', all, null)).toEqual({ intent: 'more' })
  })
})

describe('answers of the model that drift', () => {
  it('are put right', () => {
    expect(['Resume bhejna', 'Budget sheet bhejni hai', 'Send invoice', 'Call Priya'].map(inEnglish)).toEqual(['send resume', 'send budget sheet', 'Send invoice', 'Call Priya'])
    expect(parseCommand(say('times'), 'Invoice kab tak bhejna hai?', [A, B], null)).toEqual({ intent: 'about', id: 'a' })
    expect(parseCommand(say('times'), 'Monday ko kya karna hai?', [A, B], null)).toEqual({ intent: 'ask' })
    expect(parseCommand(say('times'), 'Kal ke liye kya hai?', [A, B], null)).toEqual({ intent: 'ask' })
    expect(parseCommand(say('times'), 'Inki deadline kya hai?', [A, B], null)).toEqual({ intent: 'times' })
    expect(parseCommand(say('unclear'), 'Kitna time bacha hai?', [A, B], null)).toEqual({ intent: 'times' })
    expect(parseCommand(say('times'), 'Sabka time batao', [A, B], null)).toEqual({ intent: 'times' })
  })
})

describe('a time for a promise that was misheard', () => {
  const V = make('v', 'Deliver PDF to Abdi villagers', '')
  const all = [A, V]
  const TIMES = ['At time of PDF delivery of the villagers at ten a.m.', 'What an idiot you! I am telling you that ad, Up the Villages PDF, at ten a.m.', 'Okay, to that PDF to up the villagers at the time, at time, today ten a.m.']
  it('is never taken as done', () => {
    for (const intent of ['done', 'ask', 'about']) for (const said of TIMES) expect(parseCommand(say(intent), said, all, null)).toEqual({ intent: 'set_time', id: 'v' })
    expect(parseCommand(say('done'), 'At ten a.m.', all, null)).toEqual({ intent: 'which' })
  })
  it('still hears done, and questions', () => {
    expect(parseCommand(say('done'), 'PDF 10 baje bhej diya', all, null)).toEqual({ intent: 'done', id: 'v' })
    expect(['I sent the PDF at 10 am', 'What do I have at 10 am?', '10 baje kya karna hai?', 'PDF ho gaya'].map(givesTime)).toEqual([false, false, false, false])
  })
  it('finds the promise when a word was misheard', () => {
    expect(parseCommand(say('ask'), 'What about the Aved Villars one?', all, null)).toEqual({ intent: 'about', id: 'v' })
    expect(parseCommand(say('done'), 'Village ka kaam ho gaya', [A, B], null)).toEqual({ intent: 'which' })
  })
  it('reads a clock time without the model', () => {
    const now = new Date(2026, 11, 28, 8, 0)
    expect([clockTime('At ten a.m.', now), clockTime('today 7:30 pm', now), clockTime('6 am', now), clockTime('kal', now)]).toEqual(['2026-12-28T10:00', '2026-12-28T19:30', '2026-12-29T06:00', null])
  })
  it('does not save a task without a thing', () => {
    expect(['Send', 'Send to the villagers', 'Send it to Priya', 'Bhejna hai', 'Send promises', 'Add one more promise', 'Send promises to Virat'].map((action) => isBare({ action }))).toEqual([true, true, true, true, true, true, true])
    expect(['Send resume', 'Call Priya', 'Deliver PDF to Abdi villagers', 'Email Priya', 'Send promise letter', 'Finish project work'].map((action) => isBare({ action }))).toEqual([false, false, false, false, false, false])
  })
  it('answers simple sentences when the model fails', () => {
    expect(['Now tell me what all are the promises.', 'Okay bye', 'Hmm what'].map((s) => withoutModel(s).intent)).toEqual(['list', 'close', 'unclear'])
  })
})

describe('corrections by voice', () => {
  const R = make('r', 'Send invoice and ratio', 'resume')
  const J = make('j', 'Send promises', 'Virat Kohli')
  const all = [R, J]
  it('hears a correction, and not a person called resume', () => {
    const said = 'Change that ratio to resume, that not ratio, that is resume.'
    expect(parseCommand(say('change'), said, all, null)).toEqual({ intent: 'change', id: 'r' })
    expect(parseCommand(say('set_person', '', 0, 0, 'resume'), said, all, null)).toEqual({ intent: 'change', id: 'r' })
  })
  it('changes only what the user said', () => {
    const fix = (task: string, person: string, said: string): unknown => parseChange(JSON.stringify({ task, person }), said, R)
    expect(fix('Send invoice and resume', 'resume', 'Change ratio to resume')).toEqual({ action: 'Send invoice and resume', person: '' })
    expect(fix('Send invoice and resume', 'Priya', 'Ratio nahi, resume, Priya ko')).toEqual({ action: 'Send invoice and resume', person: 'Priya' })
    expect([fix('Send invoice and contract', '', 'Change ratio to resume'), fix('Send', '', 'Change it')]).toEqual([null, null])
    expect(parseChange(JSON.stringify({ task: 'Send report', person: '' }), 'Invoice nahi, report', A)).toEqual({ action: 'Send report', person: 'Bapuni' })
    expect(parseChange(JSON.stringify({ task: 'Send invoice', person: 'Bapuni' }), 'Theek hai', A)).toBe(null)
  })
  it('swaps a word without the model', () => {
    const swap = (said: string): string | null => swapWord(said, 'Send invoice and ratio')
    expect(['Change that ratio to resume, that not ratio, that is resume.', 'Usme ratio ki jagah resume likho.', 'Ratio nahi, resume hai.', "It's not ratio, it's resume"].map(swap)).toEqual(Array(4).fill('Send invoice and resume'))
    expect(['Change the time to 5', 'Ratio nahi hai', 'Change Priya to Rahul', 'Theek hai'].map(swap)).toEqual([null, null, null, null])
  })
  it('answers "kisko bhejna hai" from the promise', () => {
    for (const i of ['ask', 'set_person', 'unclear']) expect(parseCommand(say(i), 'To whom I can send invoice and resume, kisko bhejna hai resume aur invoice?', all, null)).toEqual({ intent: 'about', id: 'r' })
    expect(parseCommand(say('ask'), 'To whom to send, kisko bhejna hai?', all, 'r')).toEqual({ intent: 'about', id: 'r' })
    expect(parseCommand(say('ask'), 'Kisko bhejna hai?', all, null)).toEqual({ intent: 'list' })
  })
  it('knows a name from anything else', () => {
    expect(['Priya', 'Rahul ko', "It's for Virat Kohli.", 'Priya ke liye hai'].map(nameOnly)).toEqual(['Priya', 'Rahul', 'Virat Kohli', 'Priya'])
    expect(['Resume', 'Pata nahi', 'Okay', 'Kisko?', 'Sab done kar do', 'Mere kya kya promises hain'].map(nameOnly)).toEqual([null, null, null, null, null, null])
  })
  it('does not take the word promises for a name of one', () => {
    expect(parseCommand(say('done'), 'Okay, saare promises clear ho gaye hain, sabko done kar do.', all, 'r')).toMatchObject({ intent: 'many', what: 'done', ids: ['r', 'j'] })
    expect(parseCommand(say('done'), 'Are maine bola na sabko done kar do.', all, null)).toMatchObject({ intent: 'many', ids: ['r', 'j'] })
  })
  it('splits a sentence only into words that were said', () => {
    const said = 'Kal Priya ko invoice aur Rahul ko resume bhejna hai'
    const two = ['Kal Priya ko invoice bhejna hai', 'Kal Rahul ko resume bhejna hai']
    expect(parseParts(JSON.stringify({ tasks: two }), said)).toEqual(two)
    expect(parseParts(JSON.stringify({ tasks: ['Kal Priya ko invoice bhejna hai', 'Kal Amit ko photo bhejna hai'] }), said)).toEqual([said])
    expect(parseParts(JSON.stringify({ tasks: [said] }), said)).toEqual([said])
  })
})

it('does not take "the last one" or "mun pathai deichi" for a name', () => {
  for (const [said, named] of [['The last one is done.', 'The last one'], ['Hoigala, mun pathai deichi.', 'mun pathai deichi']] as const) expect(parseCommand(say('done', named), said, [A], 'a')).toEqual({ intent: 'done', id: 'a' })
})

describe('a new time by voice', () => {
  const now = new Date(2026, 11, 28, 16, 0)
  const old = '2026-12-29T18:00'
  it('reads the hour the user said, and keeps the day', () => {
    // The model answered 9 pm today for this one.
    expect(movedTo('Isko chhah baje mein das baje ka kar do raat ka.', '2026-12-28T21:00', old, now)).toBe('2026-12-29T22:00')
    expect(movedTo('Isko 8 baje kar do', null, old, now)).toBe('2026-12-29T20:00')
    expect(movedTo('Kal subah saadhe nau baje', '2026-12-29T09:00', old, now)).toBe('2026-12-29T09:30')
    expect(movedTo('Make it today at 7 pm', '2026-12-28T19:00', old, now)).toBe('2026-12-28T19:00')
    expect(movedTo('At ten a.m.', null, null, now)).toBe('2026-12-29T10:00')
    expect(movedTo('Friday tak', '2027-01-01T18:00', old, now)).toBe('2027-01-01T18:00')
    expect(movedTo('Do ghante baad', '2026-12-28T18:00', old, now)).toBe('2026-12-28T18:00')
  })
  it('knows spoken clock times', () => {
    const c = (s: string): string[] => clocks(s).map((x) => `${x.hour}:${x.minute}${x.sure ? '' : '?'}`)
    expect([c('raat das baje'), c('subah saat baje'), c('shaam paanch baje'), c('paune gyarah baje subah'), c('7:30 pm'), c('teen baje'), c('dopahar barah baje'), c('isko done kar do')]).toEqual([['22:0'], ['7:0'], ['17:0'], ['10:45'], ['19:30'], ['3:0?'], ['12:0'], []])
    expect(c('das baje, chhah baje nahi')).toEqual(['10:0?'])
  })
})

it('works out "this evening" itself', () => {
  const now = new Date(2026, 11, 28, 15, 0)
  const hours = (s: string): number | null => { const m = minutesUntil(s, now); return m === null ? null : m / 60 }
  expect(['Aaj shaam ko yaad dilana', 'Raat ko yaad dila dena', 'Subah ko yaad dilana', 'Isko kal subah yaad dilana', 'Aaj raat 10 baje yaad dilana', 'Kal 8 baje subah yaad dilana', 'Remind me tomorrow evening'].map(hours)).toEqual([3, 6, 18, 18, 7, 17, 27])
  expect(['10 minute baad yaad dilana', 'Ek ghante baad', 'Remind later', 'Remind this tomorrow'].map(hours)).toEqual([null, null, null, null])
  expect(parseCommand(say('snooze', '', 0, 10), 'Aaj shaam ko yaad dilana', [A], 'a')).toMatchObject({ intent: 'snooze', id: 'a' })
})

it('says a clock time when the reminder is hours away', () => {
  const now = new Date(2026, 11, 28, 14, 53)
  expect([whenText(10, now), whenText(120, now), whenText(187, now), whenText(1087, now)]).toEqual(['in 10 minutes', 'in 2 hours', 'at 6:00 pm today', 'at 9:00 am tomorrow'])
})

it('takes "send kar do" as a request for the email, never as done', () => {
  for (const said of ['Priya ko invoice send kar do', 'Tak Priya ko invoice send kar do.', 'Priya ko invoice bhej do', 'Invoice bhejo', 'Send the invoice to Priya', 'Please send the invoice']) expect([said, parseCommand(say('done', '', 1), said, [A], 'a').intent]).toEqual([said, 'write_email'])
  for (const said of ['Priya ko invoice send kar diya', 'Invoice bhej diya', 'Invoice send ho gaya', 'I sent the invoice', 'Invoice wala done kar do', 'Invoice sent']) expect([said, parseCommand(say('done', '', 1), said, [A], 'a').intent]).toEqual([said, 'done'])
})

it('says where a promise was made', () => {
  const now = new Date(2026, 11, 29, 10, 0)
  const c = { ...A, action: 'Send photos', person: 'Meera', dueAt: '2026-12-30T18:00', source: 'whatsapp' as const }
  expect(pendingLine([c], now)).toContain('You promised on WhatsApp to send photos to Meera by 6:00 pm tomorrow.')
  expect(pendingLine([{ ...c, source: 'typed' as const }], now)).toContain('You have to send photos to Meera')
})
