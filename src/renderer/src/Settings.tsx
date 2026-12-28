import { useState } from 'react'
import { due } from '../../core/format'
import type { Background, BriefInfo, Info, VoiceMode } from '../../core/types'

/** Each name in the menu opens only its own few choices. */
const SECTIONS = ['Morning brief', 'Voice and reminders', 'Run in background', 'Your name', 'Shortcuts', 'Privacy'] as const
export type Section = (typeof SECTIONS)[number]

export function Settings({ info, section, onSection }: { info: Info; section: Section; onSection: (s: Section) => void }) {
  return (
    <div className="settings split">
      <div className="menu" role="tablist" aria-label="Settings" aria-orientation="vertical">
        {SECTIONS.map((s) => <button key={s} role="tab" aria-selected={s === section} onClick={() => onSection(s)}>{s}</button>)}
      </div>
      <div className="pane" role="tabpanel" aria-label={section} key={section}>
        {section === 'Morning brief' && <Brief brief={info.brief} on={info.background.on} login={info.background.login} />}
        {section === 'Voice and reminders' && <Reminders info={info} />}
        {section === 'Run in background' && <Running info={info} />}
        {section === 'Your name' && <Names key={info.names} names={info.names} />}
        {section === 'Shortcuts' && <Shortcuts info={info} />}
        {section === 'Privacy' && <Privacy />}
      </div>
    </div>
  )
}

function Brief({ brief, on, login }: { brief: BriefInfo; on: boolean; login: boolean | null }) {
  const set = (change: Partial<Omit<BriefInfo, 'next'>>): void => void window.saathi.setBrief(change)
  return (
    <section>
      <div className="status-row">
        <div>
          <h2 className={brief.on ? 'on' : undefined}>Morning brief</h2>
          <p>Once a day, Saathi speaks by itself and tells you what you promised for that day.</p>
        </div>
        <button className={brief.on ? undefined : 'go'} onClick={() => set({ on: !brief.on })}>{brief.on ? 'Turn off' : 'Turn on'}</button>
      </div>
      <div className="when">
        <label htmlFor="brief-time">Time</label>
        <input id="brief-time" type="time" value={brief.time} onChange={(e) => e.target.value && set({ time: e.target.value })} />
        <label htmlFor="brief-days">Days</label>
        <select id="brief-days" value={brief.weekdays ? 'weekdays' : 'all'} onChange={(e) => set({ weekdays: e.target.value === 'weekdays' })}>
          <option value="all">Every day</option>
          <option value="weekdays">Monday to Friday</option>
        </select>
      </div>
      {brief.on && <p role="status">Next brief: <b>{due(brief.next).text}</b></p>}
      <p>{login === false
        ? <>Saathi must be running at that time. <button className="link" onClick={() => void window.saathi.setBackground('login', true)}>Start it with Windows</button></>
        : 'If the laptop is closed then, you hear it when you open the laptop, up to 4 hours later.'}</p>
      <div className="links"><button disabled={!on} onClick={() => void window.saathi.hearBrief()}>Hear it now</button></div>
    </section>
  )
}

function Shortcuts({ info }: { info: Info }) {
  return (
    <section>
      <h2>Shortcuts</h2>
      <dl className="keys">
        <dt>{info.talkShortcut ? <kbd>{info.talkShortcut}</kbd> : 'Not available'}</dt>
        <dd>{info.talkShortcut ? 'Talk to Saathi, in any app. The microphone is off the rest of the time.' : 'Other apps use every talk shortcut. Use the Talk button instead.'}</dd>
        <dt><kbd>{info.shortcut}</kbd></dt>
        <dd>{info.shortcutOk ? 'Save a promise: select a message in any app, then press this.' : 'Another app is already using this. Close that app and restart Saathi, or use “Add a promise”.'}</dd>
      </dl>
    </section>
  )
}

function Privacy() {
  return (
    <section>
      <h2>Privacy</h2>
      <p>Promises are stored on this computer. Messages you select, new messages in the Slack chats you choose, what you say while “Listening” is shown or when you interrupt Saathi, the words Saathi speaks, and the text of emails it writes are sent to Sarvam. Your files are not. Recordings are not saved. Saathi does not watch your typing or read anything else.</p>
    </section>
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
      <h2>Voice and reminders</h2>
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
      {info.speed && <p>Last answer started after <b>{sec(info.speed.heard)}</b>: your words {sec(info.speed.words)}, understanding {sec(info.speed.understood - info.speed.words)}, making the voice {sec(info.speed.voice - info.speed.understood)}, starting the sound {sec(info.speed.heard - info.speed.voice)}.</p>}
      <div className="links">
        <button onClick={() => void test()}>Hear a sample</button>
        <button onClick={() => void window.saathi.mute(!info.muted)}>{info.muted ? 'Turn reminders on' : 'Mute reminders today'}</button>
      </div>
      <p role="status">{message}</p>
    </section>
  )
}
