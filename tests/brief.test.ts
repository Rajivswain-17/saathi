import { describe, expect, it } from 'vitest'
import { asksBrief, brief, briefDue, nextBrief, passedToday } from '../src/core/brief'
import type { Commitment } from '../src/core/types'

const make = (action: string, person: string, dueAt: string | null, more: Partial<Commitment> = {}): Commitment => ({
  id: action, direction: 'mine', action, person, dueAt, quote: '', context: '', source: 'typed', app: '', place: '', proof: null, draft: null, status: 'pending', createdAt: '2026-12-20T09:00:00Z', ...more
})
/** Monday 28 December 2026. */
const at = (h: number, m = 0, day = 28): Date => new Date(2026, 11, day, h, m)
const nine = { on: true, time: '09:00', weekdays: false }

describe('when the brief comes', () => {
  it('comes once a day, at the chosen time', () => {
    expect([briefDue(nine, null, at(8, 59)), briefDue(nine, null, at(9)), briefDue(nine, '2026-12-28', at(9, 1)), briefDue(nine, '2026-12-28', at(9, 0, 29))]).toEqual([false, true, false, true])
    expect(briefDue({ ...nine, on: false }, null, at(9))).toBe(false)
    expect(briefDue({ ...nine, time: '21:00' }, null, at(21, 5))).toBe(true)
  })
  it('still comes when the laptop is opened a little later, but not in the evening', () => {
    expect([briefDue(nine, null, at(9, 40)), briefDue(nine, null, at(12, 59)), briefDue(nine, null, at(19))]).toEqual([true, true, false])
  })
  it('rests at the weekend when asked', () => {
    expect([briefDue({ ...nine, weekdays: true }, null, at(9, 0, 27)), briefDue({ ...nine, weekdays: true }, null, at(9))]).toEqual([false, true])
    expect(nextBrief({ ...nine, weekdays: true }, '2026-12-25', at(10, 0, 25))).toEqual(new Date(2026, 11, 28, 9))
  })
  it('starts tomorrow when the time has passed today', () => {
    expect([passedToday(nine, at(10)), passedToday(nine, at(8))]).toEqual([true, false])
    expect(nextBrief(nine, '2026-12-28', at(10))).toEqual(at(9, 0, 29))
    expect(nextBrief(nine, null, at(8))).toEqual(at(9))
  })
})

describe('what the brief says', () => {
  const list = [make('Send resume', 'Bapuni', '2026-12-28T18:00'), make('Send invoice', 'Priya', '2026-12-28T11:00'), make('Call Rahul', 'Rahul', '2026-12-29T10:00'), make('Send file', '', '2026-12-28T12:00', { direction: 'waiting' }), make('Pay bill', '', null), make('Old', '', '2026-12-28T10:00', { status: 'done' })]
  it('names only the user\'s own promises of today, in order', () => {
    const b = brief(list, 'Rajiv', at(9))
    expect(b.items.map((c) => c.action)).toEqual(['Send invoice', 'Send resume'])
    expect(b.text).toBe('Good morning Rajiv! You have 2 promises for today. You have to send invoice to Priya by 11:00 am today. You have to send resume to Bapuni by 6:00 pm today.')
  })
  it('says what is late, and does not read out a long list', () => {
    const late = make('Send photos', 'Amit', '2026-12-27T18:00')
    expect(brief([...list, late], '', at(9)).text).toMatch(/^Good morning! You have 2 promises for today, and one late promise\./)
    expect(brief([late], '', at(9)).text).toContain('You have nothing new for today, but one promise is late.')
    const many = brief([1, 2, 3, 4, 5].map((n) => make(`Task ${n}`, '', `2026-12-28T1${n}:00`)), '', at(9))
    expect([many.items.length, /And 2 more\.$/.test(many.text)]).toEqual([3, true])
  })
  it('is short on a free day, and tells what comes next', () => {
    expect(brief([], 'Rajiv', at(9)).text).toBe('Good morning Rajiv! You have no promises for today.')
    expect(brief([list[2]!], '', at(9)).text).toBe('Good morning! You have no promises for today. The next one is to call Rahul by 10:00 am tomorrow.')
  })
  it('looks at tomorrow in the evening', () => {
    expect(brief(list, '', at(21)).text).toContain('Good evening! You have one promise until tomorrow night, and 2 late promises.')
  })
})

it('hears a wish for the brief, but not a promise about a brief', () => {
  expect(['Aaj ka brief sunao', 'Give me my morning brief', 'Good morning Saathi', 'Good morning.'].map(asksBrief)).toEqual([true, true, true, true])
  expect(['Kal Priya ko project brief bhejna hai', 'Good morning, kya pending hai?', 'Write a brief for the client'].map(asksBrief)).toEqual([false, false, false])
})
