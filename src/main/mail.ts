import { dialog, shell } from 'electron'
import { readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { basename } from 'node:path'
import { z } from 'zod'
import { changeMail, fileWords, followUpText, mailRequest, writeMail } from '../core/compose'
import type { MailFacts, MailRequest } from '../core/compose'
import { friendlyError, plain } from '../core/extract'
import { fileType, findFiles, MAX_FILE } from '../core/files'
import { checkContent, FAILED, localCheck, supported } from '../core/checkFile'
import type { FoundFile } from '../core/files'
import { finishLogin, Gmail, GmailError, parseClient, startLogin } from '../core/gmail'
import type { GoogleClient } from '../core/gmail'
import type { DraftId, Email } from '../core/gmail'
import type { Store } from '../core/store'
import type { CardState, Commitment, MailInfo, MailText, MailView, Step } from '../core/types'
import { deleteSecret, loadSecret, saveSecret } from './secrets'

/** Put in by electron.vite.config.ts. Empty when Saathi was built without a Google file. */
declare const __GOOGLE_CLIENT__: string
// Tests import this file without the build step.
const builtIn = typeof __GOOGLE_CLIENT__ === 'string' && __GOOGLE_CLIENT__ ? (JSON.parse(__GOOGLE_CLIENT__) as GoogleClient) : null

const Saved = z.object({ client: z.object({ id: z.string(), secret: z.string() }), refresh: z.string(), address: z.string() })
const ADDRESS = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\.]{2,}$/

interface Current {
  view: MailView
  facts: MailFacts
  files: FoundFile[]
  file: FoundFile | null
  promiseId: string | null
  /** The Gmail draft from an earlier try, so a second try cannot make a second email. */
  draftId: string | null
  /** What the promise is to send. Sending without it needs a second click. */
  expects: string
  warned: boolean
}

const page = (title: string, text: string): string =>
  `<!doctype html><meta charset="utf-8"><title>Saathi</title><body style="font:18px system-ui;background:#f7f3ea;color:#181a1f;display:grid;place-content:center;height:90vh;text-align:center"><h1>${title}</h1><p>${text}</p>`

export class MailService {
  private gmail: Gmail | null = null
  private info: Pick<MailInfo, 'state' | 'address' | 'message'> = { state: 'off', address: '', message: '' }
  private now: Current | null = null
  // Revisions must also differ across cards, even if two promises have the same person.
  private revision = 0

  get isFollowUp(): boolean {
    return this.now?.view.followUp === true
  }
  private cancelLogin: (() => void) | null = null
  /** True from the click on Send until Gmail has answered. */
  sending = false

  constructor(
    private store: Store,
    private show: (state: CardState) => void,
    private sender: () => string,
    private changed: () => void
  ) {
    try {
      const raw = loadSecret('gmail')
      if (raw) this.use(Saved.parse(JSON.parse(raw)))
    } catch {
      this.info = { state: 'error', address: '', message: 'Gmail needs to be connected again.' }
    }
  }

  private use(s: z.infer<typeof Saved>): void {
    this.gmail = new Gmail(s.client, s.refresh)
    this.info = { state: 'on', address: s.address, message: '' }
  }

  // Settings

  get sentReader(): Gmail | null {
    return this.info.state === 'on' ? this.gmail : null
  }

  status(): MailInfo {
    return { ...this.info, oneClick: builtIn !== null, folders: this.folders(), resume: this.resume() ? basename(this.resume()) : '' }
  }

  private folders = (): string[] => JSON.parse(this.store.setting('files.folders') ?? '[]') as string[]
  private resume = (): string => this.store.setting('files.resume') ?? ''

  async addFolder(): Promise<void> {
    const r = await dialog.showOpenDialog({ title: 'Choose a folder Saathi may search', properties: ['openDirectory'] })
    const folder = r.filePaths[0]
    if (r.canceled || !folder) return
    this.store.setSetting('files.folders', JSON.stringify([...new Set([...this.folders(), folder])]))
    this.changed()
  }

  removeFolder(folder: string): void {
    this.store.setSetting('files.folders', JSON.stringify(this.folders().filter((f) => f !== folder)))
    this.changed()
  }

