import { once } from 'node:events'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { appDrafts, ChatTimeline, messages, Snapshot } from '../src/core/appChats'
import { launchReader } from '../src/main/appChats'

const enabled = { whatsapp: false, instagram: false, linkedin: true }
const body = 'I will share the report'
const draft = { action: 'Share report', direction: 'waiting' as const, person: 'Invented', dueAt: null, quote: body, context: '' }
function frame(...groups: string[][]): Snapshot {
  return { app: 'linkedin', thread: 'one', address: 'https://www.linkedin.com/mynetwork/grow',
    region: 'window', chat: 'Priya', atEnd: true, rows: groups.map((values, i) => ({
      id: String(i), role: 'ListItem', editable: false,
      parts: values.map(text => ({ role: 'Text', text, lean: 1, center: 0.98 }))
    })) }
}

it('uses Settings names and the title for my own promise, ignoring prior senders', () => {
  const clock = new ChatTimeline()
  const earlier = ['Ari', '12:01 pm', 'Can you send it?']
  const names = ['Tara', ' Nila ']
  expect(clock.read(frame(earlier), enabled, 1, names)).toEqual([])
  const next = frame(earlier, ['NILA', '12:02 pm', body])
  const [item] = clock.read(next, enabled, 2, names)
  expect(appDrafts(item!, [draft])).toMatchObject([{ app: 'LinkedIn', source: 'linkedin', person: 'Priya', direction: 'mine' }])
  expect(clock.read(next, enabled, 3, names)).toEqual([])
})

it('knows the exact names although LinkedIn puts more words beside them', () => {
  const senders = (page: Snapshot) => messages(page, ['Nila Rao']).map((m) => [m.sender, m.text])
  const more = ['View Nila’s profile', 'NILA RAO', '• 7:50 PM', body]
  expect(senders(frame(more))).toEqual([['mine', body]])
  expect(senders(frame(['Priya', 'Priya (She/Her) 1st', '7:50 PM', body]))).toEqual([['waiting', body]])
  // The name and the time in one piece.
  expect(senders(frame(['Nila Rao • 7:50 PM', body]))).toEqual([['mine', body]])
  expect(senders(frame(['Priya 7:50 PM', body]))).toEqual([['waiting', body]])
  expect(senders(frame(['Priya', '7:50 PM', body], ['Lunch is at 1:30 PM', 'Sent']))[1]![0]).toBe('waiting')
  // Both names, or neither of them, stay unclear.
  expect(senders(frame(['Priya', 'NILA RAO', '7:50 PM', body]))).toEqual([['unknown', body]])
  expect(senders(frame(['View profile', 'Somebody Else', '7:50 PM', body]))).toEqual([['unknown', body]])
  // A name inside the message is not a sender.
  expect(senders(frame(['Priya', '7:50 PM', 'Ask Nila Rao about it please']))).toEqual([['waiting', 'Ask Nila Rao about it please']])
})

it('knows the sender on the full page, where the time is missing', () => {
  const link = (text: string) => ({ role: 'Group' as const, text, lean: 0, center: 0 })
  const page = (...rows: (string | ReturnType<typeof link>)[][]): Snapshot => ({ ...frame(...rows.map(() => ['x'])), region: 'messaging',
    address: 'https://www.linkedin.com/messaging/', rows: rows.map((row, i) => ({ id: String(i), role: 'ListItem', editable: false,
      parts: row.map((p) => typeof p === 'string' ? { role: 'Text' as const, text: p, lean: 0, center: 0 } : p) })) })
  const senders = (p: Snapshot) => messages(p, ['Nila Rao']).map((m) => m.sender)
  expect(senders(page([link('View Nila’s profile'), link('NILA RAO'), body], ['I will call you tomorrow'], [], []))).toEqual(['mine', 'mine'])
  expect(senders(page([link('View Priya’s profile'), link('Priya'), body], [link('View Nila’s profile'), link('NILA RAO'), body]))).toEqual(['waiting', 'mine'])
  // A mention at the start of a message says nothing about its sender.
  expect(senders(page([link('NILA RAO'), 'please send it today']))).toEqual(['unknown'])
  expect(senders(page([link('Priya'), link('NILA RAO'), 'please send it today']))).toEqual(['unknown'])
})

it('inherits a separate visible name and time until another header or a gap', () => {
  const page = frame(['Priya', '10:20 AM'], [body], ['I will call you tomorrow'], ['Nila', '11:20 AM', body], [], [body])
  expect(messages(page, ['Nila']).map(m => [m.sender, m.person])).toEqual([
    ['waiting', 'Priya'], ['waiting', 'Priya'], ['mine', ''], ['unknown', '']
  ])
})

