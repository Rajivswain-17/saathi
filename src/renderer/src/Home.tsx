import { Welcome } from './Welcome'
import { Companion, DeleteAction, Greeting, Icon, TaskIcon } from './Companions'
import { useCallback, useEffect, useState } from 'react'
import type { Commitment, Edit, Info } from '../../core/types'
import { Connections } from './Connections'
import { Settings, type Section } from './Settings'
import { Signal } from './Signal'
import { UpdateBar } from './Updates'
import { clock, due, madeIn } from '../../core/format'
import { appLabel } from './AppIcon'

const TABS = ['My promises', 'Waiting for', 'Done', 'Connections', 'Settings'] as const
type Tab = (typeof TABS)[number]

type ListTab = Exclude<Tab, 'Connections' | 'Settings'>
const isList = (t: Tab): t is ListTab => t !== 'Connections' && t !== 'Settings'

const EMPTY: Record<ListTab, string> = {
  'My promises': 'No promises yet. Select a message in any app and press the shortcut below, or click Talk and say it.',
  'Waiting for': 'Nobody owes you anything right now.',
  Done: 'Finished promises will appear here.'
}

export function Home() {
  const [tab, setTab] = useState<Tab>('My promises')
  const [items, setItems] = useState<Commitment[]>([])
  const [info, setInfo] = useState<Info | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [section, setSection] = useState<Section>('General')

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
      {info && <UpdateBar updates={info.updates} />}
      {isList(tab) && <Greeting items={items} names={info?.names ?? ''}>
        {info && <button className="brief" onClick={() => { setSection('Morning brief'); setTab('Settings') }}>{info.brief.on ? `Morning brief · ${clock(info.brief.time)}` : 'Set a morning brief'}</button>}
      </Greeting>}
      <nav aria-label="Sections">
        {TABS.map((t) => (
          <button key={t} aria-current={t === tab ? 'page' : undefined} onClick={() => { setTab(t); setSearch(''); setSearchOpen(false) }}>{t}</button>
        ))}
        {info && (
          <button className="power" role="switch" aria-checked={info.background.on} title={info.background.on ? 'Click to disable Saathi' : 'Click to enable Saathi'}
            onClick={() => void window.saathi.setBackground('on', !info.background.on)}><span aria-hidden="true" />{info.background.on ? 'Enabled' : 'Disabled'}</button>
        )}
        {isList(tab) && inTab.length > 0 && (
          <button className="toggle" aria-label="Search promises" aria-expanded={searchOpen}
            onClick={() => { setSearchOpen(!searchOpen); setSearch('') }}><Icon name="search" /></button>
        )}
      </nav>
      <div className="scroll" key={tab}>
      {info && !info.hasKey && tab !== 'Connections' && (
        <p className="alert">Saathi needs your Sarvam API key to find promises. <button onClick={() => setTab('Connections')}>Add key</button></p>
      )}
      {info && !info.background.on && <p className="alert">Saathi is off. It does not read chats, listen or remind you. <button onClick={() => void window.saathi.setBackground('on', true)}>Turn on</button></p>}
      {info?.background.on && info.appChats.error && tab !== 'Connections' && (
        <p className="alert">{info.appChats.error} <button onClick={() => setTab('Connections')}>Connections</button></p>
      )}
      {info?.muted && <p className="alert">Reminders are muted until midnight. <button onClick={() => void window.saathi.mute(false)}>Turn on</button></p>}
      {isList(tab) && inTab.length > 0 && searchOpen && (
        <input autoFocus id="search" className="search" type="search" aria-label="Search promises" placeholder="Search by task, person or message" value={search} onChange={(e) => setSearch(e.target.value)} />
      )}
      {tab === 'Connections' ? info && <Connections info={info} onSaved={refresh} /> : tab === 'Settings' ? info && <Settings info={info} section={section} onSection={setSection} /> : shown.length === 0 ? (
        <p className="empty">{inTab.length ? 'No promise matches your search.' : EMPTY[tab]}</p>
      ) : (
        <ul className="list">{shown.map((c) => <Row key={c.id} c={c} />)}</ul>
      )}
      </div>
      <footer>
        <small>{info?.shortcutOk === false ? 'Shortcut unavailable' : `${(info?.shortcut ?? 'Ctrl+Shift+Space').replaceAll('+', ' + ')} · Capture a promise${info?.talkShortcut ? `   |   ${info.talkShortcut.replaceAll('+', ' + ')} · Talk` : ''}`}</small>
        <div className="actions">
          <button onClick={() => void window.saathi.openCard()}>＋ Add a promise</button>
          <button className="go" disabled={!info?.background.on} onClick={() => void window.saathi.talk()}>Talk</button>
        </div>
      </footer>
    </main>
  )
}

export function Row({ c }: { c: Commitment }) {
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
          {place && <> · {appLabel(c.source, place)}</>}
        </p>
        {c.context && <q>{c.context}</q>}
        {c.quote && <q>{c.context && c.direction === 'mine' ? `You: ${c.quote}` : c.quote}</q>}
      </div>
      <div className="side">
        <strong className={when.late && c.status === 'pending' ? 'late' : ''}>{c.proof ? <span className="verified"><Icon name="check" />Verified in Gmail</span> : c.status === 'done' ? 'You marked it done' : when.late ? `Overdue · ${when.text}` : when.text}</strong>
        {c.proof && <small>Sent to {c.proof.to}{c.proof.file && ` with ${c.proof.file}`}</small>}
        {c.direction === 'waiting' && c.reminderSentAt && <small>Reminder sent · <time dateTime={c.reminderSentAt}>{new Date(c.reminderSentAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</time></small>}
        {c.draft && <small className="draft">In Gmail drafts, not sent yet</small>}
        <div className="links">
          {c.draft && <button className="status" onClick={() => void window.saathi.mailWrite(c.id)}>Open draft</button>}
          {c.status === 'pending' && c.direction === 'mine' && !c.draft && <button onClick={() => void window.saathi.mailWrite(c.id)}>Write email</button>}
          {c.status === 'pending' && c.direction === 'waiting' && when.late && !c.draft && <button onClick={() => void window.saathi.mailWrite(c.id)}>Write reminder</button>}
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
