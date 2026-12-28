import { once } from 'node:events'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { appDrafts, ChatTimeline, messages, Snapshot } from '../src/core/appChats'
import { launchReader } from '../src/main/appChats'

// The fixture hosts a hidden synthetic UI Automation provider. The reader only
// receives that provider's document, never the real foreground window.
describe.runIf(process.platform === 'win32')('Windows chat layouts', () => {
  let data: Record<string, unknown>
  const snapshot = (key: string): Snapshot => Snapshot.parse(data[key])
  beforeAll(async () => {
    const child = launchReader(resolve('tests/app-chat-windows.ps1'))
    const limit = setTimeout(() => child.kill(), 25_000)
    try {
      let output = ''
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => { output += chunk })
      child.stderr.resume()
      const done = once(child, 'close')
      child.stdin.end()
      expect((await done)[0]).toBe(0)
      data = JSON.parse(output)
    } finally {
      clearTimeout(limit)
      if (child.exitCode === null) child.kill()
    }
  }, 30_000)

  it('reads the WhatsApp DataItem under three Groups and the You: sibling, without a list', () => {
    expect(data.wa).not.toBeNull()
    const frame = snapshot('wa')
    expect(messages(frame)).toMatchObject([
      { text: 'I will send the design tomorrow', sender: 'mine', person: '' },
      { text: 'I will call you on Friday', sender: 'mine', person: '' }
    ])
    const chat = new ChatTimeline()
    const enabled = { whatsapp: true, instagram: false }
    expect(chat.read({ ...frame, rows: frame.rows.slice(0, 1) }, enabled)).toEqual([])
    expect(chat.read(frame, enabled)).toMatchObject([{ message: { text: 'I will call you on Friday' } }])
    expect(chat.read(frame, enabled)).toEqual([])
  })

  it('uses only matching Instagram groups in the eight-group chain and handles long bubbles', () => {
    expect(data.ig).not.toBeNull()
    const frame = snapshot('ig')
    expect(messages(frame)).toMatchObject([
      { sender: 'mine', text: 'I will forward the final version of the budget sheet tomorrow' },
      { sender: 'waiting', text: 'I will share all the proposed changes with you on Monday' },
      { sender: 'unknown', person: '' }
    ])
    const chat = new ChatTimeline()
    const enabled = { whatsapp: false, instagram: true }
    chat.read({ ...frame, rows: frame.rows.slice(0, 2) }, enabled)
    const [ambiguous] = chat.read(frame, enabled)
    expect(appDrafts(ambiguous!, [{ direction: 'mine', person: 'Nila', quote: 'I will call you tomorrow morning',
      action: 'Call', dueAt: null, context: '' }])).toMatchObject([{ needsDirection: true, person: '' }])
  })

  it('never requests names or values from the composer, its siblings, inline edits, or overlays', () => {
    expect(data.edited).toBe(false)
  })

  it('never reads previews inside the 4–28% sidebar, embedded pages or a lookalike website', () => {
    expect(data.other).toBe(false)
    expect(data.title).toBe(false)
    expect(data.wrongSite).toBeNull()
    expect(data.closed).toBeNull()
  })

  it('uses the nearest scrolling area, and ignores rows outside its viewport', () => {
    expect(data.outer).not.toBeNull()
    expect(messages(snapshot('outer'))).toHaveLength(2)
    expect(snapshot('outer').atEnd).toBe(true)
    expect(data.outside).toBe(false)
    expect(data.scroll === null || !snapshot('scroll').atEnd).toBe(true)
  })

  it('supports the page viewport without a scroll parent and keeps the existing grid path', () => {
    expect(data.page).not.toBeNull()
    expect(messages(snapshot('page'))).toHaveLength(2)
    expect(messages(snapshot('igPage')).map(m => m.sender)).toEqual(['mine', 'waiting', 'unknown'])
    expect(messages(snapshot('grid'))).toMatchObject([{ text: 'I will call you on Friday' }])
  })

  it('distinguishes an unreadable open chat from the chat list alone', () => {
    expect(data.empty).toMatchObject({ app: 'whatsapp', rows: [] })
    expect(data.closed).toBeNull()
  })
})
