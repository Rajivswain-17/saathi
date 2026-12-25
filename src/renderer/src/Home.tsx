import { useCallback, useEffect, useState } from 'react'
import type { Commitment, Info } from '../../core/types'
import { appName, due } from './format'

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

  const shown = items.filter((c) =>
    tab === 'Done' ? c.status === 'done' : c.status === 'pending' && c.direction === (tab === 'Waiting for' ? 'waiting' : 'mine')
  )

  return (
    <main className="home">
      <header>
        <h1>Saathi</h1>
        <button className="go" onClick={() => void window.saathi.openCard()}>Add a promise</button>
      </header>
      <nav aria-label="Sections">
        {TABS.map((t) => (
          <button key={t} aria-current={t === tab ? 'page' : undefined} onClick={() => setTab(t)}>{t}</button>
        ))}
      </nav>
      {info && !info.hasKey && tab !== 'Settings' && (
        <p className="alert">Saathi needs your Sarvam API key to find promises. <button onClick={() => setTab('Settings')}>Add key</button></p>
      )}
      {tab === 'Settings' ? <Settings info={info} onSaved={refresh} /> : shown.length === 0 ? (
        <p className="empty">{EMPTY[tab]}</p>
      ) : (
        <ul className="list">{shown.map((c) => <Row key={c.id} c={c} />)}</ul>
      )}
    </main>
  )
}

function Row({ c }: { c: Commitment }) {
  const when = due(c.dueAt)
  const from = c.app ? `From ${appName(c.app)}` : 'Added by you'
  return (
    <li>
      <div>
        <h2>{c.action}</h2>
        <small>{c.person ? `${c.person} · ` : ''}{from}</small>
        {c.quote && <q>{c.quote}</q>}
      </div>
      <div className="side">
        <strong className={when.late && c.status === 'pending' ? 'late' : ''}>{c.status === 'done' ? 'You marked it done' : when.text}</strong>
        <div className="links">
          {c.status === 'pending'
            ? <button onClick={() => void window.saathi.setStatus(c.id, 'done')}>Mark done</button>
            : <button onClick={() => void window.saathi.setStatus(c.id, 'pending')}>Reopen</button>}
          <button onClick={() => void window.saathi.remove(c.id)}>Delete</button>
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
      <form onSubmit={(e) => { e.preventDefault(); void save() }}>
        <h2>Sarvam API key</h2>
        <p>{info?.hasKey ? 'A key is set. Paste a new one to replace it.' : 'Paste your key from the Sarvam dashboard.'} It is stored encrypted on this computer.</p>
        <div className="keyrow">
          <input id="key" type="password" autoComplete="off" aria-label="Sarvam API key" value={key} onChange={(e) => setKey(e.target.value)} />
          <button className="go" disabled={busy || key.trim().length < 8}>{busy ? 'Checking…' : 'Save key'}</button>
        </div>
        <p role="status">{message}</p>
      </form>
      <section>
        <h2>Shortcut</h2>
        <p>{info?.shortcutOk === false
          ? `Another app is already using ${info.shortcut}. Close that app and restart Saathi, or use “Add a promise”.`
          : `Select a message in any app and press ${info?.shortcut ?? 'Ctrl+Shift+Space'}.`}</p>
      </section>
      <section>
        <h2>Your data</h2>
        <p>Promises are stored on this computer. The message you select is sent to Sarvam to find the promise in it. Saathi does not watch your typing or read other messages.</p>
      </section>
    </div>
  )
}
