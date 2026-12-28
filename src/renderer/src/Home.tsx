import { Welcome } from './Welcome'
import { Companion, DeleteAction, Greeting, Icon, TaskIcon } from './Companions'
import { useCallback, useEffect, useState } from 'react'
import type { Background, Commitment, Edit, Info, SlackChat, SlackInfo, VoiceMode } from '../../core/types'
import { MailSettings } from './Mail'
import { Signal } from './Signal'
import { due, madeIn } from '../../core/format'

const TABS = ['My promises', 'Waiting for', 'Done', 'Settings'] as const
type Tab = (typeof TABS)[number]

const EMPTY: Record<Exclude<Tab, 'Settings'>, string> = {
  'My promises': 'No promises yet. Select a message in any app and press Ctrl+Shift+Space.',
  'Waiting for': 'Nobody owes you anything right now.',
  Done: 'Finished promises will appear here.'
}

export function Home() {
  const [tab, setTab] = useState<Tab>('My promises')
  const [items, setItems] = useState<Commitment[]>([])
  const [info, setInfo] = useState<Info | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [search, setSearch] = useState('')

  const refresh = useCallback(async () => {
    setItems(await window.saathi.list())
    setInfo(await window.saathi.info())
  }, [])

  useEffect(() => {
    void refresh()
    // Keeps "Today" and overdue labels right while the window stays open.
    const t = setInterval(() => void refresh(), 60_000)
    const off = window.saathi.onChanged(() => void refresh())
    return () => {
      clearInterval(t)
      off()
    }
  }, [refresh])

  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const inTab = items.filter((c) =>
    tab === 'Done' ? c.status === 'done' : c.status === 'pending' && c.direction === (tab === 'Waiting for' ? 'waiting' : 'mine')
  )
  const shown = inTab.filter((c) => {
    const text = `${c.action} ${c.person} ${c.quote} ${c.context} ${c.place}`.toLowerCase()
    return words.every((w) => text.includes(w))
  })

  if (info?.welcome) return <Welcome info={info} items={items} />
  return (
    <main className="home">
      <header><Companion role="listen" />Saathi<Signal /></header>
      {tab !== 'Settings' && <Greeting items={items} names={info?.names ?? ''} />}
      <nav aria-label="Sections">
        {TABS.map((t) => (
          <button key={t} aria-current={t === tab ? 'page' : undefined} onClick={() => { setTab(t); setSearch(''); setSearchOpen(false) }}>{t}</button>
        ))}
        {tab !== 'Settings' && inTab.length > 0 && (
          <button className="toggle" aria-label="Search promises" aria-expanded={searchOpen}
            onClick={() => { setSearchOpen(!searchOpen); setSearch('') }}><Icon name="search" /></button>
        )}
      </nav>
      <div className="scroll" key={tab}>
      {info && !info.hasKey && tab !== 'Settings' && (
        <p className="alert">Saathi needs your Sarvam API key to find promises. <button onClick={() => setTab('Settings')}>Add key</button></p>
      )}
      {info && !info.background.on && <p className="alert">Saathi is off. It does not read Slack, listen or remind you. <button onClick={() => void window.saathi.setBackground('on', true)}>Turn on</button></p>}
      {info?.muted && <p className="alert">Reminders are muted until midnight. <button onClick={() => void window.saathi.mute(false)}>Turn on</button></p>}
      {tab !== 'Settings' && inTab.length > 0 && searchOpen && (
        <input autoFocus id="search" className="search" type="search" aria-label="Search promises" placeholder="Search by task, person or message" value={search} onChange={(e) => setSearch(e.target.value)} />
      )}
      {tab === 'Settings' ? <Settings info={info} onSaved={refresh} /> : shown.length === 0 ? (
        <p className="empty">{inTab.length ? 'No promise matches your search.' : EMPTY[tab]}</p>
      ) : (
        <ul className="list">{shown.map((c) => <Row key={c.id} c={c} />)}</ul>
      )}
      </div>
      <footer>
        <small>{info?.shortcutOk === false ? 'Shortcut unavailable' : `Ctrl + Shift + Space · Capture a promise${info?.talkShortcut ? `   |   ${info.talkShortcut.replaceAll('+', ' + ')} · Talk` : ''}`}</small>
        <div className="actions">
          <button onClick={() => void window.saathi.openCard()}>＋ Add a promise</button>
          <button className="go" disabled={!info?.background.on} onClick={() => void window.saathi.talk()}>Talk</button>
        </div>
      </footer>
    </main>
  )
}