  async pickResume(): Promise<void> {
    const r = await dialog.showOpenDialog({ title: 'Choose your resume', properties: ['openFile'], filters: [{ name: 'Documents', extensions: ['pdf', 'doc', 'docx'] }] })
    if (r.canceled || !r.filePaths[0]) return
    this.store.setSetting('files.resume', r.filePaths[0])
    this.changed()
  }

  /** Lets the user sign in on Google's own page. Their own Google file is needed only when Saathi has none, or when they want it. */
  async connect(ownFile = false): Promise<void> {
    this.cancelLogin?.()
    try {
      const client = builtIn && !ownFile ? builtIn : await this.chooseClient()
      if (!client) return
      this.set({ state: 'connecting', address: '', message: 'Sign in to Google in your browser.' })
      const refresh = await this.login(client)
      const gmail = new Gmail(client, refresh)
      const saved = { client, refresh, address: await gmail.address() }
      saveSecret('gmail', JSON.stringify(saved))
      this.use(saved)
      this.changed()
    } catch (e) {
      const still = this.gmail && loadSecret('gmail') ? 'on' : 'error'
      this.set({ state: still, address: still === 'on' ? this.info.address : '', message: this.explain(e) })
    }
  }

  private async chooseClient(): Promise<GoogleClient | null> {
    const r = await dialog.showOpenDialog({ title: 'Choose the JSON file you downloaded from Google', properties: ['openFile'], filters: [{ name: 'Google client file', extensions: ['json'] }] })
    return r.canceled || !r.filePaths[0] ? null : parseClient(await readFile(r.filePaths[0], 'utf8'))
  }