it('asks about an unknown author regardless of alignment or the model answer', () => {
  const clock = new ChatTimeline()
  clock.read(frame(['Hello']), enabled, 1, ['Nila'])
  const [item] = clock.read(frame(['Hello'], [body]), enabled, 2, ['Nila'])
  expect(appDrafts(item!, [draft])).toMatchObject([{ needsDirection: true, person: '' }])
  expect(messages(frame(['Priya', '09:30', body]), [])[0]?.sender).toBe('unknown')
  expect(messages(frame(['Ari', 'Priya', '09:30', body]), ['Nila'])[0]?.sender).toBe('unknown')
})

it('requires an explicit region and exact LinkedIn origin, even for a full page', () => {
  const page = frame([body])
  expect(messages({ ...page, region: undefined })).toEqual([])
  expect(messages({ ...page, region: 'messaging' })).toEqual([])
  for (const address of ['https://www.linkedin.com.example.com/', 'http://www.linkedin.com/', 'https://www.linkedin.com@other.example.com/'])
    expect(messages({ ...page, address })).toEqual([])
  expect(messages({ ...page, region: 'messaging', address: 'https://www.linkedin.com/messaging/thread/1' })).toHaveLength(1)
})

it('rejects drafts, disabled switches, scrolled snapshots and changed chat titles', () => {
  const page = frame(['Hi'], [body])
  page.rows[1]!.editable = true
  expect(messages(page)).toHaveLength(1)
  const clock = new ChatTimeline()
  clock.read(frame(['Hi']), enabled)
  expect(clock.read({ ...frame(['Hi'], [body]), atEnd: false }, enabled)).toEqual([])
  expect(clock.read({ ...frame(['Hi'], [body]), chat: 'Tara' }, enabled)).toEqual([])
  expect(clock.read(frame(['Hi'], [body]), { ...enabled, linkedin: false })).toEqual([])
})

/** A row as the reader sends it. The name of the sender is a link, so it comes as a label. */
const real = (id: string, message: string, who = '', ...before: string[]): Snapshot['rows'][number] => ({ id, role: 'ListItem', editable: false, parts: [
  ...before.map((text) => ({ role: 'Text' as const, text, center: 0, lean: 0 })),
  ...(who ? [{ role: 'Text' as const, text: `${who} sent the following message at 2:40 AM`, center: 0, lean: 0 }, { role: 'Group' as const, text: who, center: 0, lean: 0 },
    { role: 'Text' as const, text: '(He/Him)', center: 0, lean: 0 }, { role: 'Text' as const, text: '2:40 AM', center: 0, lean: 0 }] : []),
  { role: 'Text', text: message, center: 0, lean: 0 }] })
const chat = (...rows: Snapshot['rows']): Snapshot => ({ ...frame(), chat: 'Priya Shah', rows })

it('reads the name row of LinkedIn, with the day, pronouns and words for screen readers', () => {
  const page = chat(real('1', 'Can you send it?', 'Priya Shah', 'Today'), real('2', 'Thanks in advance'), real('3', body, 'Nila Rao'), real('4', 'I will call you tomorrow'))
  expect(messages(page, ['Nila Rao']).map((m) => [m.sender, m.person, m.text])).toEqual([
    ['waiting', 'Priya Shah', 'Can you send it?'], ['waiting', 'Priya Shah', 'Thanks in advance'], ['mine', '', body], ['mine', '', 'I will call you tomorrow']])
})

it('leaves out the profile at the top of a chat', () => {
  const text = (s: string) => ({ role: 'Text' as const, text: s, center: 0, lean: 0 })
  const profile = { ...real('0', 'sales at Example Company'), parts: [{ ...text('Priya Shah'), role: 'Group' as const }, text('· 1st'), text('sales at Example Company')] }
  expect(messages(chat(profile, real('1', 'I came 1st', 'Priya Shah'), real('2', body, 'Nila Rao')), ['Nila']).map((m) => m.text)).toEqual(['I came 1st', body])
  const clock = new ChatTimeline()
  clock.read(chat(real('1', 'sales at Example Company')), enabled, 1, ['Nila'])
  const [item] = clock.read(chat(real('1', 'sales at Example Company'), real('2', body, 'Nila Rao')), enabled, 2, ['Nila'])
  expect(appDrafts(item!, [{ ...draft, context: 'Unknown: sales at Example Company' }])).toMatchObject([{ context: '', person: 'Priya Shah', direction: 'mine' }])
})

