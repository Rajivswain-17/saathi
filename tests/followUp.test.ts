import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mailRequest, writeMail } from '../src/core/compose'
import * as files from '../src/core/files'
import { Gmail, type Email } from '../src/core/gmail'
import { Store } from '../src/core/store'
import type { CardState, Commitment, Found, MailView } from '../src/core/types'
import { parseCommand, reminderCommand, reminderQuestion } from '../src/core/voice'
import { MailService } from '../src/main/mail'
import { Row } from '../src/renderer/src/Home'
import { Mail, SentProof, Drafted } from '../src/renderer/src/Mail'

vi.mock('electron', () => ({ dialog: {}, shell: {} }))
vi.mock('../src/main/secrets', () => ({ loadSecret: () => '' }))
vi.mock('../src/core/compose', async (original) => ({
  ...await original<typeof import('../src/core/compose')>(),
  mailRequest: vi.fn(),
  writeMail: vi.fn()
}))

const waiting: Found = {
  direction: 'waiting', action: 'Send file', person: 'Bapuni', dueAt: '2026-12-21T11:00',
  quote: 'I will send it', context: 'Unrelated chat text', source: 'slack', app: 'Slack', place: ''
}
const to = 'bapuni@example.com'
const still = () => true
const row = (c: Commitment) => renderToStaticMarkup(createElement(Row, { c }))
const fakeReply = (intent: string) => JSON.stringify({ intent, number: 1, named: 'Bapuni', person: '', minutes: 0 })
const fakeGmail = () => ({
  saveDraft: vi.fn(async (_email: Email, _old: string | null) => ({ id: 'draft', message: 'version' })),
  findDraft: vi.fn(async () => ({ id: 'draft', message: 'version' })),
  sendDraft: vi.fn(async (_draft: string, _email: Email) => 'message'),
  verify: vi.fn(async () => [{ label: 'Found in Sent', ok: true }, { label: 'Address matches', ok: true }, { label: 'No files', ok: true }])
})

let db: Store
let service: MailService
let gmail: ReturnType<typeof fakeGmail>
let page: CardState
const item = () => db.list()[0]!
function card(): MailView {
  if (page.phase !== 'email') throw new Error('Expected the email card')
  return page.mail
}
async function write(c = item(), said = '') {
  await service.write('', c, said, still)
  return card()
}

beforeEach(() => {
  db = new Store(':memory:')
  db.add(waiting)
  db.setSetting('contact.bapuni', to)
  gmail = fakeGmail()
  page = { phase: 'voice', text: '' }
  service = new MailService(db, (state) => { page = state }, () => 'Alia', () => {})
  Object.assign(service, { gmail, info: { state: 'on', address: 'alia@example.com', message: '' } })
})