function Row({ c }: { c: Commitment }) {
  const when = due(c.dueAt)
  const place = madeIn(c)
  const [edit, setEdit] = useState<Edit | null>(null)
  const [message, setMessage] = useState('')
  if (edit) {
    const save = async (): Promise<void> => {
      const r = await window.saathi.update(c.id, edit)
      setMessage(r.message)
      if (r.ok) setEdit(null)
    }
    return (
      <li>
        <form className="edit" onSubmit={(e) => { e.preventDefault(); void save() }}>
          <label>Task<input autoFocus value={edit.action} maxLength={200} onChange={(e) => setEdit({ ...edit, action: e.target.value })} /></label>
          <label>Person<input value={edit.person} maxLength={80} onChange={(e) => setEdit({ ...edit, person: e.target.value })} /></label>
          <label>Due<input type="datetime-local" value={edit.dueAt ?? ''} onChange={(e) => setEdit({ ...edit, dueAt: e.target.value || null })} /></label>
          <div className="acts">
            <button className="go" disabled={!edit.action.trim()}>Save</button>
            <button type="button" onClick={() => { setMessage(''); setEdit(null) }}>Cancel</button>
          </div>
          <p role="status">{message}</p>
        </form>
      </li>
    )
  }
  return (
    <li>
      <TaskIcon item={c} />
      <div className="details">
        <h2>{c.action}</h2>
        <p className="who">
          {c.person ? <>{c.direction === 'waiting' ? 'From' : 'For'} <b>{c.person}</b></> : <button className="add" onClick={() => setEdit({ action: c.action, person: '', dueAt: c.dueAt })}>Add who it is for</button>}
          {place && ` · ${place}`}
        </p>
        {c.context && <q>{c.context}</q>}
        {c.quote && <q>{c.context && c.direction === 'mine' ? `You: ${c.quote}` : c.quote}</q>}
      </div>
      <div className="side">
        <strong className={when.late && c.status === 'pending' ? 'late' : ''}>{c.proof ? <span className="verified"><Icon name="check" />Verified in Gmail</span> : c.status === 'done' ? 'You marked it done' : when.late ? `Overdue · ${when.text}` : when.text}</strong>
        {c.proof && <small>Sent to {c.proof.to}{c.proof.file && ` with ${c.proof.file}`}</small>}
        {c.draft && <small className="draft">In Gmail drafts, not sent yet</small>}
        <div className="links">
          {c.draft && <button className="status" onClick={() => void window.saathi.mailWrite(c.id)}>Open draft</button>}
          {c.status === 'pending' && c.direction === 'mine' && !c.draft && <button onClick={() => void window.saathi.mailWrite(c.id)}>Write email</button>}
          {c.status === 'pending'
            ? <button className={c.draft ? undefined : 'status'} onClick={() => void window.saathi.setStatus(c.id, 'done')}>Mark done</button>
            : <button className="status" onClick={() => void window.saathi.setStatus(c.id, 'pending')}>Reopen</button>}
          {c.status === 'pending' && <button onClick={() => setEdit({ action: c.action, person: c.person, dueAt: c.dueAt })}>Edit</button>}
          <DeleteAction onRemove={() => void window.saathi.remove(c.id)} />
        </div>
      </div>
    </li>
  )
}

function Settings({ info, onSaved }: { info: Info | null; onSaved: () => Promise<void> }) {
  const [key, setKey] = useState('')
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
      await onSaved()
    }
  }
  return (
    <div className="settings">
      {info && <Running info={info} />}
      <form onSubmit={(e) => { e.preventDefault(); void save() }}>
        <h2>Sarvam API key</h2>
        <p>{info?.hasKey ? 'A key is set. Paste a new one to replace it.' : 'Paste your key from the Sarvam dashboard.'} It is stored encrypted on this computer.</p>
        <div className="keyrow">
          <input id="key" type="password" autoComplete="off" aria-label="Sarvam API key" value={key} onChange={(e) => setKey(e.target.value)} />
          <button className="go" disabled={busy || key.trim().length < 8}>{busy ? 'Checking…' : 'Save key'}</button>
        </div>
        <p role="status">{message}</p>
      </form>
      {info && <Names key={info.names} names={info.names} />}
      {info && <Reminders info={info} />}
      {info && <MailSettings mail={info.mail} />}
      {info && <Slack slack={info.slack} paused={info.slackPaused} />}
      <section>
        <h2>Shortcut</h2>
        <p>{info?.shortcutOk === false
          ? `Another app is already using ${info.shortcut}. Close that app and restart Saathi, or use “Add a promise”.`
          : `Select a message in any app and press ${info?.shortcut ?? 'Ctrl+Shift+Space'}.`}</p>
      </section>
      <section>
        <h2>Your data</h2>
        <p>Promises are stored on this computer. Messages you select, new messages in the Slack chats you choose, what you say while “Listening” is shown or when you interrupt Saathi, the words Saathi speaks, and the text of emails it writes are sent to Sarvam. Your files are not. Recordings are not saved. Saathi does not watch your typing or read anything else.</p>
      </section>
    </div>
  )
}

