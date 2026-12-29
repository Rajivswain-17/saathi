import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { appDrafts, appNames, ChatTimeline, linkedInShape, lookAgain, messages, Snapshot, type Candidate, type Switches } from '../core/appChats'
import { extract, type Complete } from '../core/extract'
import type { AppChatInfo, Found } from '../core/types'

const PERIOD = 2_000
const READ_LIMIT = 5_000
const RESTARTS = 3
/** After this long without a failure, earlier failures no longer count. */
const STABLE_MS = 60_000
/** An open chat without one readable message for this long is a problem, not an empty moment. */
const UNREAD_MS = 20_000

export function launchReader(path: string): ChildProcessWithoutNullStreams {
  const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  // Do not inherit Sarvam or other credentials from the app's environment.
  const env: NodeJS.ProcessEnv = {}
  for (const name of ['SystemRoot', 'SystemDrive', 'windir', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'COMSPEC']) {
    env[name] = process.env[name]
  }
  return spawn(exe, ['-Mta', '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', path],
    { env, windowsHide: true, stdio: 'pipe' })
}

/** For testing on a laptop: SAATHI_CHAT_LOG=1 prints what the reader sees. Only kinds and counts, never words or names. */
const LOG = process.env.SAATHI_CHAT_LOG === '1'

/** The child has no credentials or network work to do. No process output goes to the log. */
export class AppChats {
  private child?: ChildProcessWithoutNullStreams
  /** A replaced reader can still be releasing the script file. */
  private readers = new Set<ChildProcessWithoutNullStreams>()
  private timer?: NodeJS.Timeout
  private scope?: AbortController
  private timeline = new ChatTimeline()
  private retries = 0
  private stable = 0
  private error = ''
  private unreadSince = 0
  private unreadChat = ''
  private enabled: Switches = { whatsapp: false, instagram: false }

  constructor(
    private path: string,
    private complete: (signal: AbortSignal) => Complete,
    private found: (drafts: Found[]) => void,
    private changed: () => void,
    private start = launchReader,
    private names: () => string[] = () => [],
    private discordName: () => string = () => ''
  ) {}

  status(): AppChatInfo {
    return { ...this.enabled, error: this.error }
  }

  configure(enabled: Switches, active: boolean): void {
    const switched = enabled.whatsapp !== this.enabled.whatsapp || enabled.instagram !== this.enabled.instagram || !!enabled.linkedin !== !!this.enabled.linkedin || !!enabled.discord !== !!this.enabled.discord
      || (enabled.browser ?? []).join() !== (this.enabled.browser ?? []).join()
    this.stop()
    this.enabled = enabled
    if (switched) {
      this.retries = 0
      this.report('')
    }
    if (!active || (!enabled.whatsapp && !enabled.instagram && !enabled.linkedin && !enabled.discord) || this.retries > RESTARTS) return
    this.scope = new AbortController()
    this.open()
  }

  private lastNotes: string[] = []
  private note(message: string): void {
    if (!LOG || this.lastNotes.includes(message)) return
    this.lastNotes = [message, ...this.lastNotes].slice(0, 2)
    console.log(new Date().toTimeString().slice(0, 8), 'chat:', message)
  }

  private report(message: string): void {
    if (this.error === message) return
    this.error = message
    this.changed()
  }

  private closeChild(): void {
    clearTimeout(this.timer)
    this.timeline.leave()
    this.unreadSince = 0
    const child = this.child
    this.child = undefined
    child?.kill()
  }

  stop(): void {
    this.scope?.abort()
    this.scope = undefined
    this.closeChild()
  }

  async stopForUpdate(): Promise<boolean> {
    this.stop()
    if (!this.readers.size) return true
    return new Promise((resolve) => {
      const closed = (): void => {
        if (this.readers.size) return
        clearTimeout(limit)
        resolve(true)
      }
      const limit = setTimeout(() => {
        for (const child of this.readers) child.off('close', closed)
        resolve(false)
      }, READ_LIMIT)
      for (const child of this.readers) child.once('close', closed)
    })
  }

  private failed(): void {
    this.note(`reader stopped, restart ${this.retries + 1} of ${RESTARTS}`)
    this.closeChild()
    this.stable = 0
    if (++this.retries <= RESTARTS) {
      this.timer = setTimeout(() => this.open(), PERIOD)
    } else {
      const { whatsapp, instagram, linkedin } = this.enabled
      this.report([whatsapp && 'Could not read WhatsApp now', instagram && 'Could not read Instagram now', linkedin && 'Could not read LinkedIn now', this.enabled.discord && 'Could not read Discord now'].filter(Boolean).join('. '))
    }
  }