afterEach(() => {
  db.close()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('Waiting for → Write reminder', () => {
  it('offers the button only when overdue and opens the saved person and task without sending', async () => {
    const c = item()
    expect(row({ ...c, dueAt: '2000-01-01T12:00' })).toContain('Write reminder')
    for (const other of [{ ...c, dueAt: null }, { ...c, dueAt: '2999-01-01T11:00' }, { ...c, status: 'done' as const }]) {
      expect(row(other)).not.toContain('Write reminder')
    }
    const view = await write()
    expect(view).toMatchObject({ person: 'Bapuni', to, followUp: true, file: null })
    expect(view.subject).toContain('Send file')
    expect(view.body).toContain('Hi Bapuni,')
    expect(view.body).toMatch(/send the file by 21 December 2026 at 11:00 am/)
    expect(view.body).not.toMatch(/forgot|late|overdue|Unrelated chat|I will send it/i)
    expect(writeMail).not.toHaveBeenCalled()
    expect(gmail.saveDraft).not.toHaveBeenCalled()
    expect(gmail.sendDraft).not.toHaveBeenCalled()
  })

  it('sends exactly the edited card once, records the date after verification and keeps the promise open', async () => {
    const view = await write()
    const edited = { to, subject: 'Checking in', body: 'Hi Bapuni, any news on the file?' }
    service.edit(edited)
    const email = { ...edited, attachment: null }
    expect(gmail.sendDraft).not.toHaveBeenCalled()
    const start = Date.now()
    await service.send({ ...edited, rev: view.rev })
    expect(gmail.sendDraft).toHaveBeenCalledExactlyOnceWith('draft', email, { requireSendId: true })
    expect(gmail.verify).toHaveBeenCalledWith('message', email)
    expect(item()).toMatchObject({ status: 'pending', proof: null, draft: null })
    const at = new Date(item().reminderSentAt!)
    expect(at.getTime()).toBeGreaterThanOrEqual(start)
    expect(at.getTime()).toBeLessThanOrEqual(Date.now())
    expect(row(item())).toContain('Reminder sent')
    expect(row(item())).toContain(at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }))
    if (page.phase !== 'sent') throw new Error('Expected proof')
    expect(renderToStaticMarkup(createElement(SentProof, { state: page }))).toContain('stays open')
    expect(await service.send({ ...edited, rev: view.rev })).toBeNull()
    expect(gmail.sendDraft).toHaveBeenCalledTimes(1)
  })

  it.each(['send failed', 'verification failed', 'wrong address', 'no evidence'])('does not show a receipt on %s', async (scenario) => {
    if (scenario === 'send failed') gmail.sendDraft.mockRejectedValueOnce(new Error('refused'))
    if (scenario === 'verification failed') gmail.verify.mockRejectedValueOnce(new Error('offline'))
    if (scenario === 'wrong address') gmail.verify.mockResolvedValueOnce([{ label: 'Address matches', ok: false }])
    if (scenario === 'no evidence') gmail.verify.mockResolvedValueOnce([])
    const result = await service.send(await write())
    expect(result?.ok).not.toBe(true)
    expect(item()).toMatchObject({ reminderSentAt: null, status: 'pending', proof: null })
    expect(row(item())).not.toContain('Reminder sent')
    if (page.phase === 'sent') expect(renderToStaticMarkup(createElement(SentProof, { state: page }))).not.toContain('Reminder sent')
  })

  it('does not credit a similar email in Sent if Gmail lost the reply to this send', async () => {
    const send = vi.fn().mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce({ status: 404 }) // The draft is gone.
      .mockResolvedValueOnce({ status: 200, json: { messages: [{ id: 'older-reminder' }] } })
    const client: Gmail = Object.create(Gmail.prototype, { call: { value: send } })
    gmail.sendDraft.mockImplementation(client.sendDraft.bind(client))
    const view = await write()
    expect(await service.send(view)).toBeNull()
    expect(page).toMatchObject({ phase: 'error', message: expect.stringContaining('Sent folder') })
    expect(item()).toMatchObject({ reminderSentAt: null, draft: null, status: 'pending' })
    expect(row(item())).not.toMatch(/Reminder sent|In Gmail drafts/)
    expect(gmail.verify).not.toHaveBeenCalled()
    expect(service.reopen()).toBe(false)
    expect(await service.send(view)).toBeNull()
    expect(gmail.sendDraft).toHaveBeenCalledOnce()
  })

  it('rejects a stale click after an edit even when the card revision did not change', async () => {
    const old = await write()
    service.edit({ ...old, body: 'Hi Bapuni, any news?' })
    expect(await service.send(old)).toBeNull()
    expect(card().body).toBe('Hi Bapuni, any news?')
    expect(gmail.saveDraft).not.toHaveBeenCalled()
    expect(gmail.sendDraft).not.toHaveBeenCalled()
  })

  it('asks for a missing address and disables Send until one is supplied', async () => {
    db.setSetting('contact.bapuni', null)
    const view = await write()
    const html = renderToStaticMarkup(createElement(Mail, { mail: view }))
    expect(html).toContain('Bapuni’s email address')
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Send<\/button>/)
    expect(await service.send(view)).toBeNull()
    expect(gmail.sendDraft).not.toHaveBeenCalled()
    service.setAddress(to)
    expect(renderToStaticMarkup(createElement(Mail, { mail: card() }))).not.toMatch(/<button[^>]*disabled[^>]*>Send<\/button>/)
  })

  it('never searches or attaches, even when a matching file exists and voice asks to attach it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'saathi-follow-'))
    try {
      const file = join(dir, 'invoice.pdf')
      writeFileSync(file, 'example')
      db.setSetting('files.folders', JSON.stringify([dir]))
      db.setSetting('files.resume', file)
      const search = vi.spyOn(files, 'findFiles')
      db.update(item().id, { ...waiting, action: 'Send invoice' })
      await write(item(), 'Remind Bapuni about the invoice')
      expect(mailRequest).not.toHaveBeenCalled()
      expect(await service.attach('', 'invoice', false, still)).toBe(false)
      expect(await service.attach('', '', true, still)).toBe(false)
      service.choose(0)
      expect(card()).toMatchObject({ file: null, choices: [] })
      expect(search).not.toHaveBeenCalled()
      await service.send(card())
      expect(gmail.sendDraft).toHaveBeenCalledExactlyOnceWith('draft', expect.objectContaining({ attachment: null }), { requireSendId: true })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('uses no invented date when the saved promise has no deadline', async () => {
    db.update(item().id, { ...waiting, dueAt: null })
    const view = await write(item(), 'Remind Bapuni about the file tomorrow at 2 pm')
    expect(view.body).toContain('send the file')
    expect(view.body + view.subject).not.toMatch(/\d|tomorrow|today|yesterday|due|deadline|monday/i)
  })

  it('saves, reopens and sends the same reminder draft without closing the promise', async () => {
    const view = await write()
    expect(await service.saveDraft({ ...view, body: 'Hi Bapuni, how is the file coming along?' })).toBe(true)
    expect(gmail.sendDraft).not.toHaveBeenCalled()
    expect(item().reminderSentAt).toBeNull()
    expect(row(item())).toContain('Open draft')
    if (page.phase !== 'drafted') throw new Error('Expected draft receipt')
    expect(renderToStaticMarkup(createElement(Drafted, { state: page }))).toContain('Waiting for')
    expect(await service.open(item(), still)).toBeNull()
    expect(card()).toMatchObject({ body: 'Hi Bapuni, how is the file coming along?', file: null, followUp: true })
    await service.send(card())
    expect(gmail.saveDraft).toHaveBeenLastCalledWith(expect.objectContaining({ attachment: null }), 'draft')
    expect(item()).toMatchObject({ status: 'pending', draft: null, reminderSentAt: expect.any(String) })
  })

  it('rejects a stale Send click from a different card without overwriting the new one', async () => {
    const old = await write()
    db.add({ ...waiting, action: 'Send budget sheet', person: 'Priya' })
    const next = await write(db.list().find((c) => c.person === 'Priya')!)
    expect(await service.send(old)).toBeNull()
    expect(card()).toMatchObject({ subject: next.subject, to: next.to, body: next.body })
    expect(gmail.sendDraft).not.toHaveBeenCalled()
  })
})

describe('who needs reminding?', () => {
  it.each(['Bapuni ko yaad dilao ki file bhejni hai', 'Remind Bapuni about the file'])('routes “%s” to the waiting promise only', async (said) => {
    const c = item()
    db.add({ ...waiting, direction: 'mine' })
    const mine = db.list().find((v) => v.direction === 'mine')!
    expect(parseCommand(fakeReply('remember'), said, [mine, c], mine.id)).toEqual({ intent: 'write_reminder', id: c.id })
    expect((await write(c, said)).person).toBe('Bapuni')
    expect(gmail.sendDraft).not.toHaveBeenCalled()
  })

  it('keeps a personal reminder personal despite a misleading model response', () => {
    const said = 'Mujhe yaad dilao ki Bapuni ko file bhejni hai'
    expect(parseCommand(fakeReply('write_email'), said, db.list(), item().id)).toEqual({ intent: 'remember' })
    expect(reminderCommand('Remind me to send Bapuni the file', db.list())).toEqual({ intent: 'remember' })
    expect(reminderCommand('Remind me later', db.list())).toBeNull()
  })

  it('still writes the normal invoice email for my promise and completes it after verification', async () => {
    const c = item()
    db.add({ ...waiting, direction: 'mine', action: 'Send invoice' })
    const mine = db.list().find((v) => v.direction === 'mine')!
    const said = 'Bapuni ko invoice ka mail bana do'
    expect(parseCommand(fakeReply('write_email'), said, [c, mine], c.id)).toEqual({ intent: 'write_email', id: mine.id })
    vi.mocked(mailRequest).mockResolvedValue({ address: '', tone: 'normal', language: 'English', file: '', resume: false, person: 'Bapuni', note: '' })
    vi.mocked(writeMail).mockResolvedValue({ subject: 'Invoice', body: 'Here is the invoice.' })
    const view = await write(mine, said)
    expect(view.followUp).toBe(false)
    expect(writeMail).toHaveBeenCalledOnce()
    await service.send(view)
    expect(gmail.sendDraft).not.toHaveBeenCalled() // usual missing-file warning
    await service.send(card())
    expect(db.list().find((v) => v.id === mine.id)).toMatchObject({ status: 'done', proof: { to }, reminderSentAt: null })
  })

  it('asks which of two promises from Bapuni, then accepts a task or an ordinal', () => {
    const c = item()
    const other = { ...c, id: 'second', action: 'Send invoice' }
    const options = [c, other]
    const list = [...options, { ...other, id: 'mine', direction: 'mine' as const }]
    const ids = [c.id, other.id]
    const said = 'Remind Bapuni about the file'
    expect(parseCommand(fakeReply('write_email'), said, list, c.id)).toEqual({ intent: 'which_reminder', ids })
    expect(reminderQuestion(options)).toMatch(/Which promise from Bapuni.*Send file.*Send invoice/)
    expect(reminderQuestion([c, { ...other, action: c.action, dueAt: null }])).toContain('2. Send file, No deadline')
    for (const answer of ['invoice', 'dusra wala', 'second one', 'second', '2']) {
      expect(reminderCommand(answer, list, ids)).toEqual({ intent: 'write_reminder', id: other.id })
    }
    expect(reminderCommand('Mujhe yaad dilao ki Bapuni ko file bhejni hai', list, ids)).toEqual({ intent: 'remember' })
  })

  it('checks a specific task before using the only waiting promise for a person', () => {
    const c = { ...item(), action: 'Send the invoice' }
    expect(reminderCommand('Remind Bapuni about the budget sheet', [c])).toEqual({ intent: 'which_reminder', ids: [] })
    expect(reminderCommand('Bapuni ko yaad dilao ki invoice bhejni hai', [c])).toEqual({ intent: 'write_reminder', id: c.id })
  })

  it('leaves times and "later" to the ordinary reminders', () => {
    for (const said of ['Aaj shaam ko yaad dilana', 'Raat ko yaad dila dena', 'Subah ko yaad dilana', 'Monday ko yaad dilana', 'Is ko yaad dila do 10 minute baad', 'Isko kal yaad dilana', 'Remind later', 'Remind this tomorrow', 'Remind again in 10 minutes', 'Remind it tomorrow morning', 'Kal subah ko yaad dilana ki bill bharna hai', 'Mujhe kal yaad dilana ki Bapuni ko file bhejni hai']) expect([said, reminderCommand(said, [item()])]).toEqual([said, null])
    expect(parseCommand(fakeReply('snooze_tomorrow'), 'Remind this tomorrow', [item()], item().id)).toEqual({ intent: 'snooze_tomorrow', id: item().id })
  })

  it('knows a first name, "bhai", and other ways to ask', () => {
    const c = item()
    const rahul = { ...c, id: 'r', person: 'Rahul Das', action: 'Send budget sheet' }
    for (const said of ['Bapuni bhai ko yaad dilao', 'Remind Bapuni that I need the file', 'Bapuni ko phir se yaad dilao', 'Send a reminder to Bapuni', 'Bapuni ko ek reminder bhejo', 'Saathi, please remind Bapuni']) expect([said, reminderCommand(said, [c, rahul])]).toEqual([said, { intent: 'write_reminder', id: c.id }])
    for (const said of ['Rahul ko yaad dilao ki budget sheet bhejni hai', 'Remind Rahul about the budget sheet', 'Rahul Das ko yaad dila do', 'Rahul bhai ko budget sheet ke liye yaad dilao']) expect([said, reminderCommand(said, [c, rahul])]).toEqual([said, { intent: 'write_reminder', id: 'r' }])
    const other = { ...rahul, id: 'v', person: 'Rahul Verma' }
    expect(reminderCommand('Rahul ko yaad dilao', [rahul, other])).toEqual({ intent: 'which_reminder', ids: ['r', 'v'] })
    expect(reminderQuestion([rahul, other])).toBe('Whom should I remind? 1. Send budget sheet, Rahul Das. 2. Send budget sheet, Rahul Verma?')
  })

  it('never substitutes another person, a closed promise or my own task', () => {
    const c = item()
    expect(reminderCommand('Remind Priya about the file', [c])).toEqual({ intent: 'which_reminder', ids: [] })
    expect(reminderCommand('Remind Bapuni about the file', [{ ...c, status: 'done' }, { ...c, direction: 'mine' }])).toEqual({ intent: 'which_reminder', ids: [] })
  })
})

it('migrates a version 4 database once, keeping every promise, schedule, draft, proof and contact', () => {
  const dir = mkdtempSync(join(tmpdir(), 'saathi-migration-'))
  const path = join(dir, 'old.sqlite')
  const draft = { id: 'draft', message: 'v1', to, subject: 'Hello', body: 'Hi', file: '' }
  const proof = { to, subject: 'Invoice', at: '2026-12-20T10:00:00.000Z', file: '' }
  try {
    const old = new DatabaseSync(path)
    old.exec(`
      CREATE TABLE commitments (
        id TEXT PRIMARY KEY, dedupe TEXT NOT NULL, direction TEXT NOT NULL, action TEXT NOT NULL,
        person TEXT NOT NULL, due_at TEXT, quote TEXT NOT NULL, source TEXT NOT NULL, app TEXT NOT NULL,
        status TEXT NOT NULL, created_at TEXT NOT NULL, reminded TEXT NOT NULL DEFAULT '', snoozed_until TEXT,
        context TEXT NOT NULL DEFAULT '', place TEXT NOT NULL DEFAULT '', proof TEXT, draft TEXT
      );
      CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
      PRAGMA user_version = 4;
    `)
    old.prepare('INSERT INTO settings VALUES (?, ?)').run('contact.bapuni', to)
    const insert = old.prepare("INSERT INTO commitments VALUES (?, ?, ?, ?, 'Bapuni', NULL, 'chat', 'typed', '', ?, '2026-12-19', 'late', NULL, 'context', 'place', ?, ?)")
    insert.run('w', 'w', 'waiting', 'Send file', 'pending', null, JSON.stringify(draft))
    insert.run('m', 'm', 'mine', 'Send invoice', 'done', JSON.stringify(proof), null)
    old.close()
    const migrated = new Store(path)
    try {
      expect(migrated.list()).toHaveLength(2)
      expect(migrated.list()).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'w', status: 'pending', draft, reminderSentAt: null }),
        expect.objectContaining({ id: 'm', status: 'done', proof, reminderSentAt: null })
      ]))
      expect(migrated.schedule('w').reminded).toBe('late')
      expect(migrated.setting('contact.bapuni')).toBe(to)
      migrated.recordReminder('w', proof.at)
    } finally { migrated.close() }
    const reopened = new Store(path)
    try {
      expect(reopened.list().find((c) => c.id === 'w')).toMatchObject({ reminderSentAt: proof.at, draft: null, status: 'pending' })
    } finally { reopened.close() }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
