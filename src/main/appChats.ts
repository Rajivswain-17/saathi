import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { appDrafts, appNames, ChatTimeline, isChat, messages, Snapshot, type Candidate, type Switches } from '../core/appChats'
import { extract, type Complete } from '../core/extract'
import type { AppChat, AppChatInfo, Found } from '../core/types'

const PERIOD = 2_000
const READ_LIMIT = 5_000
const UNREADABLE_AFTER = 20_000
const RESTARTS = 3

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

/** The child has no credentials or network work to do. No process output goes to the log. */
export class AppChats {
  private child?: ChildProcessWithoutNullStreams
  private timer?: NodeJS.Timeout
  private scope?: AbortController
  private timeline = new ChatTimeline()
  private retries = 0
  private error = ''
  private emptyChat?: { id: string; since: number }
  private unreadable = new Set<AppChat>()
  private enabled: Switches = { whatsapp: false, instagram: false }

  constructor(
    private path: string,
    private complete: (signal: AbortSignal) => Complete,
    private found: (drafts: Found[]) => void,
    private changed: () => void,
    private start = launchReader
  ) {}

  status(): AppChatInfo {
    const warning = [...this.unreadable].map((app) => appNames[app] + ' is open, but Saathi cannot read this chat')
    return { ...this.enabled, error: this.error || warning.join('. ') }
  }

  configure(enabled: Switches, active: boolean): void {
    const switched = enabled.whatsapp !== this.enabled.whatsapp || enabled.instagram !== this.enabled.instagram
    this.stop()
    this.enabled = enabled
    if (switched) {
      for (const app of this.unreadable) if (!enabled[app]) this.unreadable.delete(app)
      this.retries = 0
      this.report('')
    }
    if (!active || (!enabled.whatsapp && !enabled.instagram) || this.retries > RESTARTS) return
    this.scope = new AbortController()
    this.open()
  }

  private report(message: string): void {
    if (this.error === message) return
    this.error = message
    this.changed()
  }

  // Count only consecutive reads of the same eligible chat. Keep a raised warning
  // when focus moves to Connections, until the app reads a row or the user turns it off.
  private observe(frame: Snapshot | null): void {
    if (!frame || !this.enabled[frame.app] || !isChat(frame) || !frame.atEnd) {
      this.emptyChat = undefined
      return
    }
    const { app, address, thread } = frame
    if (messages(frame).length) {
      this.emptyChat = undefined
      if (this.unreadable.delete(app)) this.changed()
      this.report('')
      return
    }
    const id = [app, address, thread].join('|')
    if (this.emptyChat?.id !== id) this.emptyChat = { id, since: Date.now() }
    if (Date.now() - this.emptyChat.since >= UNREADABLE_AFTER && !this.unreadable.has(app)) {
      this.unreadable.add(app)
      this.report('')
      this.changed()
    }
  }

  private closeChild(): void {
    clearTimeout(this.timer)
    this.emptyChat = undefined
    this.timeline.leave()
    const child = this.child
    this.child = undefined
    child?.kill()
  }

  stop(): void {
    this.scope?.abort()
    this.scope = undefined
    this.closeChild()
  }

  private failed(): void {
    this.closeChild()
    if (++this.retries <= RESTARTS) {
      this.timer = setTimeout(() => this.open(), PERIOD)
    } else {
      const { whatsapp, instagram } = this.enabled
      this.report([whatsapp && 'Could not read WhatsApp now', instagram && 'Could not read Instagram now'].filter(Boolean).join('. '))
    }
  }

  private open(): void {
    if (!this.scope) return
    let child: ChildProcessWithoutNullStreams
    try { child = this.start(this.path) } catch { return this.failed() }
    this.child = child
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
    const { whatsapp, instagram } = this.enabled
    const command = whatsapp && instagram ? 'both' : whatsapp ? 'whatsapp' : 'instagram'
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
      try {
        const frame: unknown = JSON.parse(line)
        if (frame === 'whatsapp' || frame === 'instagram') {
          this.timeline.leave()
          this.emptyChat = undefined
          if (this.enabled[frame]) this.report('Could not read ' + appNames[frame] + ' now')
        } else {
          const snapshot = frame === null ? null : Snapshot.parse(frame)
          this.observe(snapshot)
          const fresh = this.timeline.read(snapshot, this.enabled)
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
        const drafts = await extract(candidate.input, this.complete(signal), now, [], true)
        if (signal.aborted) break
        const current = appDrafts(candidate, drafts)
        if (current.length) this.found(current)
      } catch {
        // Neither the provider error nor its payload is safe to print.
        if (!signal.aborted) this.report('Could not check this message with Sarvam.')
      }
    }
  }
}