  private open(): void {
    if (!this.scope) return
    let child: ChildProcessWithoutNullStreams
    try { child = this.start(this.path) } catch { return this.failed() }
    this.child = child
    this.readers.add(child)
    child.once('close', () => this.readers.delete(child))
    const fail = (): void => { if (this.child === child) this.failed() }
    child.once('error', fail)
    child.once('exit', fail)
    child.stdin.on('error', fail)
    child.stdout.on('error', fail)
    child.stderr.on('error', fail)
    child.stderr.resume()
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    lines.on('error', fail)
    lines.once('close', fail)
    const { whatsapp, instagram, linkedin } = this.enabled
    const previous = linkedin ? ['linkedin', whatsapp && 'whatsapp', instagram && 'instagram'].filter(Boolean).join('+')
      : whatsapp && instagram ? 'both' : whatsapp ? 'whatsapp' : instagram ? 'instagram' : ''
    const browser = (this.enabled.browser ?? []).filter((app) => this.enabled[app]).map((app) => 'browser-' + app)
    const command = [previous, this.enabled.discord && 'discord', ...browser].filter(Boolean).join('+')
    let began: number | undefined
    let reading = false
    const poll = (): void => {
      if (this.child !== child) return
      began = Date.now()
      reading = true
      this.timer = setTimeout(fail, READ_LIMIT)
      child.stdin.write(command + '\n')
    }
    // Loading the UIA assemblies is separate from the five-second limit on each read.
    this.timer = setTimeout(fail, 15_000)
    lines.on('line', (line) => {
      if (this.child !== child) return
      clearTimeout(this.timer)
      if (began === undefined && line === '{"ready":true}') return poll()
      if (!reading || began === undefined || Date.now() - began >= READ_LIMIT || line.length > 1_000_000) return fail()
      reading = false
      const took = Date.now() - began
      // A reader that works well again gets its restarts back. A slow moment earlier today must not stop it for good.
      if (this.retries && Date.now() - (this.stable ||= Date.now()) >= STABLE_MS) this.retries = 0
      try {
        const frame: unknown = JSON.parse(line)
        if (typeof frame === 'string') this.note(frame.replace(/:.*/, '') + (took > 2000 ? ' slow' : ''))
        const li = typeof frame === 'string' && /^linkedin-unread:[\d.:-]{1,256}$/.test(frame)
        const discord = typeof frame === 'string' && /^discord-unread:\d{1,24}$/.test(frame)
        const empty = frame && typeof frame === 'object' && 'app' in frame && frame.app === 'discord'
          ? Snapshot.parse(frame) : null
        const key = empty && !messages(empty).length ? 'discord-unread:' + empty.address : frame
        const unread = discord || key !== frame ? 'discord' : li ? 'linkedin' : frame === 'whatsapp-unread' ? 'whatsapp' : frame === 'instagram-unread' ? 'instagram' : null
        if (unread) {
          // The page can be unreadable for a moment while a message is being sent. The place in the chat is kept,
          // as after a quick look at another window.
          this.timeline.read(null, this.enabled)
          if (this.unreadChat !== key || !this.unreadSince) this.unreadSince = Date.now()
          this.unreadChat = String(key)
          if (this.enabled[unread] && Date.now() - this.unreadSince >= UNREAD_MS) this.report(appNames[unread] + ' is open, but Saathi cannot read this chat')
        } else if (frame === 'scrolled') {
          // The place in the chat is kept. Messages below it are found when the chat is at its end again.
          this.unreadSince = 0
        } else if (frame === 'whatsapp' || frame === 'instagram' || frame === 'linkedin' || frame === 'discord') {
          this.timeline.leave()
          if (this.enabled[frame]) this.report('Could not read ' + appNames[frame] + ' now')
        } else {
          const snapshot = frame === null ? null : empty ?? Snapshot.parse(frame)
          this.unreadSince = 0
          if (snapshot && this.enabled[snapshot.app]) this.report('')
          const names = snapshot?.app === 'linkedin' || snapshot?.app === 'discord' ? this.names() : []
          const fresh = this.timeline.read(snapshot, this.enabled, Date.now(), names, snapshot?.app === 'discord' ? this.discordName() : '')
          if (LOG && snapshot) {
            const seen = messages(snapshot, names, snapshot.app === 'discord' ? this.discordName() : '')
            const count = (s: string): number => seen.filter((m) => m.sender === s).length
            this.note(`${snapshot.app} rows ${snapshot.rows.length} read ${seen.length} (mine ${count('mine')}, other ${count('waiting')}, unclear ${count('unknown')}) title ${snapshot.chat ? 'yes' : 'no'}${snapshot.look ? ' (' + snapshot.look + ')' : ''} names ${names.filter((n) => n.trim()).length} new ${fresh.length}${took > 2000 ? ' slow' : ''}`)
            if (snapshot.app === 'linkedin') this.note('last rows: ' + snapshot.rows.slice(-3).map((row) => '[' + linkedInShape(row, names, snapshot.chat) + ']').join(' '))
          } else if (LOG) this.note('no chat in front')
          if (fresh.length && this.scope) void this.analyse(fresh, this.scope.signal)
        }
      } catch { return fail() }
      this.timer = setTimeout(poll, Math.max(0, PERIOD - (Date.now() - began)))
    })
  }

  private async analyse(fresh: Candidate[], signal: AbortSignal): Promise<void> {
    const now = new Date()
    for (const candidate of fresh) {
      if (signal.aborted) break
      try {
        let drafts = await extract(candidate.input, this.complete(signal), now, [], true)
        if (signal.aborted) break
        let current = appDrafts(candidate, drafts)
        const alone = lookAgain(candidate, drafts, current)
        if (alone) {
          this.note('only older messages were answered, asking again about the new one')
          drafts = await extract(alone, this.complete(signal), now, [], true)
          if (signal.aborted) break
          current = appDrafts(candidate, drafts)
        }
        this.note(`checked a new message: ${drafts.length} found, ${current.length} for a card`)
        if (current.length) this.found(current)
      } catch {
        // Neither the provider error nor its payload is safe to print.
        if (!signal.aborted) this.report('Could not check this message with Sarvam.')
      }
    }
  }
}
