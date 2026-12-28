/** The parts of a key press that a shortcut needs. A browser's KeyboardEvent fits. */
export interface Keys {
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
  code: string
}

/** `keys` is what to show. `shortcut` is set once the combination is complete and allowed, and `problem` says why it is not. */
export interface Pressed {
  keys: string[]
  shortcut: string | null
  problem: string
}

const NAMED: Record<string, string> = {
  Space: 'Space', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Backquote: '`', Minus: '-', Equal: '=',
  BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right'
}
const keyOf = (code: string): string | null => /^Key([A-Z])$/.exec(code)?.[1] ?? /^Digit(\d)$/.exec(code)?.[1] ?? /^(F(?:[1-9]|1\d|2[0-4]))$/.exec(code)?.[1] ?? NAMED[code] ?? null
/** Windows or most apps need these. */
const TAKEN = ['Alt+F4', 'Alt+Space', 'Control+Shift+S', 'Control+Shift+T', 'Control+Shift+N', 'Control+Shift+V', 'Control+Shift+Z', 'F1', 'F5', 'F11', 'F12']
const isF = (key: string): boolean => /^F\d/.test(key)

/** Reads one key press while the user chooses a shortcut. */
export function press(e: Keys): Pressed {
  const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter((m) => m !== false)
  const key = keyOf(e.code)
  const shown = [...mods, ...(key ? [key] : [])].map((k) => (k === 'Control' ? 'Ctrl' : k))
  if (e.metaKey) return { keys: ['Win', ...shown], shortcut: null, problem: 'Windows keeps the Win key for itself. Try Ctrl, Alt or Shift.' }
  if (!key) return { keys: shown, shortcut: null, problem: '' }
  const shortcut = [...mods, key].join('+')
  if (TAKEN.includes(shortcut)) return { keys: shown, shortcut: null, problem: 'Windows or your other apps need that one. Try another.' }
  // Ctrl+C or a plain letter would stop working in every other app.
  const strong = mods.filter((m) => m !== 'Shift').length
  if (!isF(key) && !(key === 'Space' || key === 'Insert' ? strong >= 1 : strong >= 1 && mods.length >= 2)) {
    return { keys: shown, shortcut: null, problem: strong ? 'Your other apps use that one. Hold two of Ctrl, Alt and Shift, such as Ctrl+Alt+S.' : 'Hold Ctrl or Alt too, so that normal typing still works.' }
  }
  return { keys: shown, shortcut, problem: '' }
}

/** True for a shortcut that `press` could have made. */
export function isShortcut(value: string): boolean {
  const parts = value.split('+')
  const key = parts.at(-1)!
  const code = /^[A-Z]$/.test(key) ? `Key${key}` : /^\d$/.test(key) ? `Digit${key}` : isF(key) ? key : Object.keys(NAMED).find((c) => NAMED[c] === key) ?? ''
  return press({ ctrlKey: parts.includes('Control'), altKey: parts.includes('Alt'), shiftKey: parts.includes('Shift'), metaKey: false, code }).shortcut === value
}

export const readable = (shortcut: string): string => shortcut.replace('Control', 'Ctrl')