/** On or off, and how much of Saathi is visible while it works in the background. */
function Running({ info }: { info: Info }) {
  const b = info.background
  const set = (name: keyof Background) => () => void window.saathi.setBackground(name, !b[name])
  return (
    <section>
      <div className="status-row">
        <div>
          <h2 className={b.on ? 'on' : 'off'}>{b.on ? 'Saathi is on' : 'Saathi is off'}</h2>
          <p>{b.on
            ? `Close this window with × and Saathi leaves the taskbar, but keeps working.${info.talkShortcut ? ` Press ${info.talkShortcut} to talk.` : ''}`
            : 'Slack, reminders, the microphone and the shortcuts are off. Your promises are kept.'}</p>
        </div>
        <button className={b.on ? undefined : 'go'} onClick={set('on')}>{b.on ? 'Disable' : 'Enable'}</button>
      </div>
      <fieldset className="chats">
        <legend>In the background</legend>
        <label><input type="checkbox" checked={b.quiet} onChange={set('quiet')} />Start without opening this window</label>
        <label><input type="checkbox" checked={b.tray} onChange={set('tray')} />Show the icon near the clock</label>
        {!b.tray && <p>To open this window again, start Saathi once more.</p>}
        <label><input type="checkbox" disabled={b.login === null} checked={b.login === true} onChange={set('login')} />Start with Windows</label>
        {b.login === null && <p>Starting with Windows works after Saathi is installed.</p>}
      </fieldset>
      <div className="links"><button onClick={() => void window.saathi.setWelcome(true)}>Show welcome again</button><button onClick={() => void window.saathi.quit()}>Quit Saathi</button></div>
    </section>
  )
}

function Names({ names }: { names: string }) {
  const [value, setValue] = useState(names)
  return (
    <form onSubmit={(e) => { e.preventDefault(); void window.saathi.setNames(value) }}>
      <h2>Your name in chats</h2>
      <p>Lets you select a whole conversation, so Saathi knows which messages are yours. Separate several names with commas.</p>
      <div className="keyrow">
        <input id="names" aria-label="Your name in chats" value={value} maxLength={200} onChange={(e) => setValue(e.target.value)} />
        <button className="go" disabled={value.trim() === names}>Save name</button>
      </div>
    </form>
  )
}

const VOICE: [VoiceMode, string][] = [
  ['important', 'Only when a deadline is close'],
  ['all', 'For every reminder'],
  ['off', 'Never, show the card only']
]

const sec = (ms: number): string => `${(Math.max(0, ms) / 1000).toFixed(1)} s`

function Reminders({ info }: { info: Info }) {
  const [message, setMessage] = useState('')
  const test = async (): Promise<void> => {
    setMessage('Asking Sarvam to speak…')
    const r = await window.saathi.tryVoice()
    setMessage(r.message)
  }
  return (
    <section>
      <h2>Reminders</h2>
      <p>A quiet card 2 hours before, another 30 minutes before, and one at the exact deadline.</p>
      <fieldset className="chats">
        <legend>Speak aloud</legend>
        {VOICE.map(([mode, label]) => (
          <label key={mode}><input type="radio" name="voice" checked={info.voice === mode} onChange={() => void window.saathi.setVoice(mode)} />{label}</label>
        ))}
      </fieldset>
      <fieldset className="chats">
        <legend>Answer by voice</legend>
        <label><input type="checkbox" checked={info.autoListen} onChange={() => void window.saathi.setAutoListen(!info.autoListen)} />Listen for 8 seconds after Saathi speaks</label>
        <label><input type="checkbox" disabled={!info.autoListen} checked={info.interrupt && info.autoListen} onChange={() => void window.saathi.setInterrupt(!info.interrupt)} />Let me interrupt Saathi while it speaks</label>
        {info.interrupt && info.autoListen && <p>The microphone is then also open while Saathi answers. That sound stays on this computer until you, or somebody close to you, talks.</p>}
      </fieldset>
      <p>{info.talkShortcut ? `To talk at any time, press ${info.talkShortcut}. The microphone is off the rest of the time.` : 'Other apps use every talk shortcut. Use “Talk to Saathi” from the icon near the clock.'}</p>
      {info.speed && <p>Last answer started after <b>{sec(info.speed.heard)}</b>: your words {sec(info.speed.words)}, understanding {sec(info.speed.understood - info.speed.words)}, making the voice {sec(info.speed.voice - info.speed.understood)}, starting the sound {sec(info.speed.heard - info.speed.voice)}.</p>}
      <div className="links">
        <button onClick={() => void test()}>Hear a sample</button>
        <button onClick={() => void window.saathi.mute(!info.muted)}>{info.muted ? 'Turn reminders on' : 'Mute reminders today'}</button>
      </div>
      <p role="status">{message}</p>
    </section>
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
        <h2>Slack</h2>
        <p>Connected to {slack.team}. {paused ? 'Paused: Saathi is not reading any chat.' : 'Saathi reads new messages only in the chats you tick.'}</p>
        {slack.message && <p className="late" role="status">{slack.message} Saathi will keep trying.</p>}
        <Chats />
        <div className="links"><button onClick={() => void window.saathi.pauseSlack(!paused)}>{paused ? 'Start reading again' : 'Pause Slack'}</button><button onClick={() => { setMessage(''); void window.saathi.slackDisconnect() }}>Disconnect Slack</button></div>
      </section>
    )
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void connect() }}>
      <h2>Slack</h2>
      <p>Paste your User OAuth Token. The steps are in docs/slack.md.</p>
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
