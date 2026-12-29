import { useEffect, useState } from 'react'
import type { CardState, MailInfo, MailText, MailView } from '../../core/types'
import { AppIcon } from './AppIcon'

type Of<P extends CardState['phase']> = Extract<CardState, { phase: P }>

const size = (bytes: number): string => (bytes === 0 ? '0 bytes' : bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)
const day = (ms: number): string => new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })

/** Live steps while Saathi writes or sends. */
export function Working({ state }: { state: Of<'working'> }) {
  return (
    <>
      <h1>{state.title}</h1>
      <ul className="steps">
        {state.steps.map((s) => <li key={s.label} className={s.state} aria-current={s.state === 'now' ? 'step' : undefined}>{s.label}</li>)}
      </ul>
      {state.canCancel && <div className="acts"><button onClick={() => void window.saathi.closeCard()}>Cancel</button></div>}
    </>
  )
}

/** The exact email that will be sent. Only the Send button sends it. */
export function Mail({ mail }: { mail: MailView }) {
  const [t, setT] = useState<MailText>({ to: mail.to, subject: mail.subject, body: mail.body })
  // Card keys change with the revision. A late reply cannot reset the user's edits.
  const [checked, setChecked] = useState<string | null>(null)
  const remote = mail.file?.content === 'on'
  const notice = checked ?? mail.file?.notice
  useEffect(() => {
    if (!remote) return
    let active = true
    void window.saathi.checkAttachment(mail.rev).catch(() => 'Could not check this file').then((result) => {
      if (active) setChecked(result)
    })
    return () => { active = false }
  }, [mail.rev, remote])
  const change = (part: Partial<MailText>): void => {
    const next = { ...t, ...part }
    setT(next)
    void window.saathi.mailEdit(next)
  }
  return (
    <>
      <h1>{mail.followUp ? 'Check your reminder' : 'Check your email'}</h1>
      <div className="mail">
        <label className={mail.changed === 'to' ? 'fresh' : undefined}>To{mail.person && ` ${mail.person}`}
          <input type="email" value={t.to} autoFocus={!mail.to} placeholder={mail.person ? `${mail.person}’s email address` : 'Email address'} maxLength={254} onChange={(e) => change({ to: e.target.value })} />
        </label>
        <label>Subject<input value={t.subject} maxLength={200} onChange={(e) => change({ subject: e.target.value })} /></label>
        <label className={mail.changed === 'text' ? 'fresh' : undefined}>Message<textarea rows={4} value={t.body} maxLength={10000} onChange={(e) => change({ body: e.target.value })} /></label>
        {mail.file && (
          <div className="file">
            {mail.choices.length > 1 ? (
              <select aria-label="Attached file" value={mail.file.id} onChange={(e) => void window.saathi.mailFile(Number(e.target.value))}>
                {mail.choices.map((c) => <option key={c.id} value={c.id}>{c.name} ({day(c.changed)})</option>)}
              </select>
            ) : <b>{mail.file.name}</b>}
            <small>{size(mail.file.size)}</small>
            <button aria-label={`Remove ${mail.file.name}`} onClick={() => void window.saathi.mailFile(null)}>Remove</button>
          </div>
        )}
        {notice && <p className="problem" role="status">{notice}</p>}
        {remote && checked === null && <small>Checking with Sarvam… You can send now.</small>}
        {!mail.followUp && <div className="links"><button onClick={() => void window.saathi.pickAttachment(mail.rev)}>{mail.file ? 'Choose another file' : 'Choose a file'}</button></div>}
        {mail.file?.content === 'ask' && (
          <fieldset className="consent">
            <legend>Check what is inside the file?</legend>
            <small>Saathi would upload this file, and later attachments, to Sarvam before you send. Sarvam keeps uploaded files for 45 days. You can change this in Settings, Privacy.</small>
            <div className="links">
              <button onClick={() => void window.saathi.checkDocuments(false, mail.rev)}>No, keep files here</button>
              <button onClick={() => void window.saathi.checkDocuments(true, mail.rev)}>Yes, check them</button>
            </div>
          </fieldset>
        )}
        {mail.note && <p className="hint">{mail.note}</p>}
        {mail.error && <p className="problem" role="alert">{mail.error}</p>}
        <small>{mail.from ? `From ${mail.from}` : 'Gmail is not connected yet. Open Connections to connect it.'}</small>
      </div>
      <div className="acts">
        <button className="go" disabled={!t.to.trim() || !t.subject.trim() || !t.body.trim()} onClick={() => void window.saathi.mailSend({ ...t, rev: mail.rev })}>{notice ? 'Send anyway' : 'Send'}</button>
        <button onClick={() => void window.saathi.mailDraft({ ...t, rev: mail.rev })}>Save draft</button>
      </div>
      <div className="links voice"><button onClick={() => void window.saathi.talk()}>Change by voice</button></div>
    </>
  )
}

