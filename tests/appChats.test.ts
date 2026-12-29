import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { appDrafts, ChatTimeline, messages, Snapshot, worthChecking } from '../src/core/appChats'
import { madeIn } from '../src/core/format'
import { Store } from '../src/core/store'
import type { Draft, Found } from '../src/core/types'
import { AppChats, launchReader } from '../src/main/appChats'

type Row = Snapshot['rows'][number]
const wa = { whatsapp: true, instagram: false }
const ig = { whatsapp: false, instagram: true }
const both = { whatsapp: true, instagram: true }
const neither = { whatsapp: false, instagram: false }
const text = 'I will send the design tomorrow'
const reply = 'I will call you on Friday'
const leaning = (center: number): number => (center >= .82 ? .8 : center <= .49 ? -.8 : .1)
const row = (id: string, body: string, label = '', center = .93): Row => ({
  id, role: 'DataItem', editable: false,
  parts: [
    ...(label ? [{ role: 'Group' as const, text: label, center: 0, lean: 0 }] : []),
    { role: 'Text', text: body, center, lean: leaning(center) },
    { role: 'Text', text: '10:05 pm', center, lean: leaning(center) }
  ]
})
const first = row('1', 'Can you send the design?', 'Ira:', .4)
const mine = row('2', text, 'You:')
const theirs = row('3', reply, 'Ira:', .4)
const frame = (...rows: Row[]): Snapshot => ({ app: 'whatsapp', chat: '', thread: 'grid-1', address: '', atEnd: true, rows })
const direct = (...rows: Row[]): Snapshot => ({ ...frame(...rows), app: 'instagram', address: 'https://www.instagram.com/direct/t/123/' })
const draft = (quote: string): Draft => ({
  quote, context: 'Earlier message', direction: 'waiting', action: 'Send the design', dueAt: null, person: 'Invented name'
})

describe('turning UI Automation parts into messages', () => {
  it('uses the You: group in a WhatsApp DataItem, even if the text is on the left', () => {
    expect(messages(frame(row('1', text, 'You:', .4)))).toEqual([{ id: '1', text, sender: 'mine', person: '' }])
  })

  it('uses an explicit sender on an incoming WhatsApp row, never a You: in the text', () => {
    expect(messages(frame(row('1', 'You: ' + reply, 'Ira:')))[0]).toMatchObject({ sender: 'waiting', person: 'Ira' })
  })

  it('rejects an edit control, its descendants and a conversation preview', () => {
    const typing = { ...mine, editable: true }
    expect(messages(frame(typing, { ...mine, role: 'ListItem' }))).toEqual([])
    expect(messages(direct(typing, row('3', reply, '', .13)))).toEqual([])
    expect(Snapshot.safeParse(frame({ ...mine, role: 'Edit' } as unknown as Row)).success).toBe(false)
  })

  it('only uses clear bubble positions on Instagram, with no invented contact', () => {
    expect(messages(direct({ ...row('1', text), role: 'ListItem' }, row('2', reply, '', .42), row('3', reply, '', .67))))
      .toMatchObject([{ sender: 'mine', person: '' }, { sender: 'waiting', person: '' }, { sender: 'unknown', person: '' }])
  })

  it('leaves conflicting sides or sender labels unknown and never infers a speaker from words', () => {
    expect(messages(direct(row('1', 'You: ' + text, '', .5), row('2', reply, 'Ira:', .93), row('3', text, 'You:', .4))))
      .toMatchObject(Array(3).fill({ sender: 'unknown', person: '' }))
    expect(messages(frame(row('1', reply, 'Reply:')))[0]).toMatchObject({ sender: 'unknown', person: '' })
  })

  it('refuses other sites, misleading hosts, non-chat pages, and missing addresses', () => {
    for (const address of ['', 'https://example.com/direct/t/42/', 'https://instagram.com.example.com/direct/t/42/',
      'https://instagram.com@example.com/direct/t/42/', 'https://www.instagram.com/', 'http://instagram.com/direct/t/42/',
      'https://www.instagram.com/direct/inbox/', 'https://example.com/?next=https://instagram.com/direct/t/42/']) {
      expect(messages({ ...direct(mine), address })).toEqual([])
    }
  })

  it('filters acknowledgements, emoji and fewer than three words, including mixed scripts', () => {
    for (const s of ['OK', 'ok ok okay!', '😀 🙏 💯', 'I will', 'कल भेजूँगा 👍', 'ଠିକ ଅଛି']) expect(worthChecking(s)).toBe(false)
    for (const s of ['Kal file bhejunga', 'मैं कल भेजूँगा', 'ମୁଁ କାଲି ପଠାଇବି']) expect(worthChecking(s)).toBe(true)
  })
})

