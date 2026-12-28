import { useState } from 'react'
import type { UpdateStatus } from '../../core/types'

const messages: Record<UpdateStatus['state'], string> = {
  disabled: 'Updates work after you install Saathi on Windows.',
  idle: 'Saathi checks for updates automatically.',
  checking: 'Checking for updates…',
  current: 'You have the newest version',
  downloading: 'Downloading',
  ready: 'Ready',
  error: 'Could not check. Try again later.'
}

function Restart() {
  const [blocked, setBlocked] = useState(false)
  return (
    <>
      <button className="go" onClick={async () => setBlocked(!(await window.saathi.restartUpdate()))}>Restart now</button>
      {blocked && <span role="status">Finish your conversation or email, then try again.</span>}
    </>
  )
}

export function UpdateBar({ updates }: { updates: UpdateStatus }) {
  if (updates.state !== 'ready' || updates.later) return null
  return (
    <div className="update-bar">
      <strong role="status">New version ready</strong>
      <Restart />
      <button title="Install when you quit Saathi" onClick={() => void window.saathi.laterUpdate()}>Later</button>
    </div>
  )
}

export function UpdateSettings({ updates }: { updates: UpdateStatus }) {
  const { version, state, later } = updates
  return (
    <div className="update-settings">
      <div>
        <h2>Saathi version {version}</h2>
        <p role="status">{messages[state]}</p>
        {later && <p>It will install when you quit Saathi.</p>}
      </div>
      <button disabled={state === 'disabled' || state === 'checking' || state === 'downloading' || state === 'ready'}
        onClick={() => void window.saathi.checkUpdates()}>Check for updates</button>
      {later && <Restart />}
    </div>
  )
}
