import { once } from 'node:events'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { appDrafts, ChatTimeline, messages, Snapshot } from '../src/core/appChats'
import { Store } from '../src/core/store'
import { launchReader } from '../src/main/appChats'

const enabled = { whatsapp: false, instagram: false, discord: true }
const dm = 'https://discord.com/channels/@me/123'
const server = 'https://discord.com/channels/123/456'
const body = 'I will share the report'
const draft = { action: 'Share report', direction: 'waiting' as const, person: 'Invented', dueAt: null, quote: body, context: '' }
const row = (id: string, name: string, text: string, label = name + ' Today at 10:30 AM ' + text) => ({
  id, role: 'ListItem' as const, editable: false, discordHeader: true, discordButton: name, parts: [
    { role: 'Group' as const, text: label, center: 0, lean: 0 },
    { role: 'Text' as const, text, center: 0, lean: 0 }
  ]
})
const first = row('1', 'Priya', 'Can you share it?')
const next = row('2', 'Nila', body)
const frame = (address: string, ...rows: Snapshot['rows']): Snapshot => ({
  app: 'discord', thread: 'list', address, chat: '', atEnd: true, rows
})

it('matches my Settings name and offers my private promise for the other participant only once', () => {
  const t = new ChatTimeline()
  expect(t.read(frame(dm, first), enabled, 1, ['Nila'])).toEqual([])
  const [item] = t.read(frame(dm, first, next), enabled, 2, ['Nila'])
  expect(appDrafts(item!, [draft])).toMatchObject([{ direction: 'mine', person: 'Priya', source: 'discord' }])
  expect(t.read(frame(dm, first, next), enabled, 3, ['Nila'])).toEqual([])
})

it('asks first and learns only from I did and Remember, with no transcript', () => {
  const db = new Store(':memory:')
  try {
    const t = new ChatTimeline()
    t.read(frame(dm, first), enabled)
    const [item] = t.read(frame(dm, first, next), enabled, 2, ['Different'])
    const offered = appDrafts(item!, [draft])[0]!
    expect(offered).toMatchObject({ needsDirection: true, discordAuthor: 'Nila', person: '' })
    expect(db.add(offered, offered)).toBe(false)
    expect(db.setting('discord.name')).toBeNull()
    expect(db.add({ ...offered, needsDirection: false, direction: 'waiting' }, offered)).toBe(true)
    expect(db.setting('discord.name')).toBeNull()
    expect(db.add({ ...offered, needsDirection: false, direction: 'mine', discordAuthor: 'Forged' }, offered)).toBe(true)
    const name = db.setting('discord.name')
    expect(name).toBe('Nila')
    expect(db.list().every(c => !c.quote && !c.context)).toBe(true)
    expect(messages(frame(dm, first, next), [], name!)).toMatchObject([
      { sender: 'waiting', person: 'Priya' }, { sender: 'mine' }
    ])
  } finally { db.close() }
})

it('shows the person of a private chat, and the channel of a server', () => {
  const measured = (id: string, name: string, text: string): Snapshot['rows'][number] => ({ ...row(id, '', text, `${name} , ${text} , 03:52 AM`), discordButton: '' })
  const find = (address: string, chat: string) => {
    const t = new ChatTimeline()
    const old = measured('1', 'Nila-17', 'Hello from me')
    t.read({ ...frame(address, old), chat }, enabled, 1, [], 'Nila-17')
    return appDrafts(t.read({ ...frame(address, old, measured('2', 'Nila-17', body)), chat }, enabled, 2, [], 'Nila-17')[0]!, [draft])[0]
  }
  expect(find(dm, 'Priya Shah')).toMatchObject({ direction: 'mine', person: 'Priya Shah', place: 'Discord' })
  expect(find(server, 'general')).toMatchObject({ direction: 'mine', person: '', place: 'Discord · #general' })
  // Without a saved name, the other person of a private chat is still known, and for the rest the card asks.
  expect(messages({ ...frame(dm, measured('1', 'Priya Shah', body), measured('2', 'Nila-17', body)), chat: 'Priya Shah' }).map((m) => m.sender)).toEqual(['waiting', 'unknown'])
})