describe('from now, once per message', () => {
  it('baselines the open chat and only submits new rows, once each with up to three earlier messages', () => {
    const chat = new ChatTimeline()
    const old = [row('x', 'This must stay out'), row('y', 'Another old line'), row('z', 'An older line'), first]
    expect(chat.read(frame(...old), wa)).toEqual([])
    const two = chat.read(frame(...old, mine, theirs), wa)
    expect(two).toHaveLength(2)
    expect(two[0]!.input.split('\n')).toEqual(['Unknown: Another old line', 'Unknown: An older line', 'Ira: Can you send the design?', 'You: ' + text])
    expect(two[1]!.input.split('\n')).toHaveLength(4)
    expect(chat.read(frame(...old, mine, theirs), wa)).toEqual([])
  })

  it('does not treat inserted history or virtualized rows after scrolling as new', () => {
    const chat = new ChatTimeline()
    chat.read(frame(first), wa)
    expect(chat.read(frame(first, mine), wa)).toHaveLength(1)
    expect(chat.read(frame(row('0', 'Something from yesterday'), first, mine), wa)).toEqual([])
    expect(chat.read({ ...frame(first, theirs), atEnd: false }, wa)).toEqual([])
    expect(chat.read(frame(first, mine, theirs), wa)).toHaveLength(1)
    expect(chat.read(frame(first, mine, theirs), wa)).toEqual([])
    expect(chat.read(frame(row('new-view', 'This is another page')), wa)).toEqual([])
  })

  it('ignores an old row that disappears during an edit and comes back with different words', () => {
    const chat = new ChatTimeline()
    chat.read(frame(first, mine), wa)
    expect(chat.read(frame(first, { ...mine, editable: true }), wa)).toEqual([])
    expect(chat.read(frame(first, row('2', 'I will send the revised draft', 'You:')), wa)).toEqual([])
  })

  it('re-baselines on chat and site changes, losing focus and returning, even with recycled IDs', () => {
    const chat = new ChatTimeline()
    chat.read(frame(first), both)
    expect(chat.read({ ...frame(first, mine), thread: 'another-grid' }, both)).toEqual([])
    expect(chat.read(frame(first, mine), both)).toEqual([])
    expect(chat.read(direct(first), both)).toEqual([])
    expect(chat.read({ ...direct(first, theirs), address: 'https://instagram.com/direct/t/456/' }, both)).toEqual([])
    expect(chat.read({ ...direct(first, mine), address: 'https://example.com/' }, both)).toEqual([])
    expect(chat.read(direct(first, mine), both)).toEqual([])
    expect(chat.read(null, both, 1_000)).toEqual([])
    expect(chat.read(direct(first, mine, theirs), both, 62_000)).toEqual([])
    expect(chat.read(direct(theirs, row('9', 'I will send the invoice')), both)).toHaveLength(1)
  })

  it('finds the same sentence again when the user really sends it again', () => {
    const chat = new ChatTimeline()
    chat.read(frame(first), wa)
    expect(chat.read(frame(first, mine), wa)).toHaveLength(1)
    expect(chat.read(frame(first, mine), wa)).toEqual([])
    expect(chat.read(frame(first, mine, { ...mine, id: 'second' }), wa)).toHaveLength(1)
    expect(chat.read(frame(first, mine, { ...mine, id: 'second' }), wa)).toEqual([])
  })

  it('keeps its place when WhatsApp gives a sent message a new ID', () => {
    const chat = new ChatTimeline()
    chat.read(frame(first), wa)
    expect(chat.read(frame(first, { ...mine, id: 'sending' }), wa)).toHaveLength(1)
    expect(chat.read(frame(first, { ...mine, id: 'sent' }), wa)).toEqual([])
    expect(chat.read(frame(first, { ...mine, id: 'delivered' }, theirs), wa)).toMatchObject([{ message: { text: reply } }])
  })

  it('keeps its place for a click on the popup, but not for a longer absence', () => {
    const chat = new ChatTimeline()
    chat.read(frame(first), wa, 0)
    chat.read(null, wa, 2_000)
    chat.read(null, wa, 20_000)
    expect(chat.read(frame(first, mine), wa, 22_000)).toHaveLength(1)
    chat.read(null, wa, 24_000)
    expect(chat.read(frame(first, mine, theirs), wa, 90_000)).toEqual([])
  })

  it('never takes old messages of another chat as new, even with the same last word', () => {
    const chat = new ChatTimeline()
    chat.read(frame(first, row('5', 'ok', 'Ira:')), wa)
    expect(chat.read(frame(row('6', 'ok', 'Ravi:'), row('7', text, 'You:')), wa)).toEqual([])
  })

  it('does not check the other app or replay a message on re-enable', () => {
    const chat = new ChatTimeline()
    chat.read(frame(first), wa)
    expect(chat.read(frame(first, mine), ig)).toEqual([])
    expect(chat.read(frame(first, mine), wa)).toEqual([])
    expect(chat.read(direct(first, mine), wa)).toEqual([])
  })

  it('never passes an unsent row to extraction, even as context, and can see it once sent', () => {
    const chat = new ChatTimeline()
    chat.read(frame(first), wa)
    const typing = { ...mine, editable: true }
    expect(chat.read(frame(first, typing), wa)).toEqual([])
    expect(chat.read(frame(first, typing, theirs), wa)[0]!.input).not.toContain(text)
    expect(chat.read(frame(first, theirs, mine), wa)[0]!.message.text).toBe(text)
  })
})

