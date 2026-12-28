import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'

const API = 'https://gmail.googleapis.com/gmail/v1/users/me'
const TOKEN = 'https://oauth2.googleapis.com/token'
/** Write and send drafts, verify delivery and optionally check new Sent messages. */
export const SCOPES = ['https://www.googleapis.com/auth/gmail.compose', 'https://www.googleapis.com/auth/gmail.readonly']

export interface GoogleClient {
  id: string
  secret: string
}

/** Reads the file that Google gives for a desktop app. */
export function parseClient(json: string): GoogleClient {
  const wrong = new Error('This is not the right file. In Google, create a client of type “Desktop app” and download its JSON.')
  try {
    const r = z.object({ installed: z.object({ client_id: z.string().min(10), client_secret: z.string().min(5) }) }).safeParse(JSON.parse(json))
    if (r.success) return { id: r.data.installed.client_id, secret: r.data.installed.client_secret }
  } catch {
    throw wrong
  }
  throw wrong
}

export function startLogin(client: GoogleClient, redirect: string): { url: string; verifier: string; state: string } {
  const verifier = randomBytes(48).toString('base64url')
  const state = randomBytes(24).toString('base64url')
  const q = new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirect,
    response_type: 'code',
    scope: SCOPES.join(' '),
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state,
    access_type: 'offline',
    prompt: 'consent'
  })
  return { url: `https://accounts.google.com/o/oauth2/v2/auth?${q}`, verifier, state }
}

export class GmailError extends Error {
  constructor(message: string, readonly kind: 'login' | 'refused' | 'unknown' | 'unconfirmed') {
    super(message)
  }
}

const Tokens = z.object({ access_token: z.string(), expires_in: z.number(), refresh_token: z.string().optional(), scope: z.string().optional() })

async function tokens(params: Record<string, string>): Promise<z.infer<typeof Tokens>> {
  const res = await fetch(TOKEN, { method: 'POST', body: new URLSearchParams(params), signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new GmailError(res.status < 500 ? 'Gmail needs to be connected again. Open Connections and click Connect Gmail.' : 'Google had a problem. Please try again.', res.status < 500 ? 'login' : 'unknown')
  return Tokens.parse(await res.json())
}

export async function finishLogin(client: GoogleClient, code: string, verifier: string, redirect: string): Promise<string> {
  const t = await tokens({ client_id: client.id, client_secret: client.secret, code, code_verifier: verifier, redirect_uri: redirect, grant_type: 'authorization_code' })
  // Google lets the user untick a permission.
  if (t.scope && !SCOPES.every((s) => t.scope!.split(' ').includes(s))) throw new GmailError('Please connect again and tick both permissions. Saathi needs them to send, and to check the sent email.', 'login')
  if (!t.refresh_token) throw new GmailError('Google did not finish the login. Please connect again.', 'login')
  return t.refresh_token
}

export interface Attachment {
  name: string
  type: string
  data: Buffer
}

export interface Email {
  to: string
  subject: string
  body: string
  attachment: Attachment | null
}

const wrap = (base64: string): string => base64.replace(/.{76}/g, '$&\r\n')
const word = (s: string): string => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`)

/** Splits a long subject so that no encoded word is over the allowed length. */
function subjectLine(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return s
  const parts: string[] = []
  let part = ''
  for (const c of s) {
    if (Buffer.byteLength(part + c) > 42) {
      parts.push(part)
      part = ''
    }
    part += c
  }
  return [...parts, part].map(word).join('\r\n ')
}

/** Builds the exact message that is sent. */
export function buildMessage(e: Email): string {
  if (/[\r\n]/.test(e.to + e.subject)) throw new Error('The address and subject must be one line.')
  const text = ['Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', wrap(Buffer.from(e.body.replace(/\r?\n/g, '\r\n')).toString('base64'))]
  // A draft may still have no address. Sending checks the address first.
  const head = [...(e.to ? [`To: ${e.to}`] : []), `Subject: ${subjectLine(e.subject)}`, 'MIME-Version: 1.0', 'X-Saathi-Generated: 1']
  if (!e.attachment) return [...head, ...text].join('\r\n')
  const edge = `saathi_${randomBytes(12).toString('hex')}`
  const name = e.attachment.name.replace(/["\\\r\n]/g, '_')
  const ascii = name.replace(/[^\x20-\x7e]/g, '_')
  return [
    ...head, `Content-Type: multipart/mixed; boundary="${edge}"`, '',
    `--${edge}`, ...text,
    `--${edge}`,
    `Content-Type: ${e.attachment.type}; name="${ascii}"`,
    `Content-Disposition: attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    'Content-Transfer-Encoding: base64', '',
    wrap(e.attachment.data.toString('base64')),
    `--${edge}--`, ''
  ].join('\r\n')
}

