import { afterEach, expect, it, vi } from 'vitest'
import { buildMessage, Gmail, GmailError } from '../src/core/gmail'
import { freshText, pollSent, SentWatcher, type Cursor, type SentMessage } from '../src/core/gmailPromises'
import { Store } from '../src/core/store'
import type { Found } from '../src/core/types'

const time = new Date(2026, 11, 28, 10).getTime()
const sentence = "I'll share the report by Friday"
function fixture(text = sentence, labels = ['SENT'], mimeType = 'text/plain') {
  const m: SentMessage = { internalDate: String(time), labelIds: labels, payload: {
    headers: [{ name: 'To', value: 'Priya <priya@example.com>, Ali <ali@example.com>' }],
    mimeType, body: { data: Buffer.from(text).toString('base64url') }
  } }
  const reader = {
    sentPage: vi.fn(async () => ({ messages: [{ id: '123' }] })),
    sentPart: vi.fn(async () => m)
  }
  let cursor: Cursor = { after: time - 1, ids: [] }
  const save = (next: Cursor) => { cursor = JSON.parse(JSON.stringify(next)) }
  const complete = vi.fn(async (_system: string, input: string) => {
    const quote = JSON.parse(input).text
    return JSON.stringify({ items: quote === 'Hello' ? [] : [{ quote, speaker: 'other_person',
      act: 'promise', action: 'Share report', person: 'Other', deadline_words: 'Friday',
      due_date: '2027-01-08', due_time: '' }] })
  })
  const found: Found[] = []
  const run = () => pollSent(reader, cursor, save, complete, items => found.push(...items), new AbortController().signal)
  const watch = (off = false) => {
    const watcher = new SentWatcher(() => off ? null : cursor, save, () => complete, vi.fn(), vi.fn())
    watcher.start(reader)
    return watcher
  }
  return { m, reader, complete, run, found, watch, cursor: () => cursor }
}