describe('suggestions use the real message as evidence', () => {
  it('overrides a wrong model speaker, ignores old quotes and removes invented names', () => {
    const chat = new ChatTimeline()
    chat.read(frame(first), wa)
    const [one, two] = chat.read(frame(first, mine, theirs), wa)
    const found = appDrafts(one!, [draft('Can you send the design?'), draft(text)])
    expect(found).toMatchObject([{ source: 'whatsapp', direction: 'mine', person: 'Ira' }])
    expect(madeIn(found[0]!)).toBe('WhatsApp')
    expect(appDrafts(two!, [{ ...draft(reply), direction: 'mine' }])).toMatchObject([{ direction: 'waiting', person: 'Ira' }])
  })

  it('does not take a request as a promise, but does take the answer to it', () => {
    const suggest = (body: string, who: string): Found[] => {
      const chat = new ChatTimeline()
      chat.read(frame(first), wa)
      return appDrafts(chat.read(frame(first, row('n', body, who)), wa)[0]!, [draft(body)])
    }
    for (const s of ['Tum kal file bhej dena', 'Please send the design tomorrow', 'Can you send it tomorrow?', 'Bhai report bhej do na']) expect([s, suggest(s, 'Ira:')]).toEqual([s, []])
    for (const s of ['Haan main kal bhej dunga', 'Ok kal bhej dena, main bhi bhej dungi', 'I will send the design tomorrow']) expect([s, suggest(s, 'Ira:').length]).toEqual([s, 1])
  })

  it('takes the name from the top of the chat when the messages show none', () => {
    const suggest = (chat: string, ...before: Row[]): Found => {
      const t = new ChatTimeline()
      t.read({ ...frame(...before), chat }, wa)
      return appDrafts(t.read({ ...frame(...before, mine), chat }, wa)[0]!, [draft(text)])[0]!
    }
    const old = row('0', 'Fine kete delu bhai', 'You:')
    expect(suggest('Meera', old)).toMatchObject({ person: 'Meera', place: 'WhatsApp', direction: 'mine' })
    expect(suggest('Ira', first)).toMatchObject({ person: 'Ira', place: 'WhatsApp' })
    expect(suggest('Hostel Room 4', first)).toMatchObject({ person: 'Ira', place: 'WhatsApp · Hostel Room 4' })
    for (const s of ['online', 'typing…', 'last seen today at 1:20 am', '']) expect([s, suggest(s, old).person]).toEqual([s, ''])
  })

  it('names the other person only when one person wrote just before', () => {
    const chat = new ChatTimeline()
    chat.read(frame(first), wa)
    expect(chat.read(frame(first, mine), wa)[0]!.partner).toBe('Ira')
    const group = new ChatTimeline()
    group.read(frame(first, row('g', 'Me too please, thanks', 'Ravi:')), wa)
    expect(group.read(frame(first, row('g', 'Me too please, thanks', 'Ravi:'), mine), wa)[0]!.partner).toBe('')
  })

  it('requires a choice for an unclear sender and leaves the name blank', () => {
    const chat = new ChatTimeline()
    chat.read(direct(first), ig)
    const [candidate] = chat.read(direct(first, row('2', text, '', .66)), ig)
    const [found] = appDrafts(candidate!, [draft(text)])
    expect(found).toMatchObject({ app: 'Instagram', needsDirection: true, person: '' })
    const store = new Store(':memory:')
    try {
      expect(store.add(found!)).toBe(false)
      expect(store.list()).toEqual([])
    } finally { store.close() }
  })

  it('keeps only confirmed task fields, never the original quote or context, in SQLite', () => {
    const store = new Store(':memory:')
    try {
      for (const source of ['whatsapp', 'instagram'] as const) {
        const item = { ...draft(text), action: 'Send a ' + source + ' design', source, app: source, place: source }
        expect(store.add(item)).toBe(true)
        expect(store.add(item)).toBe(false)
      }
      expect(store.list()).toMatchObject([{ quote: '', context: '' }, { quote: '', context: '' }])
    } finally { store.close() }
  })
})

