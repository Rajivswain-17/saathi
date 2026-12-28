import { lstatSync, readFileSync, mkdirSync, mkdtempSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fileWords, parseMail, parseRequest, parseWish, spokenAddress } from '../src/core/compose'
import { findFiles, matchScore } from '../src/core/files'
import { buildMessage, checkSent, Gmail, parseClient, startLogin } from '../src/core/gmail'
import type { Email } from '../src/core/gmail'

const mail: Email = { to: 'bapuni@example.com', subject: 'Budget sheet', body: 'Hi Bapuni,\n\nHere it is.', attachment: { name: 'Budget_Sheet.pdf', type: 'application/pdf', data: Buffer.from('PDF') } }
const client = { id: 'client-id-123', secret: 'secret' }

afterEach(() => vi.unstubAllGlobals())

/** A small Gmail that can lose its answer after sending, like a bad connection. */
function fakeGmail(options: { loseAnswer?: boolean; failSend?: boolean } = {}) {
  const drafts = new Map<string, string>()
  const sent: { id: string; raw: string }[] = []
  const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status })
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const { pathname } = new URL(url)
    const method = init.method ?? 'GET'
    if (url.includes('/token')) return json({ access_token: 'a', expires_in: 3600 })
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : {}
    if (pathname.endsWith('/drafts/send')) {
      if (options.failSend) return json({ error: { message: 'backend' } }, 503)
      const raw = drafts.get(body.id)
      if (!raw) return json({}, 404)
      drafts.delete(body.id)
      sent.push({ id: `m${sent.length + 1}`, raw })
      if (options.loseAnswer) throw new TypeError('fetch failed')
      return json({ id: `m${sent.length}` })
    }
    if (pathname.endsWith('/drafts') && method === 'POST') {
      const id = `d${drafts.size + sent.length + 1}`
      drafts.set(id, body.message.raw)
      return json({ id, message: { id: 'v1' } })
    }
    const draft = /\/drafts\/(\w+)$/.exec(pathname)?.[1]
    if (draft && method === 'PUT') return drafts.has(draft) ? (drafts.set(draft, body.message.raw), json({ id: draft, message: { id: 'v1' } })) : json({}, 404)
    if (draft) return drafts.has(draft) ? json({ id: draft, message: { id: 'v1' } }) : json({}, 404)
    if (pathname.endsWith('/messages')) return json(sent.length ? { messages: [{ id: sent.at(-1)!.id }] } : {})
    if (/\/messages\/\w+$/.test(pathname)) return json({ id: 'm1', labelIds: ['SENT'], payload: { headers: [{ name: 'To', value: 'Bapuni <Bapuni@example.com>' }], parts: [{}, { filename: 'Budget_Sheet.pdf' }] } })
    throw new Error(`Unexpected ${method} ${pathname}`)
  })
  return { drafts, sent }
}

describe('sending', () => {
  it('saves a draft, sends it once and checks it', async () => {
    const g = fakeGmail()
    const gmail = new Gmail(client, 'r')
    const { id: draft } = await gmail.saveDraft(mail, null)
    const id = await gmail.sendDraft(draft, mail)
    expect(g.sent).toHaveLength(1)
    expect((await gmail.verify(id, mail, 1)).every((c) => c.ok)).toBe(true)
  })
  it('keeps a draft without an address, and sees when it is gone', async () => {
    const g = fakeGmail()
    const gmail = new Gmail(client, 'r')
    const { id } = await gmail.saveDraft({ ...mail, to: '' }, null)
    expect(Buffer.from(g.drafts.get(id)!, 'base64url').toString()).toMatch(/^Subject:/)
    expect(await gmail.findDraft(id)).toMatchObject({ id })
    g.drafts.clear()
    expect(await gmail.findDraft(id)).toBeNull()
    expect(g.sent).toHaveLength(0)
  })
  it('does not send twice when the answer is lost', async () => {
    const g = fakeGmail({ loseAnswer: true })
    const gmail = new Gmail(client, 'r')
    expect(await gmail.sendDraft((await gmail.saveDraft(mail, null)).id, mail)).toBe('m1')
    expect(g.sent).toHaveLength(1)
  })
  it('keeps the draft and says so when Gmail did not send', async () => {
    const g = fakeGmail({ failSend: true })
    const gmail = new Gmail(client, 'r')
    const { id: draft } = await gmail.saveDraft(mail, null)
    await expect(gmail.sendDraft(draft, mail)).rejects.toThrow('not sent')
    expect((await gmail.saveDraft(mail, draft)).id).toBe(draft)
    expect([g.sent.length, g.drafts.size]).toEqual([0, 1])
  })
})