it('reads the label as Discord writes it, also with emoji names, pieces and an edited mark', () => {
  const part = (role: 'Group' | 'Text', text: string) => ({ role, text, center: 0, lean: 0 })
  const real = (id: string, name: string, ...texts: string[]): Snapshot['rows'][number] => ({ id, role: 'ListItem', editable: false, discordHeader: true, discordButton: name,
    parts: [part('Group', `${name} , ${texts.join(' ')} , 2:50 AM`), ...texts.map((s) => part('Text', s))] })
  const after = (id: string, name: string, text: string): Snapshot['rows'][number] => ({ ...real(id, name, text), discordHeader: false, discordButton: '',
    parts: [part('Group', `${name} , ${text} , 2:50 AM`), part('Text', '[02:50 AM]'), part('Text', 'Tuesday, 29 December 2026 at 02:50'), part('Text', text)] })
  const picture = { ...real('p', 'Raj ⚡ | dev', ''), parts: [] }
  const page = frame(server, real('1', 'Raj ⚡ | dev', 'Kal', 'report', 'bhej dunga'), after('2', 'Raj ⚡ | dev', body), after('3', 'Priya', 'Thanks a lot for it'), picture, after('4', 'Raj ⚡ | dev', 'I will call you tomorrow'))
  expect(messages(page, [], 'raj ⚡ | dev').map((m) => [m.sender, m.person, m.text])).toEqual([
    ['mine', '', 'Kal report bhej dunga'], ['mine', '', body], ['waiting', 'Priya', 'Thanks a lot for it'], ['mine', '', 'I will call you tomorrow']])
  expect(messages(frame(server, after('5', 'Priya', body), { ...real('6', 'Priya', body, '(edited)') }), [], 'Nila').map((m) => [m.person, m.text])).toEqual([['Priya', body], ['Priya', body]])
})

it('uses the header button as fallback, then carries it only across the same group', () => {
  const a = row('1', 'Nila', 'Hello', 'unrecognized')
  const b = { ...row('2', '', body, ''), discordHeader: false }
  const gap = { ...a, editable: true }
  const results = messages(frame(dm, a, b, gap, b), ['Nila'])
  expect(results.map(m => m.sender)).toEqual(['mine','mine','unknown'])
  expect(messages(frame(dm, row('3','Priya',body,'Nila Today at 10:30 AM ' + body)), ['Nila'])[0]?.sender).toBe('unknown')
})

it('refuses ambiguous recipients, a changed channel, disabled reads and scrolled views', () => {
  const t = new ChatTimeline()
  const rows = [first, row('3','Ari','Please send it')]
  t.read(frame(server, ...rows), enabled, 1, ['Nila'])
  const page = frame(server, ...rows, next)
  expect(t.read({ ...page, atEnd: false }, enabled, 2, ['Nila'])).toEqual([])
  expect(t.read(page, enabled, 3, ['Nila'])[0]?.partner).toBe('')
  expect(t.read(frame(dm, ...rows, next), enabled, 4, ['Nila'])).toEqual([])
  expect(t.read(page, { ...enabled, discord: false }, 5, ['Nila'])).toEqual([])
  expect(messages(frame('https://discord.com.example.com/channels/123/456', next), ['Nila'])).toEqual([])
})

it('offers only my channel promises and takes the preceding speaker as person', () => {
  const t = new ChatTimeline()
  const stranger = row('5','Priya','I will call tomorrow')
  t.read(frame(server, first), enabled, 1, ['Nila'])
  expect(t.read(frame(server, first, stranger), enabled, 2, ['Nila'])).toEqual([])
  const [mine] = t.read(frame(server, first, stranger, next), enabled, 3, ['Nila'])
  expect(appDrafts(mine!, [draft])).toMatchObject([{ direction: 'mine', person: 'Priya' }])
})

it('does not recheck rows after a channel switch or inherit a broken server label', () => {
  const t = new ChatTimeline()
  t.read(frame(server, first), enabled, 1, ['Nila'])
  expect(t.read(frame(server, first, next), enabled, 2, ['Nila'])).toHaveLength(1)
  t.read(frame(dm, first), enabled, 3, ['Nila'])
  t.read(frame(server, first), enabled, 4, ['Nila'])
  expect(t.read(frame(server, first, next), enabled, 5, ['Nila'])).toEqual([])
  const bad = { ...row('3', '', 'I will make a call', 'unreadable'), discordHeader: false }
  expect(t.read(frame(server, first, next, bad), enabled, 6, ['Nila'])).toEqual([])
})

describe.runIf(process.platform === 'win32')('Discord Windows UIA', () => {
  let data: Record<string, unknown>
  beforeAll(async () => {
    const child = launchReader(resolve('tests/discord-windows.ps1'))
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

  it('reads both measured rows despite the hover buttons and duplicate timestamps', () => {
    expect(messages(Snapshot.parse(data.dm), ['Nila'])).toMatchObject([
      { sender: 'mine', text: body }, { sender: 'mine', text: 'I will call tomorrow' }
    ])
    expect(Snapshot.parse(data.server).address).toBe(server)
  })
  it('never requests typing, preview, channel, member or hover names', () => {
    expect(data.edited).toBe(false)
    expect(data.other).toBe(false)
    expect(data.title).toBe(false)
    expect(data.wrong).toBeNull()
  })
  it('skips a scrolled list and reports an unreadable list', () => {
    expect(data.scroll).toBe('scrolled')
    expect(data.empty).toBe('discord-unread:123')
  })
})