it.runIf(process.platform === 'win32')('loads the shipped Windows reader and accepts two disabled commands without reading a window', async () => {
  const reader = launchReader(resolve('resources/app-chats.ps1'))
  const limit = setTimeout(() => reader.kill(), 15_000)
  try {
    let output = ''
    reader.stdout.setEncoding('utf8')
    reader.stdout.on('data', (chunk) => { output += chunk })
    reader.stderr.resume()
    const closed = once(reader, 'close')
    reader.stdin.end('off\noff\n')
    expect((await closed)[0]).toBe(0)
    expect(output.trim().split(/\r?\n/)).toEqual(['{"ready":true}', 'null', 'null'])
  } finally {
    clearTimeout(limit)
    if (reader.exitCode === null) reader.kill()
  }
}, 20_000)

// Drive the real JSON-line protocol with pipes. No test reads a window or calls Sarvam.
function harness() {
  vi.useFakeTimers()
  const children: ChildProcessWithoutNullStreams[] = []
  const start = vi.fn(() => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn()
    }) as unknown as ChildProcessWithoutNullStreams
    children.push(child)
    return child
  })
  const result = JSON.stringify({ items: [{ quote: text, speaker: 'other_person', act: 'promise', action: 'Send design',
    person: 'Invented', deadline_words: '', due_date: '', due_time: '' }] })
  const complete = vi.fn(async (_system: string, _input: string) => result)
  const provider = vi.fn((_signal: AbortSignal) => complete)
  const found = vi.fn<(items: Found[]) => void>()
  const service = new AppChats('reader.ps1', provider, found, vi.fn(), start)
  const child = () => children.at(-1)!
  const emit = (value: unknown) => (child().stdout as PassThrough).write(JSON.stringify(value) + '\n')
  const ready = () => emit({ ready: true })
  const next = () => vi.advanceTimersByTimeAsync(2000)
  return { start, complete, provider, found, service, child, ready, emit, next, result }
}