it('routes a Friday promise for the first To to review and keeps no excerpt', async () => {
  const f = fixture()
  const db = new Store(':memory:')
  await f.run()
  expect(db.list()).toEqual([])
  expect(f.found).toEqual([{ action: 'Share report', source: 'gmail', app: 'Gmail', place: 'Gmail', person: 'Priya',
    direction: 'mine', quote: '', context: '', dueAt: '2027-01-01T18:00' }])
  db.add({ ...f.found[0]!, quote: sentence, context: sentence })
  expect(JSON.stringify(db.list())).not.toContain(sentence)
  db.close()
})
it('ignores non-promises', async () => {
  const f = fixture('Hello')
  await f.run()
  expect(f.found).toEqual([])
})
it.each(['On Tuesday, Priya wrote:', '>', '----- Forwarded message -----', '-- ', 'Regards,'])('drops history or signature after %s', async marker => {
  const f = fixture('Hello\n' + marker + (marker === '>' ? ' ' : '\n') + sentence)
  await f.run()
  expect(f.complete.mock.calls.map(c => JSON.parse(c[1]).text)).toEqual(['Hello'])
})
it.each([['INBOX'], ['SENT', 'INBOX'], ['SENT', 'SPAM'], ['SENT', 'DRAFT'], ['SENT', 'TRASH']])('rejects disallowed labels %s %s', async (...labels: string[]) => {
  const f = fixture(sentence, labels)
  await f.run()
  expect(f.reader.sentPart).toHaveBeenCalledTimes(1)
  expect(f.complete).not.toHaveBeenCalled()
})
it('rejects old mail at the millisecond boundary', async () => {
  const f = fixture()
  f.m.internalDate = String(time - 1)
  await f.run()
  expect(f.reader.sentPart).toHaveBeenCalledTimes(1)
})
it('marks all outgoing Saathi drafts including reminders and ignores them', async () => {
  const f = fixture()
  expect(buildMessage({ body: 'Reminder', subject: 'Reminder', to: 'p@example.com', attachment: null })).toContain('X-Saathi-Generated: 1')
  f.m.payload.headers!.push({ name: 'X-Saathi-Generated', value: '1' })
  await f.run()
  expect(f.reader.sentPart).toHaveBeenCalledTimes(1)
  expect(f.complete).not.toHaveBeenCalled()
})
it('only persists time and IDs and skips the message after restart', async () => {
  const f = fixture()
  await f.run()
  expect(f.cursor()).toEqual({ after: time - 1, ids: ['123'] })
  await f.run()
  expect(f.complete).toHaveBeenCalledTimes(1)
  expect(f.reader.sentPart).toHaveBeenCalledTimes(2)
})
it.each([
  ['On Friday I will share the report.\n\nOn Tue, 29 Dec 2026 at 10:00, Priya <p@example.com>\nwrote:\n> When?', 'On Friday I will share the report.'],
  ["Hi Priya,\n\nThanks!\n\nI'll share the report by Friday.\n\nThanks and regards,\nNila Rao\nNila Labs | +91 98765 43210", "Hi Priya,\n\nThanks!\n\nI'll share the report by Friday."],
  ['Thanks,\nKal bhej dunga', 'Thanks,\nKal bhej dunga'],
  ['Kal report bhej dunga\n\nRegards\nNila', 'Kal report bhej dunga'],
  ['From: my side all good. I will send it tomorrow.', 'From: my side all good. I will send it tomorrow.'],
  ['Done.\n\nFrom: Priya\nSent: Tuesday\nTo: Nila\nI will share it', 'Done.']
])('keeps the new words of an email: %j', (text, kept) => expect(freshText(text)).toBe(kept))
it('goes on with later emails after one unreadable answer', async () => {
  const f = fixture()
  f.reader.sentPage.mockResolvedValue({ messages: [{ id: 'b' }, { id: 'a' }] })
  f.complete.mockResolvedValueOnce('broken').mockResolvedValueOnce('broken')
  await f.run()
  expect(f.found).toHaveLength(1)
  expect(f.cursor().ids).toEqual(['a', 'b'])
})
it('strips HTML and quoted content, uses address fallback', async () => {
  const f = fixture('<div>I&#39;ll share the report by Friday</div><blockquote>old</blockquote>', ['SENT'], 'text/html')
  f.m.payload.headers![0]!.value = 'priya@example.com'
  await f.run()
  expect(JSON.parse(f.complete.mock.calls[0]![1]).text).toBe(sentence)
  expect(f.found[0]?.person).toBe('priya@example.com')
  expect(freshText('a'.repeat(3000))).toHaveLength(2000)
})
it.each(['Kal report bhej dunga', 'କାଲି ମୁଁ ରିପୋର୍ଟ ପଠାଇବି'])('preserves %s', async text => {
  const f = fixture(text)
  await f.run()
  expect(JSON.parse(f.complete.mock.calls[0]![1]).text).toBe(text)
  expect(f.found[0]?.direction).toBe('mine')
})
it('never requests embedded attachment data', async () => {
  const f = fixture()
  f.m.payload = { headers: f.m.payload.headers, mimeType: 'multipart/mixed', parts: [f.m.payload,
    { filename: 'private.txt', mimeType: 'text/plain' }] }
  await f.run()
  expect(f.reader.sentPart).toHaveBeenCalledTimes(1)
  expect(f.complete).not.toHaveBeenCalled()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('queries only Sent IDs and checks the structure before asking for text', async () => {
  const f = fixture()
  const urls: URL[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'fixture', expires_in: 3600 })
    urls.push(new URL(url))
    return Response.json(urls.length === 1 ? { messages: [{ id: '123' }] } : f.m)
  })
  const gmail = new Gmail({ id: 'fixture', secret: 'fixture' }, 'fixture')
  await pollSent(gmail, f.cursor(), vi.fn(), f.complete, vi.fn(), new AbortController().signal)
  expect(urls).toHaveLength(3)
  expect(urls[0]!.searchParams.get('labelIds')).toBe('SENT')
  expect(urls[0]!.searchParams.get('q')).toContain('-in:inbox -in:drafts -in:spam -in:trash')
  expect(urls[1]!.searchParams.get('fields')).not.toContain('data')
  expect(urls[2]!.searchParams.get('fields')).toBe('labelIds,internalDate,payload(body(data))')
  expect(urls.some(u => u.pathname.includes('attachments'))).toBe(false)
})

