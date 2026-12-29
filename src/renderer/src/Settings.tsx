import { useCallback, useEffect, useState } from 'react'
import { press, readable } from '../../core/shortcut'
import { due } from '../../core/format'
import { UpdateSettings } from './Updates'
import type { Background, BriefInfo, Info, VoiceMode } from '../../core/types'

/** Each name in the menu opens only its own few choices. */
const SECTIONS = ['General', 'Morning brief', 'Voice and reminders', 'Your name', 'Shortcuts', 'Privacy'] as const
export type Section = (typeof SECTIONS)[number]

export function Settings({ info, section, onSection }: { info: Info; section: Section; onSection: (s: Section) => void }) {
  return (
    <div className="settings split">
      <div className="menu" role="tablist" aria-label="Settings" aria-orientation="vertical">
        {SECTIONS.map((s) => <button key={s} role="tab" aria-selected={s === section} onClick={() => onSection(s)}>{s}</button>)}
      </div>
      <div className="pane" role="tabpanel" aria-label={section} key={section}>
        {section === 'General' && <Running info={info} />}
        {section === 'Morning brief' && <Brief brief={info.brief} on={info.background.on} login={info.background.login} />}
        {section === 'Voice and reminders' && <Reminders info={info} />}
        {section === 'Your name' && <Names key={info.names} names={info.names} />}
        {section === 'Shortcuts' && <Shortcuts info={info} />}
        {section === 'Privacy' && <Privacy enabled={info.checkDocuments} />}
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
      <p>Click a shortcut, then press the keys you want.</p>
      <Shortcut which="talk" title="Talk to Saathi" text="Works in any app. The microphone is off the rest of the time." keys={info.talkShortcut} own={info.ownShortcuts.talk} />
      <Shortcut which="capture" title="Save a promise" text="Select a message in any app, then press it." keys={info.shortcutOk ? info.shortcut : ''} own={info.ownShortcuts.capture} />
    </section>
  )
}

const Caps = ({ keys }: { keys: string[] }) => <>{keys.map((k) => <kbd key={k}>{k}</kbd>)}</>

const IDEAS = ['F8', 'Control+Space', 'Control+Alt+S']

/** Shows the keys, and records new ones after a click. Keys stay on screen after they are released, so they can be pressed one by one. */
function Shortcut({ which, title, text, keys, own }: { which: 'talk' | 'capture'; title: string; text: string; keys: string; own: boolean }) {
  const [held, setHeld] = useState<string[] | null>(null)
  const [message, setMessage] = useState('')
  const picking = held !== null
  const save = useCallback(async (shortcut: string | null): Promise<void> => {
    const r = await window.saathi.setShortcut(which, shortcut)
    setMessage(r.message)
    // After a refusal the user can try again at once.
    setHeld(r.ok ? null : [])
    if (!r.ok) await window.saathi.pickShortcut(true)
  }, [which])
  useEffect(() => {
    if (!picking) return
    void window.saathi.pickShortcut(true)
    let saved = false
    const start = { ctrlKey: false, altKey: false, shiftKey: false }
    let mods = start
    const down = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat || saved) return
      if (e.code === 'Escape') {
        setMessage('')
        return setHeld(null)
      }
      // The Win key opens the Start menu, so it is never part of a shortcut. The keys pressed before it stay.
      if (e.key === 'Meta' || e.metaKey) return setMessage(press({ ...mods, metaKey: true, code: '' }).problem)
      mods = { ctrlKey: mods.ctrlKey || e.ctrlKey, altKey: mods.altKey || e.altKey, shiftKey: mods.shiftKey || e.shiftKey }
      const p = press({ ...mods, metaKey: false, code: e.code })
      setHeld(p.keys)
      if (p.shortcut) {
        saved = true
        void save(p.shortcut).finally(() => { saved = false; mods = start })
        return
      }
      setMessage(p.problem || 'Now press one more key, such as S.')
      // A combination that cannot be used stays visible. The next key starts a new one.
      if (p.problem) mods = start
    }
    const up = (e: KeyboardEvent): void => e.preventDefault()
    // In another window the old shortcuts work, and coming back continues here.
    const away = (): void => void window.saathi.pickShortcut(false)
    const back = (): void => void window.saathi.pickShortcut(true)
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', away)
    window.addEventListener('focus', back)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', away)
      window.removeEventListener('focus', back)
      void window.saathi.pickShortcut(false)
    }
  }, [picking, save])
  return (
    <div className="shortcut">
      <div><h3>{title}</h3><p>{text}</p></div>
      <button className="keycaps" aria-label={`${title}: ${keys || 'not available'}. Click to change`} aria-pressed={picking} onClick={(e) => { e.currentTarget.blur(); setMessage(''); setHeld([]) }}>
        {held === null ? keys ? <Caps keys={keys.split('+')} /> : 'Choose keys' : held.length ? <Caps keys={held} /> : 'Press your keys'}
      </button>
      {(picking || own || message) && (
        <p className="note"><span role="status">{message || (picking ? 'Press the keys together or one by one.' : '')}</span>{own && !picking && <button className="link" onClick={() => void save(null)}>Use the usual one</button>}</p>
      )}
      {picking && (
        <div className="ideas">Or choose {IDEAS.map((s) => <button key={s} onClick={() => void save(s)}><Caps keys={readable(s).split('+')} /></button>)}<button className="link" onClick={() => { setMessage(''); setHeld(null) }}>Cancel</button></div>
      )}
    </div>
  )
}

