import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

type Name = 'sarvam' | 'slack' | 'gmail'
const file = (name: Name): string => join(app.getPath('userData'), `${name}.key`)

/** Secrets are encrypted by Windows for this user. Environment variables are used only in development. */
export function loadSecret(name: Name): string {
  try {
    if (existsSync(file(name))) return safeStorage.decryptString(readFileSync(file(name)))
  } catch {
    console.error(`The saved ${name} key could not be opened.`)
  }
  if (app.isPackaged) return ''
  return { sarvam: process.env.SARVAM_API_KEY, slack: process.env.SLACK_USER_TOKEN, gmail: undefined }[name] ?? ''
}

export function saveSecret(name: Name, value: string): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer cannot store the key safely.')
  writeFileSync(file(name), safeStorage.encryptString(value))
}

export function deleteSecret(name: Name): void {
  rmSync(file(name), { force: true })
}
