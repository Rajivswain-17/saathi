import { useCallback, useEffect, useState } from 'react'
import type { Info, SlackChat, SlackInfo } from '../../core/types'
import { MailSettings } from './Mail'

/** The accounts Saathi works with, and nothing else. */
export function Connections({ info, onSaved }: { info: Info; onSaved: () => Promise<void> }) {
  return (
    <div className="settings">
      <Key hasKey={info.hasKey} onSaved={onSaved} />
      <Slack slack={info.slack} paused={info.slackPaused} />
      <MailSettings mail={info.mail} />
    </div>
  )
}

function Key({ hasKey, onSaved }: { hasKey: boolean; onSaved: () => Promise<void> }) {
  const [key, setKey] = useState('')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const save = async (): Promise<void> => {
    setBusy(true)
    setMessage('Checking the key with Sarvam…')
    const r = await window.saathi.saveKey(key)
    setBusy(false)
    setMessage(r.message)
    if (r.ok) {
      setKey('')
      setOpen(false)
      await onSaved()
    }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save() }}>
      <h2 className={hasKey ? 'on' : 'off'}>Sarvam AI</h2>
      <p>{hasKey ? 'Connected. Saathi uses it to understand you and to speak.' : 'Saathi needs a Sarvam API key to understand you and to speak. It is stored encrypted on this computer.'}</p>
      {!hasKey || open ? (
        <div className="keyrow">
          <input id="key" type="password" autoComplete="off" autoFocus={open} aria-label="Sarvam API key" placeholder="Paste your key" value={key} onChange={(e) => setKey(e.target.value)} />
          <button className="go" disabled={busy || key.trim().length < 8}>{busy ? 'Checking…' : 'Save key'}</button>
        </div>
      ) : null}
      <div className="links">
        {hasKey && <button type="button" onClick={() => { setOpen(!open); setKey(''); setMessage('') }}>{open ? 'Cancel' : 'Change key'}</button>}
        {!hasKey && <button type="button" onClick={() => void window.saathi.getKey()}>Get a key from Sarvam</button>}
      </div>
      <p role="status">{message}</p>
    </form>
  )
}

function Slack({ slack, paused }: { slack: SlackInfo; paused: boolean }) {
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const connect = async (): Promise<void> => {
    setBusy(true)
    setMessage('Connecting…')
    const r = await window.saathi.slackConnect(token)
    setBusy(false)
    setMessage(r.message)
    if (r.state === 'on') setToken('')
  }
  if (slack.team) {
    return (
      <section>
        <h2 className={paused || slack.message ? 'off' : 'on'}>Slack</h2>
        <p>Connected to {slack.team}. {paused ? 'Paused: Saathi is not reading any chat.' : 'Saathi reads new messages only in the chats you tick.'}</p>
        {slack.message && <p className="late" role="status">{slack.message} Saathi will keep trying.</p>}
        <Chats />
        <div className="links"><button onClick={() => void window.saathi.pauseSlack(!paused)}>{paused ? 'Start reading again' : 'Pause Slack'}</button><button onClick={() => { setMessage(''); void window.saathi.slackDisconnect() }}>Disconnect Slack</button></div>
      </section>
    )
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void connect() }}>
      <h2 className="off">Slack</h2>
      <p>Not connected. Paste your User OAuth Token. The steps are in docs/slack.md.</p>
      <div className="keyrow">
        <input id="slack" type="password" autoComplete="off" aria-label="Slack user token" value={token} onChange={(e) => setToken(e.target.value)} />
        <button className="go" disabled={busy || token.trim().length < 8}>{busy ? 'Connecting…' : 'Connect'}</button>
      </div>
      <p role="status">{message || slack.message}</p>
    </form>
  )
}

function Chats() {
  const [all, setAll] = useState<SlackChat[] | null>(null)
  const [chosen, setChosen] = useState<string[]>([])
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    const r = await window.saathi.slackChats()
    setAll(r.all)
    setChosen(r.chosen)
    setError(r.error)
  }, [])
  useEffect(() => void load(), [load])

  const toggle = (id: string): void => {
    const next = chosen.includes(id) ? chosen.filter((c) => c !== id) : [...chosen, id]
    setChosen(next)
    void window.saathi.slackChoose((all ?? []).filter((c) => next.includes(c.id)))
  }
  if (error) return <p>{error} <button onClick={() => void load()}>Try again</button></p>
  if (!all) return <p>Loading your chats…</p>
  return (
    <fieldset className="chats">
      <legend>{chosen.length ? `Reading ${chosen.length} of ${all.length} chats` : 'No chats chosen yet'}</legend>
      {all.map((c) => (
        <label key={c.id}><input type="checkbox" checked={chosen.includes(c.id)} onChange={() => toggle(c.id)} />{c.name}</label>
      ))}
    </fieldset>
  )
}