describe('proof', () => {
  const good = { id: 'm', labelIds: ['SENT'], payload: { headers: [{ name: 'To', value: 'bapuni@example.com' }], parts: [{ filename: 'Budget_Sheet.pdf' }] } }
  const ok = (m: object): boolean[] => checkSent({ ...good, ...m }, mail).map((c) => c.ok)
  it('passes only if everything matches', () => {
    expect(ok({})).toEqual([true, true, true])
    expect(ok({ labelIds: ['DRAFT'] })).toEqual([false, true, true])
    expect(ok({ payload: { ...good.payload, headers: [{ name: 'To', value: 'bapuni@example.com.evil.com' }] } })).toEqual([true, false, true])
    expect(ok({ payload: { ...good.payload, parts: [] } })).toEqual([true, true, false])
  })
})

describe('the message itself', () => {
  it('carries the text and the file', () => {
    const m = buildMessage(mail)
    expect(m).toContain('To: bapuni@example.com\r\nSubject: Budget sheet\r\n')
    expect(m).toContain('filename="Budget_Sheet.pdf"')
    expect(m).toContain(Buffer.from('Hi Bapuni,\r\n\r\nHere it is.').toString('base64'))
    expect(m).toContain(Buffer.from('PDF').toString('base64'))
  })
  it('writes Hindi subjects safely, and refuses hidden lines', () => {
    const m = buildMessage({ ...mail, subject: 'आज की बजट शीट भेज रहा हूँ, कृपया देख लीजिए', attachment: null })
    const line = /Subject: ((?:.|\r\n )+?)\r\nMIME/.exec(m)![1]!
    expect(line.split('\r\n ').map((w) => Buffer.from(w.slice(10, -2), 'base64').toString()).join('')).toBe('आज की बजट शीट भेज रहा हूँ, कृपया देख लीजिए')
    expect(() => buildMessage({ ...mail, to: 'a@b.co\r\nBcc: evil@x.co' })).toThrow()
  })
})

describe('login', () => {
  it('reads the Google file and protects the login', () => {
    expect(parseClient(JSON.stringify({ installed: { client_id: 'client-id-123', client_secret: 'secret' } }))).toEqual(client)
    for (const bad of ['{}', 'x', '{"web":{"client_id":"client-id-123","client_secret":"secret"}}']) expect(() => parseClient(bad)).toThrow('Desktop app')
    const a = startLogin(client, 'http://127.0.0.1:1'), b = startLogin(client, 'http://127.0.0.1:1')
    expect(a.state).not.toBe(b.state)
    expect(a.url).toContain('code_challenge_method=S256')
    expect(a.url).not.toContain(a.verifier)
    expect(a.url).not.toContain('secret')
  })
})

describe('finding files', () => {
  it('looks only in allowed folders, newest first', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saathi-files-'))
    const ok = join(root, 'ok'), secret = join(root, 'secret')
    mkdirSync(join(ok, 'work'), { recursive: true })
    mkdirSync(secret)
    writeFileSync(join(ok, 'BudgetSheet_old.xlsx'), 'a')
    writeFileSync(join(ok, 'work', 'Budget Sheet Dec.pdf'), 'b')
    writeFileSync(join(ok, 'sheet music.pdf'), 'c')
    writeFileSync(join(ok, 'budget sheet.exe'), 'd')
    writeFileSync(join(secret, 'budget sheet private.pdf'), 'e')
    const link = join(ok, 'link')
    try {
      symlinkSync(secret, link, 'dir')
    } catch (e) {
      // Windows without Developer Mode can still make a real directory junction.
      if (process.platform !== 'win32' || (e as NodeJS.ErrnoException).code !== 'EPERM') throw e
      symlinkSync(secret, link, 'junction')
    }
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(readFileSync(join(link, 'budget sheet private.pdf'), 'utf8')).toBe('e')
    utimesSync(join(ok, 'BudgetSheet_old.xlsx'), 1000, 1000)
    expect((await findFiles([ok], 'budget sheet')).map((f) => f.name)).toEqual(['Budget Sheet Dec.pdf', 'BudgetSheet_old.xlsx'])
    expect(await findFiles([ok], 'the latest file')).toEqual([])
    expect(await findFiles([], 'budget sheet')).toEqual([])
  })
  it('matches words, not parts of words', () => {
    expect(matchScore('client report', 'Client_Report_Dec.pdf')).toBe(2)
    expect(matchScore('reports', 'report.pdf')).toBe(1)
    expect(matchScore('art', 'party.pdf')).toBe(0)
  })
})