it('knows the user by the first name in Settings, but never the person at the top of the chat', () => {
  expect(messages(chat(real('1', body, 'Nila Rao')), ['Nila'])[0]?.sender).toBe('mine')
  expect(messages({ ...chat(real('1', body, 'Nila Rao')), chat: 'Nila Rao' }, ['Nila'])[0]?.sender).toBe('waiting')
  // Somebody else in a group, or the user with another spelling: the card asks.
  expect(messages(chat(real('1', body, 'Nilay Sen')), ['Nila'])[0]?.sender).toBe('unknown')
  expect(messages({ ...chat(real('1', body, 'Nila Rao')), chat: '' }, ['Nila'])[0]?.sender).toBe('unknown')
})

describe.runIf(process.platform === 'win32')('LinkedIn Windows UIA', () => {
  let data: Record<string, unknown>
  beforeAll(async () => {
    const child = launchReader(resolve('tests/linkedin-windows.ps1'))
    const limit = setTimeout(() => child.kill(), 25000)
    try {
      let output = ''
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', chunk => { output += chunk })
      child.stderr.resume()
      const done = once(child, 'close')
      child.stdin.end()
      expect((await done)[0]).toBe(0)
      data = JSON.parse(output)
    } finally {
      clearTimeout(limit)
      if (child.exitCode === null) child.kill()
    }
  }, 30000)

  it('reads the measured group chain and ignores outer page scrolling', () => {
    const page = Snapshot.parse(data.window)
    expect(page.chat).toBe('Priya')
    expect(messages(page, ['Nila'])).toMatchObject([{ sender: 'mine', text: body }, { sender: 'mine', text: 'I will call you tomorrow' }])
  })
  it('allows full messaging only on the messaging path', () => {
    expect(messages(Snapshot.parse(data.full), ['Ari'])).toMatchObject([
      { sender: 'unknown', person: '' }, { sender: 'unknown', person: '' }
    ])
    expect(data.profile).toBeNull()
    expect(data.wrong).toBeNull()
  })
  it('finds the full thread through the two full-size LinkedIn documents', () => {
    const page = Snapshot.parse(data.nested)
    expect(page.region).toBe('messaging')
    expect(messages(page, ['Nila']).map(m => m.text)).toEqual([body, 'I will call you tomorrow'])
    const timeline = new ChatTimeline()
    expect(timeline.read({ ...page, rows: page.rows.slice(0, 1) }, enabled, 1, ['Nila'])).toEqual([])
    expect(timeline.read(page, enabled, 2, ['Nila'])).toHaveLength(1)
    expect(timeline.read(page, enabled, 3, ['Nila'])).toEqual([])
    expect(data.nestedScroll).toBe('scrolled')
  })
  it('accepts edges that are rounded by zoom, and does not warn on the empty new-message page', () => {
    expect(messages(Snapshot.parse(data.nestedZoom), ['Nila']).map(m => m.text)).toEqual([body, 'I will call you tomorrow'])
    expect(data.new).toBeNull()
  })
  it('finds the name when it stands outside the part with the messages', () => {
    const page = Snapshot.parse(data.nestedTitle)
    expect(page.chat).toBe('Priya')
    expect(messages(page, ['Nila'])[0]).toMatchObject({ sender: 'mine', text: body })
  })
  it('drops a changed tab and never follows a preload frame on the feed', () => {
    expect(data.nestedChanged).toBeNull()
    expect(data.nestedFeed).toBeNull()
  })
  it('signals unreadable threads without accepting other frames or unmarked lists', () => {
    for (const key of ['missing', 'nestedForeign', 'nestedWrong', 'nestedAside', 'nestedUnmarked']) {
      expect(data[key]).toMatch(/^linkedin-unread:[\d.:-]{1,256}$/)
    }
  })
  it('only uses the focused box with two open', () => {
    expect(data.unclear).toBeNull()
    expect(messages(Snapshot.parse(data.two), ['Nila'])).toHaveLength(2)
    expect(data.other).toBe(false)
  })
  it('never asks for names or values in comments, chat lists, other documents or unsent text', () => {
    expect(data.feed).toBeNull()
    expect(data.title).toBe(false)
    expect(data.other).toBe(false)
    expect(data.edited).toBe(false)
  })
  it('distinguishes a scrolled list from an unreadable open chat', () => {
    expect(data.scroll).toBe('scrolled')
    expect(data.empty).toMatch(/^linkedin-unread:/)
  })
})