describe('one hidden reader supervised by Saathi', () => {
  afterEach(() => vi.useRealTimers())

  it('waits for the reader to close before an update, including a reader already stopping', async () => {
    const h = harness()
    expect(await h.service.stopForUpdate()).toBe(true)
    h.service.configure(wa, true)
    const old = h.child()
    h.service.configure(ig, true)
    const stopped = vi.fn()
    const result = h.service.stopForUpdate().then(stopped)
    expect(h.child().kill).toHaveBeenCalledOnce()
    h.child().emit('close')
    await vi.advanceTimersByTimeAsync(1)
    expect(stopped).not.toHaveBeenCalled()
    old.emit('close')
    await result
    expect(stopped).toHaveBeenCalledWith(true)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(h.start).toHaveBeenCalledTimes(2)
  })

  it('skips installation instead of waiting forever on a stuck reader', async () => {
    const h = harness()
    h.service.configure(wa, true)
    const result = h.service.stopForUpdate()
    await vi.advanceTimersByTimeAsync(5000)
    expect(await result).toBe(false)
  })

  it('defaults to both switches off, sends only the enabled scope and stops when disabled or locked', () => {
    const h = harness()
    expect(h.service.status()).toEqual({ ...neither, error: '' })
    h.service.configure(neither, true)
    h.service.configure(wa, false)
    expect(h.start).not.toHaveBeenCalled()
    h.service.configure(wa, true)
    h.ready()
    const firstChild = h.child()
    expect((firstChild.stdin as PassThrough).read().toString()).toBe('whatsapp\n')
    h.service.configure(ig, true)
    expect(firstChild.kill).toHaveBeenCalledOnce()
    h.ready()
    expect((h.child().stdin as PassThrough).read().toString()).toBe('instagram\n')
    h.service.configure(ig, false)
    expect(h.child().kill).toHaveBeenCalledOnce()
    expect(h.complete).not.toHaveBeenCalled()
  })

  it('delivers only one eligible new message to extract and offers a card, without storage', async () => {
    const h = harness()
    h.service.configure(both, true)
    h.ready()
    expect((h.child().stdin as PassThrough).read().toString()).toBe('both\n')
    h.emit(frame(first))
    await h.next()
    const short = [row('s1', 'ok'), row('s2', '👍 👍 👍'), row('s3', 'tomorrow morning')]
    h.emit(frame(first, ...short))
    await h.next()
    expect(h.complete).not.toHaveBeenCalled()
    h.emit(frame(first, ...short, mine))
    await h.next()
    h.emit(frame(first, ...short, mine))
    await h.next()
    expect(h.complete).toHaveBeenCalledOnce()
    const input = JSON.parse(h.complete.mock.calls[0]![1]) as { text: string }
    expect(input.text.split('\n')).toHaveLength(4)
    expect(input.text.endsWith('You: ' + text)).toBe(true)
    expect(h.found).toHaveBeenCalledWith([expect.objectContaining({ source: 'whatsapp', direction: 'mine', person: '' })])
    expect(h.found).toHaveBeenCalledOnce()
    h.service.stop()
    expect(h.child().kill).toHaveBeenCalledOnce()
  })

  it('cancels outstanding extraction and discards a late response after a switch is turned off', async () => {
    const h = harness()
    let finish!: (value: string) => void
    h.complete.mockImplementation(() => new Promise<string>((resolve) => { finish = resolve }))
    h.service.configure(wa, true)
    h.ready()
    h.emit(frame(first))
    await h.next()
    h.emit(frame(first, mine))
    await h.next()
    const signal = h.provider.mock.calls[0]![0]
    expect(signal.aborted).toBe(false)
    h.service.configure(neither, true)
    expect(signal.aborted).toBe(true)
    finish(h.result)
    await h.next()
    expect(h.found).not.toHaveBeenCalled()
    expect(h.start).toHaveBeenCalledOnce()
  })

  it('asks once more after a malformed model reply, and never twice', async () => {
    const h = harness()
    h.complete.mockResolvedValue('malformed')
    h.service.configure(wa, true)
    h.ready()
    h.emit(frame(first))
    await h.next()
    h.emit(frame(first, mine))
    await h.next()
    h.emit(frame(first, mine))
    await h.next()
    expect(h.complete).toHaveBeenCalledTimes(2)
    expect(h.found).not.toHaveBeenCalled()
    h.service.stop()
  })

  it('kills a read at five seconds, re-baselines on restart and cancels restart on quit', async () => {
    const h = harness()
    h.service.configure(wa, true)
    h.ready()
    h.emit(frame(first))
    await h.next()
    await vi.advanceTimersByTimeAsync(4999)
    expect(h.child().kill).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(h.child().kill).toHaveBeenCalledOnce()
    await h.next()
    h.ready()
    h.emit(frame(first, mine))
    await h.next()
    expect(h.complete).not.toHaveBeenCalled()
    h.child().emit('exit', 1)
    h.service.stop()
    await h.next()
    expect(h.start).toHaveBeenCalledTimes(2)
  })

  it('finds a message that was sent while the chat was still scrolling', async () => {
    const h = harness()
    h.service.configure(wa, true)
    h.ready()
    h.emit(frame(first))
    await h.next()
    h.emit('scrolled')
    await h.next()
    h.emit(frame(first, mine))
    await h.next()
    expect(h.found).toHaveBeenCalledOnce()
    h.service.stop()
  })

  it('keeps all four apps enabled and routes private Discord promises to the review queue', async () => {
    const h = harness()
    h.service.configure({ ...both, linkedin: true, discord: true }, true)
    h.ready()
    expect((h.child().stdin as PassThrough).read().toString()).toBe('linkedin+whatsapp+instagram+discord\n')
    const one = { ...first, role: 'ListItem', parts: [first.parts[1]!] }
    const two = { ...mine, role: 'ListItem', parts: [mine.parts[1]!], discordHeader: true, discordButton: 'Ari' }
    const dm = { ...frame(), app: 'discord', address: 'https://discord.com/channels/@me/34' }
    h.emit({ ...dm, rows: [one] })
    await h.next()
    h.emit({ ...dm, rows: [one, two] })
    await h.next()
    expect(h.found).toHaveBeenCalledWith([expect.objectContaining({ source: 'discord', discordAuthor: 'Ari', needsDirection: true })])
    h.service.stop()
  })

  it('does not call Sarvam for an unknown server author and warns after 20 seconds', async () => {
    const h = harness()
    h.service.configure({ ...neither, discord: true }, true)
    h.ready()
    expect((h.child().stdin as PassThrough).read().toString()).toBe('discord\n')
    const one = { ...first, role: 'ListItem', parts: [first.parts[1]!] }
    const two = { ...mine, role: 'ListItem', parts: [mine.parts[1]!], discordHeader: true, discordButton: 'Ari' }
    const server = { ...frame(), app: 'discord', address: 'https://discord.com/channels/12/34' }
    h.emit({ ...server, rows: [one] })
    await h.next()
    h.emit({ ...server, rows: [one, two] })
    await h.next()
    for (let i = 0; i <= 10; i++) { h.emit('discord-unread:34'); await h.next() }
    expect(h.service.status().error).toBe('Discord is open, but Saathi cannot read this chat')
    expect(h.complete).not.toHaveBeenCalled()
    h.service.stop()
  })

  it('requests only LinkedIn and warns after 20 seconds in the same unreadable chat', async () => {
    const h = harness()
    h.service.configure({ ...neither, linkedin: true }, true)
    h.ready()
    expect((h.child().stdin as PassThrough).read().toString()).toBe('linkedin\n')
    for (let i = 0; i < 6; i++) { h.emit('linkedin-unread:1'); await h.next() }
    for (let i = 0; i < 10; i++) { h.emit('linkedin-unread:2'); await h.next() }
    expect(h.service.status().error).toBe('')
    h.emit('linkedin-unread:2')
    expect(h.service.status().error).toBe('LinkedIn is open, but Saathi cannot read this chat')
    expect(h.complete).not.toHaveBeenCalled()
    h.service.stop()
  })

  it('says so when a chat is open for 20 seconds and nothing in it can be read', async () => {
    const h = harness()
    h.service.configure(both, true)
    h.ready()
    for (let i = 0; i < 9; i++) { h.emit('whatsapp-unread'); await h.next() }
    expect(h.service.status().error).toBe('')
    for (let i = 0; i < 3; i++) { h.emit('whatsapp-unread'); await h.next() }
    expect(h.service.status().error).toBe('WhatsApp is open, but Saathi cannot read this chat')
    h.emit(frame(first))
    await h.next()
    expect(h.service.status().error).toBe('')
    expect(h.complete).not.toHaveBeenCalled()
    h.service.stop()
  })

  it('keeps reading after slow moments spread over a day', async () => {
    const h = harness()
    h.service.configure(wa, true)
    for (let slow = 0; slow < 8; slow++) {
      h.child().emit('exit', 1)
      await h.next()
      h.ready()
      for (let i = 0; i < 33; i++) { h.emit(null); await h.next() }
    }
    expect(h.start).toHaveBeenCalledTimes(9)
    expect(h.service.status().error).toBe('')
    h.service.stop()
  })

  it('asks once more about the new message alone when only older ones were answered', async () => {
    const h = harness()
    const answer = (quote: string) => JSON.stringify({ items: [{ quote, speaker: 'user', act: 'promise', action: 'Call', person: '', deadline_words: '', due_date: '', due_time: '' }] })
    h.complete.mockResolvedValueOnce(answer(text)).mockResolvedValueOnce(answer(reply))
    h.service.configure(wa, true)
    h.ready()
    h.emit(frame(first, mine))
    await h.next()
    h.emit(frame(first, mine, row('3', reply, 'You:')))
    await h.next()
    expect(h.complete).toHaveBeenCalledTimes(2)
    expect(h.complete.mock.calls[1]![1]).not.toContain(text)
    expect(h.found).toHaveBeenCalledOnce()
    h.service.stop()
  })

  it('finds a message that was sent while the page was unreadable for a moment', async () => {
    const h = harness()
    h.service.configure(wa, true)
    h.ready()
    h.emit(frame(first))
    await h.next()
    h.emit('whatsapp-unread')
    await h.next()
    h.emit(frame(first, mine))
    await h.next()
    expect(h.complete).toHaveBeenCalledOnce()
    h.service.stop()
  })

  it('restarts at most three times after a crash and gives a safe, app-specific error', async () => {
    const h = harness()
    h.service.configure(wa, true)
    for (let attempt = 0; attempt <= 3; attempt++) {
      const child = h.child()
      child.emit('error', new Error('Private process detail'))
      child.emit('exit', 1)
      await h.next()
    }
    await vi.advanceTimersByTimeAsync(60000)
    expect(h.start).toHaveBeenCalledTimes(4)
    expect(h.service.status().error).toBe('Could not read WhatsApp now')
    h.service.configure(wa, false)
    h.service.configure(wa, true)
    expect(h.start).toHaveBeenCalledTimes(4)
    h.service.configure(neither, true)
    expect(h.service.status().error).toBe('')
  })
})

