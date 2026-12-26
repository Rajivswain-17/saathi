import { mkdtempSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { dueStage, snoozeTime } from '../src/core/reminders'
import type { Schedule } from '../src/core/reminders'
import { englishLine, languageOf, speechParts } from '../src/core/speech'
import { spokenDue } from '../src/core/format'
import { Store } from '../src/core/store'
import type { Commitment } from '../src/core/types'

const at = (h: number, m = 0, d = 26): Date => new Date(2026, 11, d, h, m)
const NEW: Schedule = { reminded: '', snoozedUntil: null }
const c: Commitment = {
  id: '1', direction: 'mine', action: 'Send report', person: 'Priya', dueAt: '2026-12-26T18:00', quote: 'q', context: '',
  source: 'typed', app: '', place: '', proof: null, draft: null, status: 'pending', createdAt: at(10, 0, 25).toISOString()
}

describe('when to remind', () => {
  it('goes from a quiet heads-up to soon to late, once each', () => {
    expect(dueStage(c, NEW, at(15, 59))).toBeNull()
    expect(dueStage(c, NEW, at(16))).toBe('early')
    expect(dueStage(c, { ...NEW, reminded: 'early' }, at(17))).toBeNull()
    expect(dueStage(c, { ...NEW, reminded: 'early' }, at(17, 30))).toBe('soon')
    expect(dueStage(c, { ...NEW, reminded: 'soon' }, at(17, 45))).toBeNull()
    expect(dueStage(c, { ...NEW, reminded: 'soon' }, at(18))).toBe('now')
    expect(dueStage(c, { ...NEW, reminded: 'late' }, at(23))).toBeNull()
  })
  it('shows one reminder, not three, when Saathi was closed', () => {
    expect(dueStage(c, NEW, at(9, 0, 28))).toBe('late')
  })
  it('does not nag right after a promise with a close deadline', () => {
    const quick = { ...c, createdAt: at(17, 40).toISOString() }
    expect(dueStage(quick, NEW, at(17, 41))).toBeNull()
    expect(dueStage(quick, NEW, at(17, 50))).toBe('soon')
  })
  it('stays quiet for finished, undated and other people’s promises', () => {
    expect(dueStage({ ...c, status: 'done' }, NEW, at(18))).toBeNull()
    expect(dueStage({ ...c, dueAt: null }, NEW, at(18))).toBeNull()
    expect(dueStage({ ...c, direction: 'waiting' }, NEW, at(17, 50))).toBeNull()
    expect(dueStage({ ...c, direction: 'waiting' }, NEW, at(18))).toBe('late')
  })
  it('follows a snooze, even past the deadline', () => {
    const s: Schedule = { reminded: 'late', snoozedUntil: '2026-12-26T19:00' }
    expect(dueStage(c, s, at(18, 59))).toBeNull()
    expect(dueStage(c, s, at(19))).toBe('snoozed')
    expect(new Date(snoozeTime('10m', at(17, 30)))).toEqual(at(17, 40))
    expect(snoozeTime('tomorrow', at(23, 0, 31))).toBe('2027-01-01T09:00')
  })
})

describe('stored reminders', () => {
  it('upgrades a database from the first version without losing promises', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'saathi-')), 'old.sqlite')
    const old = new DatabaseSync(path)
    old.exec(`CREATE TABLE commitments (id TEXT PRIMARY KEY, dedupe TEXT NOT NULL, direction TEXT NOT NULL, action TEXT NOT NULL,
      person TEXT NOT NULL, due_at TEXT, quote TEXT NOT NULL, source TEXT NOT NULL, app TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL);
      INSERT INTO commitments VALUES ('a', 'k', 'mine', 'Send invoice', 'Bapuni', '2026-12-28T18:00', 'q', 'slack', 'Slack', 'pending', '2026-12-25T13:45:00Z')`)
    old.close()
    for (let i = 0; i < 2; i++) {
      const s = new Store(path)
      expect(s.list()).toMatchObject([{ id: 'a', action: 'Send invoice' }])
      expect(s.schedule('a')).toEqual(NEW)
      s.close()
    }
  })
  it('keeps proof only until the promise is opened again', () => {
    const s = new Store(':memory:')
    s.add(c)
    const id = s.list()[0]!.id
    const proof = { to: 'a@b.co', subject: 'Hi', file: '', at: '2026-12-26T10:00:00Z' }
    s.finish(id, proof)
    expect(s.list()[0]).toMatchObject({ status: 'done', proof })
    s.setStatus(id, 'pending')
    expect(s.list()[0]).toMatchObject({ status: 'pending', proof: null })
  })
  it('restarts reminders when the deadline changes, and refuses a copy', () => {
    const s = new Store(':memory:')
    s.add(c)
    s.add({ ...c, action: 'Send invoice' })
    const [a, b] = s.list()
    s.setSchedule(a!.id, { reminded: 'late', snoozedUntil: null })
    expect(s.update(a!.id, { action: a!.action, person: 'Priya', dueAt: '2026-12-27T18:00' })).toBe(true)
    expect(s.schedule(a!.id)).toEqual(NEW)
    expect(s.update(b!.id, { action: a!.action, person: 'Priya', dueAt: '2026-12-27T18:00' })).toBe(false)
  })
})