  private login(client: Parameters<typeof finishLogin>[0]): Promise<string> {
    return new Promise((resolve, reject) => {
      let redirect = ''
      let login: ReturnType<typeof startLogin>
      const end = (result: () => void): void => {
        clearTimeout(timer)
        this.cancelLogin = null
        server.close()
        result()
      }
      // Only this computer can reach the address, and only Google knows the state.
      const server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', redirect)
        const reply = (status: number, title: string, text: string): void => void res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', connection: 'close' }).end(page(title, text))
        if (url.pathname !== '/' || url.searchParams.get('state') !== login.state) return reply(404, 'Not found', '')
        const code = url.searchParams.get('code')
        if (!code) {
          reply(200, 'Gmail was not connected', 'You can close this page.')
          return end(() => reject(new GmailError('You did not allow the connection.', 'login')))
        }
        reply(200, 'You are connected', 'Close this page and go back to Saathi.')
        end(() => finishLogin(client, code, login.verifier, redirect).then(resolve, reject))
      })
      const timer = setTimeout(() => end(() => reject(new GmailError('The sign-in took too long. Please try again.', 'login'))), 5 * 60_000)
      this.cancelLogin = () => end(() => reject(new GmailError('The sign-in was started again.', 'login')))
      server.on('error', (e) => end(() => reject(e)))
      server.listen(0, '127.0.0.1', () => {
        redirect = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
        login = startLogin(client, redirect)
        void shell.openExternal(login.url)
      })
    })
  }

  async disconnect(): Promise<void> {
    const old = this.gmail
    this.gmail = null
    deleteSecret('gmail')
    this.set({ state: 'off', address: '', message: '' })
    await old?.revoke()
  }

  private set(info: MailService['info']): void {
    this.info = info
    this.changed()
  }

  private explain(e: unknown): string {
    if (e instanceof GmailError) {
      if (e.kind === 'login' && this.info.state === 'on') this.set({ ...this.info, message: e.message })
      return e.message
    }
    if (e instanceof Error && (e.name === 'TimeoutError' || e instanceof TypeError)) return 'Could not reach Google. Check your internet connection.'
    return friendlyError(e)
  }

  // Writing

  /** Writes an email for a promise, or for the person the user named. Returns null when it is not clear what to write. */
  async write(key: string, promise: Commitment | null, said: string, still: () => boolean): Promise<MailView | null> {
    const followUp = promise?.direction === 'waiting'
    if (followUp && promise.status !== 'pending') return null
    const steps: Step[] = [{ label: 'Understanding what you want', state: 'now' }, { label: 'Finding the file', state: 'todo' }, { label: 'Writing the email', state: 'todo' }]
    const at = (n: number): void => {
      if (still()) this.show({ phase: 'working', text: '', title: 'Preparing your email', canCancel: true, steps: steps.map((s, i) => ({ ...s, state: i < n ? 'done' : i === n ? 'now' : 'todo' })) })
    }
    if (!followUp) at(0)
    const plainWish: MailRequest = { address: '', tone: 'normal', language: 'English', file: '', resume: false, person: '', note: '' }
    const wish = said && !followUp ? await mailRequest(key, said) : plainWish
    // A name alone does not say what to write.
    if (!still() || (!promise && !wish.note && !wish.file && !wish.resume)) return null

    // A reminder asks the other person for their work. Never look through the user's files.
    if (!followUp) at(1)
    const query = followUp ? '' : wish.file || (promise ? fileWords(promise.action, promise.person) : '')
    const wantsResume = wish.resume || /\b(?:resume|cv)\b/i.test(query)
    const files = followUp ? [] : await this.find(query, wantsResume)
    const file = files[0] ?? null
    if (!still()) return null

    if (!followUp) at(2)
    const person = promise?.person || wish.person
    const facts: MailFacts = { promise, person, sender: this.sender(), attachment: file?.name ?? '', tone: wish.tone, language: wish.language, note: wish.note }
    const text = followUp ? followUpText(promise, facts.sender) : await writeMail(key, facts)
    if (!still()) return null
    this.now = {
      facts, files, file, draftId: null, promiseId: promise?.id ?? null, warned: false,
      expects: query || (wantsResume ? 'resume' : ''),
      view: { rev: 0, followUp, to: wish.address || this.contact(person), person, ...text, file: null, choices: [], note: '', error: '', from: '', changed: '' }
    }
    this.describeFile(query || (wantsResume ? 'resume' : ''))
    return this.show_()
  }

  /**
   * Opens the draft a promise has in Gmail. A draft that was changed in Gmail is finished there, so
   * nothing the user wrote is replaced. Returns what to tell the user when it cannot be opened here.
   */
  async open(c: Commitment, still: () => boolean): Promise<string | null> {
    const d = c.draft
    if (!d) return 'This promise has no draft.'
    const followUp = c.direction === 'waiting'
    if (!this.gmail) return 'Connect Gmail in Connections first.'
    const there = await this.gmail.findDraft(d.id).catch((e: unknown) => { throw new Error(this.explain(e)) })
    if (!still()) return null
    if (!there) {
      this.store.setDraft(c.id, null)
      this.changed()
      if (followUp) return 'This draft is no longer in Gmail. Check your Sent folder before writing another reminder.'
      return 'This draft is no longer in Gmail. If you sent it there, mark the promise as done. If not, write the email again.'
    }
    if (there.message !== d.message) {
      void shell.openExternal(`https://mail.google.com/mail/?authuser=${encodeURIComponent(this.info.address)}#drafts`)
      if (followUp) return 'This reminder changed in Gmail. I opened it there for you. The promise stays open.'
      return 'You changed this draft in Gmail, so I opened Gmail. Please finish and send it there, then mark the promise as done.'
    }
    const path = followUp ? '' : d.file
    const s = path ? await stat(path).catch(() => null) : null
    if (!still()) return null
    const file = s?.isFile() ? { path, name: basename(path), size: s.size, changed: s.mtimeMs } : null
    const name = path ? basename(path) : ''
    this.now = {
      facts: { promise: c, person: c.person, sender: this.sender(), attachment: file?.name ?? '', tone: 'normal', language: 'English', note: '' },
      files: file ? [file] : [], file, draftId: d.id, promiseId: c.id, warned: false, expects: followUp ? '' : name || fileWords(c.action, c.person),
      view: { rev: 0, followUp, to: d.to, person: c.person, subject: d.subject, body: d.body, file: null, choices: [], note: '', error: '', from: '', changed: '' }
    }
    this.describeFile('')
    if (name && !file) this.now.view.note = `${name} is no longer there. Please choose the file again.`
    this.show_()
    return null
  }

  private async find(query: string, resume: boolean): Promise<FoundFile[]> {
    if (resume && this.resume()) {
      const s = await stat(this.resume()).catch(() => null)
      if (s?.isFile()) return [{ path: this.resume(), name: basename(this.resume()), size: s.size, changed: s.mtimeMs }]
    }
    return findFiles(this.folders(), resume ? 'resume' : query)
  }

  private checking?: { controller: AbortController; result: Promise<string> }

  get checkDocuments(): boolean {
    return this.store.setting('check.documents') === '1'
  }

  setCheckDocuments(on: boolean, rev?: number, visible = true): void {
    if (rev !== undefined && this.now?.view.rev !== rev) return
    this.store.setSetting('check.documents', on ? '1' : '0')
    this.cancelCheck()
    if (this.now?.file && !this.sending) {
      this.describeFile('')
      if (visible) this.show_()
    }
    this.changed()
  }

  private cancelCheck(): void {
    this.checking?.controller.abort()
    this.checking = undefined
  }

  private expected(m: Current): string {
    return m.facts.promise?.action || m.expects
  }

  async checkAttachment(rev: number): Promise<string> {
    const m = this.now
    if (!m?.file || m.view.rev !== rev || this.sending || m.view.followUp) return ''
    if (!this.checkDocuments || m.view.file?.content !== 'on') return m.view.file?.notice ?? ''
    if (!this.checking) {
      const controller = new AbortController()
      const result = checkContent(this.expected(m), m.file, loadSecret('sarvam'), controller)
      this.checking = { controller, result }
    }
    const job = this.checking
    const notice = await job.result.catch(() => FAILED)
    return this.checking === job && this.now === m && rev === m.view.rev ? notice : ''
  }

  async pickAttachment(rev: number): Promise<void> {
    const m = this.now
    if (!m || m.view.followUp || this.sending || m.view.rev !== rev) return
    const result = await dialog.showOpenDialog({ title: 'Choose another file', properties: ['openFile'] })
    const path = result.filePaths[0]
    if (!path || result.canceled) return
    const info = await stat(path).catch(() => null)
    if (this.now !== m || this.sending || m.view.rev !== rev) return
    if (!info?.isFile()) {
      m.view.error = 'Could not open this file. Please choose another.'
      this.show_()
      return
    }
    m.files = [{ path, name: basename(path), size: info.size, changed: info.mtimeMs }]
    m.view.error = ''
    this.choose(0)
  }

  private describeFile(looked: string): void {
    const m = this.now!
    m.view.choices = m.files.map((f, i) => ({ id: i, name: f.name, changed: f.changed }))
    this.cancelCheck()
    const pref = this.store.setting('check.documents')
    m.view.file = m.file ? {
      id: m.files.indexOf(m.file), name: m.file.name, size: m.file.size,
      notice: localCheck(this.expected(m), m.file),
      content: !supported(m.file) ? 'off' : pref === null ? 'ask' : this.checkDocuments ? 'on' : 'off'
    } : null
    m.view.note = m.file
      ? m.file.size > MAX_FILE ? 'This file is too big for Gmail. Remove it or choose another one.' : m.files.length > 1 ? `${m.files.length} files match. Please check that this is the right one.` : ''
      : !looked ? '' : this.folders().length ? `No file found for “${looked}”. You can say the file name, or send without a file.` : 'Choose a file here or add a search folder in Connections.'
  }

  private show_(): MailView {
    const m = this.now!
    m.view = { ...m.view, rev: ++this.revision, from: this.info.state === 'on' ? this.info.address : '' }
    this.show({ phase: 'email', text: '', mail: m.view })
    return m.view
  }

  private contact = (person: string): string => (person ? (this.store.setting(`contact.${plain(person)}`) ?? '') : '')

  /** Keeps what the user typed, so a spoken change builds on it. */
  edit(t: MailText): void {
    if (this.now && !this.sending) this.now.view = { ...this.now.view, to: t.to, subject: t.subject, body: t.body }
  }

  /** Shows the email again after something else used the card. */
  reopen(): boolean {
    if (!this.now) return false
    this.show_()
    return true
  }

  discard(): void {
    this.cancelCheck()
    if (!this.sending) this.now = null
  }

  /** Returns false if the text is still the same, so Saathi never claims a change it did not make. */
  async change(key: string, wish: string, still: () => boolean): Promise<boolean> {
    const m = this.now
    if (!m) return false
    const text = await changeMail(key, m.view, wish, m.facts)
    if (!still() || this.now !== m || (text.subject === m.view.subject && text.body === m.view.body)) return false
    m.view = { ...m.view, ...text, error: '', changed: 'text' }
    this.show_()
    return true
  }

  setAddress(address: string): void {
    if (!this.now || this.sending) return
    this.now.view = { ...this.now.view, to: address, error: '', changed: 'to' }
    this.show_()
  }

  /** Attaches another file. The text is adjusted if it did not mention a file before. */
  async attach(key: string, query: string, resume: boolean, still: () => boolean): Promise<boolean> {
    const m = this.now
    if (!m || m.view.followUp || this.sending) return false
    const files = await this.find(query, resume)
    if (!still() || this.now !== m || !files[0]) return false
    const first = !m.file
    m.files = files
    m.file = files[0]
    m.facts.attachment = files[0].name
    this.describeFile(query)
    m.view.changed = 'file'
    if (first) {
      const text = await changeMail(key, m.view, `Mention that a file is attached.`, m.facts).catch(() => null)
      if (text && still() && this.now === m) m.view = { ...m.view, ...text }
    }
    if (still() && this.now === m) this.show_()
    return true
  }

  choose(id: number | null): void {
    const m = this.now
    if (!m || m.view.followUp || this.sending) return
    m.file = id === null ? null : (m.files[id] ?? null)
    m.facts.attachment = m.file?.name ?? ''
    this.describeFile('')
    if (!m.file && /\battach|\bPFA\b/i.test(m.view.body)) m.view.note = 'The email still mentions a file. Please change the text.'
    this.show_()
  }

  /** The email with its file, exactly as it is on screen. */
  private async email(m: Current): Promise<Email> {
    const email: Email = { to: m.view.to, subject: m.view.subject, body: m.view.body, attachment: null }
    if (m.view.followUp || !m.file) return email
    const s = await stat(m.file.path).catch(() => null)
    if (!s) throw new Error(`${m.file.name} is no longer there. Please choose the file again.`)
    if (s.size !== m.file.size || s.mtimeMs !== m.file.changed) {
      m.file.size = s.size
      m.file.changed = s.mtimeMs
      this.describeFile('')
      throw new Error(`${m.file.name} was changed after you saw it. Please check it and try again.`)
    }
    if (s.size > MAX_FILE) throw new Error('This file is too big for Gmail. Remove it or choose another one.')
    email.attachment = { name: m.file.name, type: fileType(m.file.name), data: await readFile(m.file.path) }
    return email
  }

  /** Puts the email in Gmail's drafts and remembers it with the promise. */
  private async keep(m: Current, email: Email): Promise<DraftId> {
    const d = await this.gmail!.saveDraft(email, m.draftId)
    m.draftId = d.id
    if (m.promiseId) this.store.setDraft(m.promiseId, { ...d, to: email.to, subject: email.subject, body: email.body, file: m.file?.path ?? '' })
    this.changed()
    return d
  }

  /** Keeps the email in Gmail to send later. True only when Gmail shows the draft. */
  async saveDraft(shown?: MailText & { rev: number }): Promise<boolean> {
    const m = this.now
    if (!m || this.sending) return false
    const t = shown ?? m.view
    const stop = (error: string): false => {
      m.view.error = error
      this.show_()
      return false
    }
    if (t.rev !== m.view.rev) return stop('The email just changed. Please check it again.')
    m.view = { ...m.view, to: t.to.trim(), subject: t.subject.trim(), body: t.body.trim(), error: '' }
    if (m.view.to && !ADDRESS.test(m.view.to)) return stop('That email address does not look right.')
    if (!this.gmail) return stop('Connect Gmail in Connections first. Your email stays here.')
    this.cancelCheck()
    this.sending = true
    this.show({ phase: 'working', text: '', title: 'Saving your draft', canCancel: false, steps: [{ label: 'Saving a draft in Gmail', state: 'now' }] })
    try {
      const d = await this.keep(m, await this.email(m))
      if (!(await this.gmail.findDraft(d.id))) throw new Error('Gmail does not show the draft. Please try again.')
      this.now = null
      this.show({
        phase: 'drafted', followUp: m.view.followUp, text: '',
        checks: [
          { label: 'Found in your Gmail drafts', ok: true },
          { label: m.view.to ? `To ${m.view.to}` : 'No email address yet', ok: m.view.to !== '' },
          ...(m.file ? [{ label: `${m.file.name} is attached`, ok: true }] : [])
        ]
      })
      return true
    } catch (e) {
      return stop(this.explain(e))
    } finally {
      this.sending = false
    }
  }

  // Sending

  /**
   * Sends exactly what the user saw when they clicked Send. `rev` is the version on their screen: if the
   * email or the file changed since, nothing is sent.
   */
  async send(t: MailText & { rev: number }): Promise<{ ok: boolean; followUp: boolean; person: string } | null> {
    const m = this.now
    if (!m || this.sending) return null
    const stop = (error: string): null => {
      m.view.error = error
      this.show_()
      return null
    }
    if (t.rev !== m.view.rev || t.to !== m.view.to || t.subject !== m.view.subject || t.body !== m.view.body) {
      return stop('The email just changed. Please check it again.')
    }
    m.view = { ...m.view, to: t.to.trim(), error: '' }
    if (!ADDRESS.test(m.view.to)) return stop(m.view.to ? 'That email address does not look right.' : `Please type ${m.view.person ? `${m.view.person}’s` : 'the'} email address.`)
    if (!m.view.subject.trim() || !m.view.body.trim()) return stop('The subject and the message cannot be empty.')
    if (m.expects && !m.file && !m.warned) {
      m.warned = true
      return stop(`No file is attached, but this email is about “${m.expects}”. Click Send again to send it without a file.`)
    }
    if (!this.gmail) return stop('Connect Gmail in Connections first. Your email stays here.')

    this.cancelCheck()
    this.sending = true
    const labels = ['Saving a draft in Gmail', 'Sending the email', 'Checking your Sent folder']
    const at = (n: number): void => this.show({ phase: 'working', text: '', title: 'Sending your email', canCancel: false, steps: labels.map((label, i) => ({ label, state: i < n ? 'done' : i === n ? 'now' : 'todo' })) })
    try {
      at(0)
      const email = await this.email(m)
      const { id: draft } = await this.keep(m, email)
      at(1)
      const id = await this.gmail.sendDraft(draft, email, { requireSendId: m.view.followUp })
      // From here on the email is out. A failed check must never cause another send.
      const atSent = new Date().toISOString()
      const { followUp, person } = m.view
      this.now = null
      at(2)
      if (person) this.store.setSetting(`contact.${plain(person)}`, email.to)
      const checks = await this.gmail.verify(id, email).catch(() => [{ label: 'Saathi could not check your Sent folder', ok: false }])
      const ok = checks.length > 0 && checks.every((c) => c.ok)
      if (m.promiseId) {
        if (!ok) this.store.setDraft(m.promiseId, null)
        else if (followUp) this.store.recordReminder(m.promiseId, atSent)
        else this.store.finish(m.promiseId, { to: email.to, subject: email.subject, file: m.file?.name ?? '', at: atSent })
      }
      this.changed()
      this.show({ phase: 'sent', followUp, text: '', ok, to: email.to, checks })
      return { ok, followUp, person }
    } catch (e) {
      if (e instanceof GmailError && e.kind === 'unconfirmed') {
        // We cannot say that the draft is still in Gmail, or that it was sent.
        this.now = null
        if (m.promiseId) this.store.setDraft(m.promiseId, null)
        this.changed()
        this.show({ phase: 'error', text: '', message: e.message })
        return null
      }
      return stop(this.explain(e))
    } finally {
      this.sending = false
    }
  }
}
