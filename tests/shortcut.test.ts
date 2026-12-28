import { describe, expect, it } from 'vitest'
import { isShortcut, press, readable } from '../src/core/shortcut'

const keys = (text: string): Parameters<typeof press>[0] => {
  const p = text.split(' ')
  return { ctrlKey: p.includes('ctrl'), altKey: p.includes('alt'), shiftKey: p.includes('shift'), metaKey: p.includes('win'), code: p.at(-1)!.match(/^(ctrl|alt|shift|win)$/) ? 'ControlLeft' : p.at(-1)! }
}

describe('choosing a shortcut', () => {
  it('shows the keys while they are held', () => {
    expect(press(keys('ctrl'))).toEqual({ keys: ['Ctrl'], shortcut: null, problem: '' })
    expect(press(keys('ctrl alt'))).toEqual({ keys: ['Ctrl', 'Alt'], shortcut: null, problem: '' })
  })
  it('accepts safe combinations', () => {
    expect(['ctrl alt KeyS', 'ctrl shift Digit1', 'alt shift KeyT', 'ctrl Space', 'F8', 'ctrl F2', 'ctrl alt ArrowUp'].map((k) => press(keys(k)).shortcut)).toEqual(['Control+Alt+S', 'Control+Shift+1', 'Alt+Shift+T', 'Control+Space', 'F8', 'Control+F2', 'Control+Alt+Up'])
  })
  it('refuses keys that other apps need, and says why', () => {
    for (const k of ['KeyA', 'shift KeyA', 'Space', 'ctrl KeyC', 'ctrl KeyV', 'alt KeyF', 'alt F4', 'alt Space', 'F5', 'win KeyS', 'ctrl shift KeyT']) {
      const p = press(keys(k))
      expect([k, p.shortcut, p.problem !== '']).toEqual([k, null, true])
    }
  })
  it('checks a saved shortcut the same way', () => {
    expect(['Control+Alt+M', 'Control+Shift+Space', 'F8', 'Control+Alt+Up', "Control+Alt+;"].map(isShortcut)).toEqual([true, true, true, true, true])
    expect(['Control+C', 'A', '', 'Control', 'Control+Alt+Delete', 'Alt+Control+M', 'nonsense'].map(isShortcut)).toEqual([false, false, false, false, false, false, false])
    expect(readable('Control+Alt+M')).toBe('Ctrl+Alt+M')
  })
})