describe('spoken reminders', () => {
  it('answers in the language of the promise', () => {
    for (const [text, language] of [
      ['Haan, Monday shaam tak bhej dunga', 'hi-IN'], ["I'll send the report by 11", 'en-IN'], ['मैं सोमवार को भेज दूंगा', 'hi-IN'],
      ['मी उद्या नोट्स पाठवतो', 'mr-IN'], ['ମୁଁ କାଲି ପଠାଇଦେବି', 'od-IN'], ['நாளை அனுப்புகிறேன்', 'ta-IN'], ['আমি পাঠিয়ে দেব', 'bn-IN']
    ] as const) expect(languageOf(text)).toBe(language)
  })
  it('says only the saved facts', () => {
    const slack = { ...c, source: 'slack' as const }
    expect(englishLine(slack, at(17))).toMatch(/^You promised Priya on Slack yesterday to send report\. Please finish it by 6:00.pm today\.$/i)
    expect(englishLine({ ...c, action: 'Call Priya', dueAt: null }, at(17))).toBe('You promised yesterday to call Priya.')
    expect(englishLine({ ...c, person: '' }, at(19))).toMatch(/It is late, the deadline was today at 6:00.pm\. You have not told me who it is for\.$/i)
    expect(englishLine({ ...slack, direction: 'waiting' }, at(17))).toMatch(/^Priya promised you on Slack yesterday to send report\./)
  })
  it('says the deadline in words', () => {
    expect(spokenDue('2026-12-26T18:00', at(17))).toMatch(/^by 6:00.pm today$/i)
    expect(spokenDue('2026-12-29T18:00', at(17))).toMatch(/on Tue/)
  })
})

describe('speaking in parts', () => {
  it('starts with a short part, and loses nothing', () => {
    const text = 'You have 3 pending promises. You have to send the budget sheet to Bapuni by 6:00 pm on Sat, 2 Jan. You have to call Dr. Rao today. You have to send resume to Bapuni.'
    const parts = speechParts(text)
    expect(parts[0]!.text).toBe('You have 3 pending promises.')
    expect(parts.map((p) => p.text).join(' ')).toBe(text)
    expect(parts.some((p) => p.text.endsWith('Dr.'))).toBe(false)
    expect([parts[0]!.from, parts.at(-1)!.to]).toEqual([0, 1])
    parts.slice(1).forEach((p, i) => expect(p.from).toBe(parts[i]!.to))
  })
  it('does not cut a short answer', () => {
    expect(speechParts('Okay. I will remind you in 10 minutes.')).toHaveLength(1)
  })
})