it('cancels before reading the body if locked during metadata lookup', async () => {
  const f = fixture()
  const c = new AbortController()
  f.reader.sentPart.mockImplementationOnce(async () => { c.abort(); return f.m })
  await expect(pollSent(f.reader, f.cursor(), vi.fn(), f.complete, vi.fn(), c.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(f.reader.sentPart).toHaveBeenCalledTimes(1)
  expect(f.complete).not.toHaveBeenCalled()
})

it('handles overlapping pages and only forwards the plain body of a multipart message', async () => {
  const f = fixture()
  const extra = { messages: [{ id: '123' }], nextPageToken: 'page2' }
  f.reader.sentPage.mockResolvedValueOnce(extra)
  f.m.payload = { headers: f.m.payload.headers, mimeType: 'multipart/mixed', parts: [
    { mimeType: 'multipart/alternative', parts: [f.m.payload, { mimeType: 'text/html' }] },
    { filename: 'report.pdf', body: { attachmentId: 'file' } }
  ] }
  await f.run()
  expect(f.reader.sentPage).toHaveBeenCalledTimes(2)
  expect(f.complete).toHaveBeenCalledTimes(1)
  expect(JSON.parse(f.complete.mock.calls[0]![1]).text).toBe(sentence)
})
it('finds the words of an email with a picture and an attached file', async () => {
  const f = fixture()
  const headers = f.m.payload.headers!
  const file = { filename: 'report.pdf', mimeType: 'application/pdf', body: { attachmentId: 'file' } }
  f.m.payload = { headers, mimeType: 'multipart/mixed', parts: [{ mimeType: 'multipart/related', parts: [
    { mimeType: 'multipart/alternative', parts: [f.m.payload, { mimeType: 'text/html' }] }, { ...file, filename: 'image.png', mimeType: 'image/png' }] }, file] }
  await f.run()
  expect(JSON.parse(f.complete.mock.calls[0]![1]).text).toBe(sentence)
  expect((f.reader.sentPart.mock.calls as unknown as string[][])[1]![1]).toBe('parts(parts(parts(body(data))))')
})
it('does nothing with switch off', () => {
  const f = fixture()
  f.watch(true)
  expect(f.reader.sentPage).not.toHaveBeenCalled()
})
it('stops on expired login', async () => {
  vi.useFakeTimers()
  const f = fixture()
  f.reader.sentPage.mockRejectedValue(new GmailError('expired', 'login'))
  const w = f.watch()
  await vi.advanceTimersByTimeAsync(300000)
  expect(w.expired).toBe(true)
  expect(f.reader.sentPage).toHaveBeenCalledTimes(1)
})
it('backs off offline, recovers, and stops on lock', async () => {
  vi.useFakeTimers()
  const f = fixture()
  f.reader.sentPage.mockRejectedValueOnce(new TypeError('offline'))
  const w = f.watch()
  await vi.advanceTimersByTimeAsync(29999)
  expect(w.checked?.ok).toBe(false)
  expect(f.reader.sentPage).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(f.complete).toHaveBeenCalledTimes(1)
  expect(w.checked?.ok).toBe(true)
  w.stop()
  await vi.advanceTimersByTimeAsync(60000)
  expect(f.reader.sentPage).toHaveBeenCalledTimes(2)
})