function Privacy({ enabled }: { enabled: boolean }) {
  return (
    <section>
      <h2>Privacy</h2>
      <p>Promises are stored on this computer. Messages you select, new messages in the Slack chats you choose, what you say while “Listening” is shown or when you interrupt Saathi, the words Saathi speaks, and the text of emails it writes are sent to Sarvam. Recordings are not saved.</p>
      <p>WhatsApp Desktop, Discord Desktop, Instagram Direct and LinkedIn in Chrome (chat box or full Messaging thread) are off by default. If you turn one on in Connections, Saathi checks the chat open in front of you. New messages and up to three earlier ones go to Sarvam. It skips the typing box. Only the promise you choose to remember is stored, without the chat excerpt.</p>
      <p>Gmail promise detection is off by default. If enabled, up to 2,000 characters of new sent text go to Sarvam. Saathi skips inbox mail and attachments and tries to remove quotes and signatures. Only times and message IDs track progress. Remember keeps the task, recipient and deadline without the email.</p>
      <fieldset className="chats">
        <legend>Checking attachments</legend>
        <p>Saathi compares the name, type and size of a file with your promise. That happens on this computer.</p>
        <label><input type="checkbox" checked={enabled} onChange={(e) => void window.saathi.checkDocuments(e.target.checked)} />Also check what is inside, with Sarvam Document AI</label>
        <p>{enabled
          ? 'On: a PDF or picture is uploaded to Sarvam as soon as it is attached, even if you never send the email. Sarvam keeps uploaded files for 45 days.'
          : 'Off: your files leave this computer only when you save a draft or send an email. If you turn it on, Sarvam keeps uploaded files for 45 days.'}</p>
      </fieldset>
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
            : 'Chat readers, reminders, the microphone and the shortcuts are off. Your promises are kept.'}</p>
        </div>
        <button className={b.on ? undefined : 'go'} onClick={set('on')}>{b.on ? 'Disable' : 'Enable'}</button>
      </div>
      <fieldset className="chats">
        <legend>Show and start</legend>
        <label><input type="checkbox" checked={b.quiet} onChange={set('quiet')} />Start without opening this window</label>
        <label><input type="checkbox" checked={b.tray} onChange={set('tray')} />Show the icon near the clock</label>
        {!b.tray && <p>To open this window again, start Saathi once more.</p>}
        <label><input type="checkbox" disabled={b.login === null} checked={b.login === true} onChange={set('login')} />Start with Windows</label>
        {b.login === null && <p>Starting with Windows works after Saathi is installed.</p>}
      </fieldset>
      <UpdateSettings updates={info.updates} />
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
        <legend>Hands-free</legend>
        <p>Saathi listens only when you press Talk or your shortcut. Press it again when you have finished speaking.</p>
        <label><input type="checkbox" checked={info.autoListen} onChange={() => void window.saathi.setAutoListen(!info.autoListen)} />Listen by itself after Saathi speaks. Best with earphones</label>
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
