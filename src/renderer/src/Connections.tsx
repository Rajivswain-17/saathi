import { useCallback, useEffect, useState } from 'react'
import type { AppChat, Info, SlackChat, SlackInfo } from '../../core/types'
import { Files, Gmail } from './Mail'
import { AppIcon } from './AppIcon'

/** Accounts and the local chat readers the user has chosen. */
export function Connections({ info, onSaved }: { info: Info; onSaved: () => Promise<void> }) {
  return (
    <div className="settings">
      <Key hasKey={info.hasKey} onSaved={onSaved} />
      <AppChatSettings info={info} />
      <Slack slack={info.slack} paused={info.slackPaused} showIcon />
      <Gmail mail={info.mail} showIcon />
      <SentSettings info={info} />
      <Files mail={info.mail} />
    </div>
  )
}

function SentSettings({ info }: { info: Info }) {
  const [asking, ask] = useState(false)
  const enabled = info.gmailPromises
  const set = (on: boolean) => {
    ask(false)
    void window.saathi.setGmailPromises(on)
  }
  return <section className="chat-choice">
    <div className="status-row">
      <b>Find promises in emails I send</b>
      <button className="power" role="switch" aria-label="Find promises in emails I send"
        aria-checked={enabled} disabled={!enabled && info.mail.state !== 'on'}
        onClick={() => enabled ? set(false) : ask(true)}>
        <span aria-hidden="true" />{enabled ? 'On' : 'Off'}
      </button>
    </div>
    {info.gmailLoginExpired ? <p role="status">Connect Gmail again</p>
      : enabled && <p role="status">{info.gmailChecked?.ok === false ? 'Gmail did not answer. Saathi tries again soon.' : 'Saathi looks every 15 seconds for emails that you sent after you turned this on.'}</p>}
    {asking && !enabled && info.mail.state === 'on' && <>
      <p>Saathi reads the emails you send from now on. Their text goes to Sarvam to find promises. Saathi does not read your inbox. Nothing is saved until you click Remember.</p>
      <div className="acts"><button onClick={() => ask(false)}>Not now</button>
        <button className="go" onClick={() => set(true)}>Turn on</button></div>
    </>}
  </section>
}

/** In a server, only the user's own promises count, so Saathi has to know which messages are theirs. */
function DiscordName({ name }: { name: string }) {
  const [value, setValue] = useState(name)
  const saved = value.trim() === name
  return (
    <form className="discord-name" onSubmit={(e) => { e.preventDefault(); void window.saathi.setDiscordName(value.trim()) }}>
      <label htmlFor="discord-name">Your name on Discord, as it stands next to your messages</label>
      <div>
        <input id="discord-name" value={value} maxLength={80} placeholder="your_name" onChange={(e) => setValue(e.target.value)} />
        <button disabled={saved}>{saved && name ? 'Saved' : 'Save'}</button>
      </div>
      {!name && <p>Without it, Saathi finds nothing in servers, and asks in private chats.</p>}
    </form>
  )
}

