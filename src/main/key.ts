import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const file = (): string => join(app.getPath('userData'), 'sarvam.key')

/** The key is encrypted by Windows for this user. An environment variable is used only in development. */
export function loadKey(): string {
  try {
    if (existsSync(file())) return safeStorage.decryptString(readFileSync(file()))
  } catch {
    console.error('The saved Sarvam key could not be opened.')
  }
  return app.isPackaged ? '' : (process.env.SARVAM_API_KEY ?? '')
}

export function saveKey(key: string): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer cannot store the key safely.')
  writeFileSync(file(), safeStorage.encryptString(key))
}
