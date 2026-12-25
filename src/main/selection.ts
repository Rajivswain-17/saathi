import { createRequire } from 'node:module'
import type { SelectionHookConstructor, SelectionHookInstance } from 'selection-hook'

let hook: SelectionHookInstance | null | undefined

/**
 * Reads the text selected in the front app. The native hook runs only for the moment of the
 * shortcut, so Saathi never watches typing, the mouse or other selections.
 */
export function readSelection(): { text: string; app: string } | null {
  try {
    if (hook === undefined) {
      const Hook = createRequire(__filename)('selection-hook') as SelectionHookConstructor
      hook = new Hook()
    }
    if (!hook?.start({ selectionPassiveMode: true })) return null
    const s = hook.getCurrentSelection()
    return s?.text.trim() ? { text: s.text, app: s.programName } : null
  } catch (e) {
    console.error('Selection could not be read:', e instanceof Error ? e.message : e)
    hook ??= null
    return null
  } finally {
    try {
      hook?.stop()
    } catch {
      /* already stopped */
    }
  }
}

export function closeSelection(): void {
  hook?.cleanup()
}