describe('writing', () => {
  it('refuses gaps, and files that are not there', () => {
    expect(parseMail({ subject: ' Budget  sheet ', body: 'Hi Bapuni,\r\n\r\n\r\nDone.' }, false)).toEqual({ subject: 'Budget sheet', body: 'Hi Bapuni,\n\nDone.' })
    expect(() => parseMail({ subject: 'Hi', body: 'Regards, [Your Name]' }, true)).toThrow()
    expect(() => parseMail({ subject: 'Hi', body: 'Please find the sheet attached.' }, false)).toThrow()
    expect(parseMail({ subject: 'Hi', body: 'Please find the sheet attached.' }, true).body).toContain('attached')
  })
  it('keeps only wishes that were said', () => {
    const r = { tone: 'informal', language: 'Hindi', file_words: 'budget sheet', person: 'Amit', note: '' }
    expect(parseRequest(r, 'uske liye mail banao informal')).toMatchObject({ language: 'English', file: '', person: '', resume: false })
    expect(parseRequest(r, 'Amit ko Hindi mein mail karo aur budget sheet lagao, resume bhi')).toMatchObject({ language: 'Hindi', file: 'budget sheet', person: 'Amit', resume: true })
    expect(parseWish({ wish: 'attach', address: '', file_words: 'sales report' }, 'sales report lagao')).toEqual({ wish: 'attach', file: 'sales report', resume: false })
  })
  it('takes an address only if it was really said', () => {
    expect(spokenAddress('No, use rohanmehta1817@gmail.com. Use that Gmail which is Bapuni\'s.', '')).toBe('rohanmehta1817@gmail.com')
    expect(spokenAddress('Change his Gmail Rohan Mehta one eight one seven use this Gmail.', 'rohanmehta1817@gmail.com')).toBe('rohanmehta1817@gmail.com')
    expect(spokenAddress('rahul dot das thirty four at the rate yahoo dot com', 'rahul.das34@yahoo.com')).toBe('rahul.das34@yahoo.com')
    expect(spokenAddress('amit saat aath gmail pe bhejo', 'amit78@gmail.com')).toBe('amit78@gmail.com')
    expect(spokenAddress('Rajiv ko bhejo', 'rajiv@gmail.com')).toBeNull()
    expect(spokenAddress('use rohan eighteen gmail', 'rohan1817@gmail.com')).toBeNull()
  })
  it('tells a new address from a change of the text', () => {
    const w = (wish: string, said: string): object => parseWish({ wish, address: '', file_words: '' }, said)
    expect(w('change', 'No, use rohanmehta1817@gmail.com')).toEqual({ wish: 'set_address', address: 'rohanmehta1817@gmail.com' })
    expect(parseWish({ wish: 'change', address: 'rohanmehta1817@gmail.com', file_words: '' }, 'Change his Gmail Rohan Mehta one eight one seven use this Gmail.')).toEqual({ wish: 'set_address', address: 'rohanmehta1817@gmail.com' })
    expect(w('change', 'Make this Gmail shorter')).toEqual({ wish: 'change' })
    expect(w('change', 'Isme likho ki mera email rajiv@x.com hai')).toEqual({ wish: 'change' })
    expect(parseRequest({ tone: 'normal', language: 'English', file_words: '', person: '', note: '' }, 'mail to rahul@x.com')).toMatchObject({ address: 'rahul@x.com' })
  })
  it('does not take "uske liye" as a name', () => {
    const person = (p: string, said: string): string => parseRequest({ tone: 'normal', language: 'English', file_words: '', person: p, note: '' }, said).person
    expect(person('Uske', 'Uske liye mail ready karo')).toBe('')
    expect(person('Usha', 'Usha ko mail karo')).toBe('Usha')
    const note = (n: string, said: string): string => parseRequest({ tone: 'normal', language: 'English', file_words: '', person: '', note: n }, said).note
    expect(note('Uske liye mail ready karo', 'Uske liye mail ready karo Bapuni ke liye.')).toBe('')
    expect(note('I will be late', 'mail karo ki main late aaunga')).toBe('I will be late')
  })
  it('leaves out "is attached" when there is no file, instead of failing', () => {
    expect(parseMail({ subject: 'Budget sheet', body: 'Hi Bapuni,\n\nHere is the budget sheet. The file is attached.\n\nRohan' }, false).body).toBe('Hi Bapuni,\n\nHere is the budget sheet.\n\nRohan')
    expect(parseMail({ subject: 'Budget sheet', body: 'Hi Bapuni,\n\nI am sending the sheet.\n\nThe file is attached.\n\nRohan' }, false).body).toBe('Hi Bapuni,\n\nI am sending the sheet.\n\nRohan')
    expect(() => parseMail({ subject: 'Sheet', body: 'Hi Bapuni,\n\nPlease find the sheet attached.\n\nRohan' }, false)).toThrow()
  })
  it('drops a bare file name from the text', () => {
    expect(parseMail({ subject: 'S', body: 'Hi Bapuni,\n\nThe sheet is attached.\n\nBudget Sheet.pdf\n\nRajiv' }, true, 'Budget Sheet.pdf').body).toBe('Hi Bapuni,\n\nThe sheet is attached.\n\nRajiv')
  })
  it('knows which file a promise is about', () => {
    expect(fileWords('Send budget sheet to Bapuni', 'Bapuni')).toBe('budget sheet')
    expect(fileWords('Call Rahul', 'Rahul')).toBe('')
  })
})