it('keeps a promise when the app lost a space, and still drops one from an older line', () => {
  const message = { id: '1', text: 'I willsend you the passport copy tomorrow', sender: 'mine' as const, person: '' }
  const draft = (quote: string): Draft => ({ direction: 'mine', action: 'Send passport copy', person: '', dueAt: null, quote, context: '' })
  const candidate = { app: 'linkedin' as const, message, input: 'You: ' + message.text, partner: '', chat: 'Priya' }
  expect(appDrafts(candidate, [draft('I will send you the passport copy tomorrow')])).toHaveLength(1)
  expect(appDrafts(candidate, [draft('I will send you the certificate')])).toEqual([])
  expect(appDrafts({ ...candidate, message: { ...message, text: 'ok thanks' } }, [draft('I')])).toEqual([])
})

describe('chats in a browser', () => {
  const source = readFileSync(resolve('resources/app-chats.ps1'), 'utf8')
  const address = (name: string): RegExp => {
    const found = new RegExp(name + '[\\s\\S]*?@"\\\\A(.+?)\\\\z"').exec(source)
    return new RegExp('^' + found![1]! + '$')
  }
  it('reads only the exact WhatsApp and Discord pages', () => {
    const wa = address('static bool WhatsAppWeb')
    for (const ok of ['https://web.whatsapp.com/', 'https://web.whatsapp.com/?lang=en']) expect(ok).toMatch(wa)
    for (const bad of ['http://web.whatsapp.com/', 'https://web.whatsapp.com.example.com/', 'https://www.whatsapp.com/', 'https://example.com/?u=https://web.whatsapp.com/', 'https://web.whatsapp.com@example.com/', 'https://web.whatsapp.com'])
      expect(bad).not.toMatch(wa)
    const discord = address('static string DiscordAddress')
    expect('https://discord.com/channels/@me/123').toMatch(discord)
    for (const bad of ['https://discord.com.example.com/channels/@me/123', 'https://discord.com/channels/@me', 'https://discord.com/login']) expect(bad).not.toMatch(discord)
  })
  it('names the browsers it knows, and no others', () => {
    expect(/static bool IsBrowser.*/.exec(source)![0].match(/"[a-z]+"/g)).toEqual(['"chrome"', '"msedge"', '"brave"'])
  })
  it('sends the wider permission only for apps where the user gave it', () => {
    const h = harness()
    const asked = (): string => (h.child().stdin as PassThrough).read().toString()
    h.service.configure({ whatsapp: true, instagram: false, discord: true, browser: [] }, true)
    h.ready()
    expect(asked()).toBe('whatsapp+discord\n')
    // The same switches with a new yes start a fresh reader. An app that is off is never named.
    h.service.configure({ whatsapp: true, instagram: false, discord: true, browser: ['whatsapp', 'linkedin'] }, true)
    h.ready()
    expect(asked()).toBe('whatsapp+discord+browser-whatsapp\n')
    h.service.stop()
    vi.useRealTimers()
  })
})