/** The email waits in Gmail. The promise is not done yet. */
export function Drafted({ state }: { state: Of<'drafted'> }) {
  return (
    <>
      <h1>Saved as a draft</h1>
      <ul className="steps">
        {state.checks.map((c) => <li key={c.label} className={c.ok ? 'done' : 'todo'}>{c.label}</li>)}
      </ul>
      <p>It is not sent. The promise stays open, and you can open the draft from {state.followUp ? 'Waiting for' : 'My promises'}.</p>
      <div className="acts"><button className="go" onClick={() => void window.saathi.closeCard()}>Close</button></div>
    </>
  )
}

/** What Saathi found in Gmail after sending. */
export function SentProof({ state }: { state: Of<'sent'> }) {
  return (
    <>
      <h1>{state.ok ? 'Sent and checked' : 'Sent, please check it'}</h1>
      <ul className="steps">
        {state.checks.map((c) => <li key={c.label} className={c.ok ? 'done' : 'failed'}>{c.label}</li>)}
      </ul>
      {state.ok && state.followUp && <p>Reminder sent. The promise stays open in Waiting for.</p>}
      {!state.ok && <p>The email left your Gmail, but not everything could be confirmed. The promise stays open. Please look in your Sent folder.</p>}
      <div className="acts"><button className="go" onClick={() => void window.saathi.closeCard()}>Close</button></div>
    </>
  )
}

export function Gmail({ mail, showIcon = false }: { mail: MailInfo; showIcon?: boolean }) {
  return (
    <section>
      <h2 className={mail.state === 'on' ? 'on' : 'off'}>{showIcon && <AppIcon source="gmail" size={24} />}Gmail</h2>
      {mail.state === 'on' ? (
        <>
          <p>Connected as <b>{mail.address}</b>. Saathi sends only after you click Send, then reads that one email back to check it.</p>
          <div className="links">
            <button onClick={() => void window.saathi.mailConnect()}>Connect again</button>
            <button onClick={() => void window.saathi.mailDisconnect()}>Disconnect Gmail</button>
          </div>
        </>
      ) : mail.oneClick ? (
        <>
          <p>Sends the emails you approve. Sign in to Google, tick both boxes and click Continue.</p>
          <p>Google has not checked Saathi yet, so it may show a warning. Click <b>Advanced</b>, then <b>Go to Saathi</b>.</p>
          <div className="acts"><button className="go" onClick={() => void window.saathi.mailConnect()}>{mail.state === 'connecting' ? 'Open Google again' : 'Connect Gmail'}</button><button onClick={() => void window.saathi.mailConnect(true)}>Use my own Google file</button></div>
        </>
      ) : (
        <>
          <p>Sends the emails you approve. First you make a small file at Google, once. It takes about 5 minutes, and the guide shows each click.</p>
          <div className="acts"><button className="go" onClick={() => void window.saathi.mailConnect()}>{mail.state === 'connecting' ? 'Start again' : 'I have the file, connect'}</button><button onClick={() => void window.saathi.openHelp('gmail')}>Show me how</button></div>
        </>
      )}
      <p role="status">{mail.message}</p>
    </section>
  )
}

/** Folders for attachments. */
export function Files({ mail }: { mail: MailInfo }) {
  return (
    <section className="files">
      <h2>Files for your emails</h2>
      <p>Saathi looks for attachments only in these folders. A file leaves this computer only when you send it.</p>
      <ul className="folders">
        {mail.folders.map((f) => <li key={f}><span>{f}</span><button aria-label={`Remove ${f}`} onClick={() => void window.saathi.folderRemove(f)}>Remove</button></li>)}
      </ul>
      <div className="links">
        <button onClick={() => void window.saathi.folderAdd()}>Add a folder</button>
        <button onClick={() => void window.saathi.resumePick()}>{mail.resume ? `My resume: ${mail.resume}` : 'Choose my resume'}</button>
      </div>
    </section>
  )
}