interface Part {
  filename?: string
  headers?: { name: string; value: string }[]
  parts?: Part[]
}
interface Message {
  id: string
  labelIds?: string[]
  payload?: Part
}

export interface Check {
  label: string
  ok: boolean
}

/** Compares what is really in Gmail with what the user approved. */
export function checkSent(m: Message, e: Email): Check[] {
  const to = m.payload?.headers?.find((h) => h.name.toLowerCase() === 'to')?.value.toLowerCase() ?? ''
  const address = /<([^<>]+)>\s*$/.exec(to)?.[1] ?? to.trim()
  const files: string[] = []
  const walk = (p?: Part): void => {
    if (p?.filename) files.push(p.filename)
    p?.parts?.forEach(walk)
  }
  walk(m.payload)
  const want = e.attachment?.name.replace(/["\\\r\n]/g, '_')
  return [
    { label: 'Found in Gmail’s Sent folder', ok: m.labelIds?.includes('SENT') === true },
    { label: `Sent to ${e.to}`, ok: address === e.to.toLowerCase() },
    { label: want ? `${want} is attached` : 'No attachment, as you approved', ok: want ? files.length === 1 && files[0] === want : files.length === 0 }
  ]
}

const Draft = z.object({ id: z.string(), message: z.object({ id: z.string() }) })
export interface DraftId {
  id: string
  message: string
}
const draftId = (json: unknown): DraftId => {
  const d = Draft.parse(json)
  return { id: d.id, message: d.message.id }
}
const Sent = z.object({ id: z.string() })

export class Gmail {
  private access: { token: string; until: number } | null = null

  constructor(private client: GoogleClient, private refresh: string) {}

  private async token(): Promise<string> {
    if (this.access && Date.now() < this.access.until) return this.access.token
    const t = await tokens({ client_id: this.client.id, client_secret: this.client.secret, refresh_token: this.refresh, grant_type: 'refresh_token' })
    this.access = { token: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000 }
    return t.access_token
  }

  private async call(method: string, path: string, body?: unknown, base = API, signal?: AbortSignal): Promise<{ status: number; json: unknown }> {
    signal?.throwIfAborted()
    const headers: Record<string, string> = { authorization: `Bearer ${await this.token()}` }
    signal?.throwIfAborted()
    if (body !== undefined) headers['content-type'] = 'application/json'
    const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? null : JSON.stringify(body), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(90_000) })
    const json: unknown = await res.json().catch(() => null)
    if (res.ok || res.status === 404) return { status: res.status, json }
    if (res.status === 401) throw new GmailError('Gmail needs to be connected again. Open Connections and click Connect Gmail.', 'login')
    const reason = (json as { error?: { message?: string } } | null)?.error?.message ?? ''
    if (res.status === 403 && /has not been used|disabled/i.test(reason)) throw new GmailError('The Gmail API is not turned on in your Google project. Turn it on and try again.', 'refused')
    // Below 500, Google understood the request and did not do it.
    throw new GmailError(`Gmail refused this: ${reason.slice(0, 160) || `error ${res.status}`}`, res.status < 500 ? 'refused' : 'unknown')
  }

  async sentPage(after: number, page: string, signal: AbortSignal) {
    const q = new URLSearchParams({
      labelIds: 'SENT', q: 'after:' + (Math.floor(after / 1000) - 1) + ' -in:inbox -in:drafts -in:spam -in:trash',
      fields: 'messages(id),nextPageToken', maxResults: '100'
    })
    if (page) q.set('pageToken', page)
    const r = await this.call('GET', '/messages?' + q, undefined, API, signal)
    return r.json as { messages?: { id: string }[]; nextPageToken?: string }
  }

  async sentPart(id: string, fields: string, signal: AbortSignal) {
    const q = new URLSearchParams({ format: 'full', fields: 'labelIds,internalDate,payload(' + fields + ')' })
    const r = await this.call('GET', '/messages/' + encodeURIComponent(id) + '?' + q, undefined, API, signal)
    return r.status === 404 ? null : r.json as import('./gmailPromises').SentMessage
  }

  async address(): Promise<string> {
    const { json } = await this.call('GET', '/profile')
    return z.object({ emailAddress: z.string() }).parse(json).emailAddress
  }

  /** Saves the email as a draft, or replaces the draft from an earlier try. */
  async saveDraft(e: Email, old: string | null): Promise<DraftId> {
    const body = { message: { raw: Buffer.from(buildMessage(e)).toString('base64url') } }
    const upload = 'https://gmail.googleapis.com/gmail/v1/users/me'
    if (old) {
      const r = await this.call('PUT', `/drafts/${encodeURIComponent(old)}`, body, upload)
      if (r.status !== 404) return draftId(r.json)
    }
    return draftId((await this.call('POST', '/drafts', body, upload)).json)
  }

  /** Looks a draft up in Gmail. Null when it was sent or deleted there. */
  async findDraft(id: string): Promise<DraftId | null> {
    const r = await this.call('GET', `/drafts/${encodeURIComponent(id)}?format=minimal`)
    return r.status === 404 ? null : draftId(r.json)
  }

  /** Repeated reminders can have the same recipient and subject. When a response is lost,
   * a search result alone cannot prove which reminder was sent. */
  async sendDraft(draftId: string, e: Email, options: { requireSendId?: boolean } = {}): Promise<string> {
    try {
      const r = await this.call('POST', '/drafts/send', { id: draftId })
      if (r.status === 404) throw new GmailError('The draft is no longer in Gmail.', 'refused')
      return Sent.parse(r.json).id
    } catch (error) {
      if (error instanceof GmailError && error.kind !== 'unknown') throw error
      const still = await this.findDraft(draftId).catch((err: unknown) => {
        if (!options.requireSendId) throw err
        return null
      })
      if (still) throw new GmailError('The email was not sent. It is saved in your Gmail drafts, so you can try again.', 'refused')
      if (options.requireSendId) {
        const similar = await this.findSent(e).catch(() => null)
        const message = similar ? 'I found a similar email but could not confirm this reminder.' : 'I could not confirm this reminder.'
        throw new GmailError(message + ' Check your Sent folder before writing another one.', 'unconfirmed')
      }
      const found = await this.findSent(e)
      if (!found) throw new GmailError('The email seems to be sent, but Saathi could not find it. Please look in your Sent folder before trying again.', 'refused')
      return found
    }
  }

  private async findSent(e: Email): Promise<string | null> {
    const q = `in:sent newer_than:1d to:${e.to} subject:"${e.subject.replace(/"/g, ' ')}"`
    const { json } = await this.call('GET', `/messages?maxResults=1&q=${encodeURIComponent(q)}`)
    return z.object({ messages: z.array(z.object({ id: z.string() })).optional() }).parse(json).messages?.[0]?.id ?? null
  }

  /** Reads the sent message back. Gmail can need a moment to show it. */
  async verify(id: string, e: Email, wait = 1000): Promise<Check[]> {
    let checks: Check[] = []
    for (let i = 0; i < 4; i++) {
      if (i) await new Promise((r) => setTimeout(r, wait * i))
      const r = await this.call('GET', `/messages/${encodeURIComponent(id)}?format=full`)
      if (r.status === 404) continue
      checks = checkSent(r.json as Message, e)
      if (checks.every((c) => c.ok)) return checks
    }
    return checks.length ? checks : checkSent({ id }, e)
  }

  /** Tells Google to forget Saathi's access. */
  async revoke(): Promise<void> {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(this.refresh)}`, { method: 'POST', signal: AbortSignal.timeout(10_000) }).catch(() => undefined)
  }
}