function AppChatSettings({ info }: { info: Info }) {
  const [asking, setAsking] = useState<AppChat | null>(null)
  const { appChats } = info
  const apps = { whatsapp: 'WhatsApp', instagram: 'Instagram Direct', linkedin: 'LinkedIn', discord: 'Discord' }
  const where = {
    whatsapp: 'the WhatsApp desktop app, and web.whatsapp.com in Chrome, Edge or Brave',
    instagram: 'an open Instagram Direct chat in Chrome, Edge or Brave',
    linkedin: 'the LinkedIn chat box and the full Messaging page in Chrome, Edge or Brave',
    discord: 'the Discord desktop app, and discord.com in Chrome, Edge or Brave'
  }
  const before = { whatsapp: 'the desktop app', instagram: 'Chrome', linkedin: 'Chrome', discord: 'the desktop app' }
  const set = (source: AppChat, on: boolean): void => {
    setAsking(null)
    void window.saathi.setAppChat(source, on)
  }
  return (
    <section>
      <h2 className={appChats.whatsapp || appChats.instagram || appChats.linkedin || appChats.discord ? 'on' : 'off'}>Find promises in other apps</h2>
      <p>Only the open chat in the front window. No extra sign-in. Turn any app off at any time.</p>
      {(Object.keys(apps) as AppChat[]).map((source) => (
        <div key={source} className="chat-choice">
          <div className="status-row">
            <b className="app-choice"><AppIcon source={source} size={24} />{apps[source]}</b>
            <button className="power" role="switch" aria-checked={!!appChats[source]} aria-label={apps[source]}
              onClick={() => appChats[source] ? set(source, false) : setAsking(source)}>
              <span aria-hidden="true" />{appChats[source] ? 'On' : 'Off'}
            </button>
          </div>
          {source === 'discord' && appChats.discord && <DiscordName name={appChats.discordName ?? ''} />}
          {appChats[source] && !appChats.browser?.includes(source) && asking !== source && (
            <p>Works in {before[source]} only. <button className="link" onClick={() => setAsking(source)}>Allow more browsers</button></p>
          )}
          {asking === source && (
            <fieldset className="chats">
              <legend>{appChats[source] ? `Allow ${apps[source]} in your browser?` : `Turn on ${apps[source]}?`}</legend>
              <p>This covers {where[source]}. Other tabs are never read.</p>
              <p>Saathi reads only the chat that is open in front of you. New messages, with up to 3 before them, go to Sarvam to find promises. Nothing is saved until you click Remember.</p>
              <div className="confirm">
                <button onClick={() => setAsking(null)}>Cancel</button>
                <button className="go" onClick={() => set(source, true)}>{appChats[source] ? 'Allow' : 'Turn on'}</button>
              </div>
            </fieldset>
          )}
        </div>
      ))}
      {(appChats.whatsapp || appChats.instagram || appChats.linkedin || appChats.discord) && <p role="status">
        {!info.background.on ? 'Paused while Saathi is off.' : !info.hasKey ? 'Add your Sarvam key to start.' : appChats.error}
      </p>}
    </section>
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

export function Slack({ slack, paused, showIcon = false }: { slack: SlackInfo; paused: boolean; showIcon?: boolean }) {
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
        <h2 className={paused || slack.message ? 'off' : 'on'}>{showIcon && <AppIcon source="slack" size={24} />}Slack</h2>
        <p>Connected to {slack.team}. {paused ? 'Paused: Saathi is not reading any chat.' : 'Saathi reads new messages only in the chats you tick.'}</p>
        {slack.message && <p className="late" role="status">{slack.message} Saathi will keep trying.</p>}
        <Chats />
        <div className="links"><button onClick={() => void window.saathi.pauseSlack(!paused)}>{paused ? 'Start reading again' : 'Pause Slack'}</button><button onClick={() => { setMessage(''); void window.saathi.slackDisconnect() }}>Disconnect Slack</button></div>
      </section>
    )
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void connect() }}>
      <h2 className="off">{showIcon && <AppIcon source="slack" size={24} />}Slack</h2>
      <p>Finds your promises in the chats you choose. It can only read, never post.</p>
      <ol className="how">
        <li><button type="button" className="link" onClick={() => void window.saathi.openHelp('slack-app')}>Create the Slack app</button>. Everything is filled in: choose your workspace and click Create.</li>
        <li>Click <b>Install to Workspace</b>, then <b>Allow</b>.</li>
        <li>Open <b>OAuth &amp; Permissions</b>, copy the <b>User OAuth Token</b> and paste it here.</li>
      </ol>
      <div className="keyrow">
        <input id="slack" type="password" autoComplete="off" aria-label="Slack user token" placeholder="xoxp-…" value={token} onChange={(e) => setToken(e.target.value)} />
        <button className="go" disabled={busy || token.trim().length < 8}>{busy ? 'Connecting…' : 'Connect'}</button>
      </div>
      <p role="status">{message || slack.message}</p>
      <div className="links"><button type="button" onClick={() => void window.saathi.openHelp('slack')}>Show me how</button></div>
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
