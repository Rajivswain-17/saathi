import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { UpdateBar, UpdateSettings } from '../src/renderer/src/Updates'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppUpdates, installedWindowsApp, updateBusy } from '../src/main/updates'

const file = { url: 'Saathi-Setup.exe', sha512: 'a'.repeat(86) + '==' }
const release = { isUpdateAvailable: true, updateInfo: { files: [file] } }

function setup(enabled = true) {
  vi.useFakeTimers()
  const client = {
    autoDownload: true, autoInstallOnAppQuit: true, autoRunAppAfterInstall: true,
    allowDowngrade: true, allowPrerelease: true, disableWebInstaller: false, logger: null,
    on: vi.fn(),
    checkForUpdates: vi.fn(async () => release),
    downloadUpdate: vi.fn(async () => ['Saathi-Setup.exe']),
    quitAndInstall: vi.fn()
  }
  const create = vi.fn(() => client)
  const changed = vi.fn()
  const quit = vi.fn()
  const busy = vi.fn(() => false)
  const updates = new AppUpdates('0.1.0', enabled ? create : null, changed, busy, quit)
  return { updates, create, client, changed, quit, busy }
}

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('Windows updates', () => {
  it('does not load an updater in development, tests, other platforms or an unpacked folder', async () => {
    const installed = { packaged: true, platform: 'win32', test: false, hasUninstaller: true }
    expect(installedWindowsApp(installed)).toBe(true)
    for (const change of [{ packaged: false }, { test: true }, { platform: 'linux' }, { hasUninstaller: false }]) {
      expect(installedWindowsApp({ ...installed, ...change })).toBe(false)
    }
    const { updates, create } = setup(false)
    await updates.check()
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000)
    expect(create).not.toHaveBeenCalled()
    expect(updates.status()).toMatchObject({ version: '0.1.0', state: 'disabled' })
  })

  it('checks shortly after startup and every six hours, without downloading the current version', async () => {
    const { updates, client } = setup()
    client.checkForUpdates.mockResolvedValue({ ...release, isUpdateAvailable: false })
    expect(client.checkForUpdates).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(client.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(updates.status().state).toBe('current')
    await vi.advanceTimersByTimeAsync(6 * 60 * 60_000 - 1)
    expect(client.checkForUpdates).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(client.checkForUpdates).toHaveBeenCalledTimes(2)
    expect(client.downloadUpdate).not.toHaveBeenCalled()
    expect(updates.stop()).toBeNull()
    await vi.advanceTimersByTimeAsync(6 * 60 * 60_000)
    expect(client.checkForUpdates).toHaveBeenCalledTimes(2)
  })

  it('waits for the verified download, ignores overlapping checks and never restarts on its own', async () => {
    const { updates, client, quit, changed } = setup()
    let finish!: (files: string[]) => void
    client.downloadUpdate.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    const first = updates.check()
    expect(updates.status().state).toBe('checking')
    await vi.advanceTimersByTimeAsync(0)
    expect(updates.status().state).toBe('downloading')
    expect(updates.restart()).toBe(false)
    updates.later()
    await updates.check()
    finish(['Saathi-Setup.exe'])
    await first
    expect(updates.status()).toEqual({ version: '0.1.0', state: 'ready', later: false })
    expect(changed).toHaveBeenCalled()
    expect(client.autoInstallOnAppQuit).toBe(false)
    expect(client.autoRunAppAfterInstall).toBe(false)
    await vi.advanceTimersByTimeAsync(12 * 60 * 60_000)
    expect(client.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(client.downloadUpdate).toHaveBeenCalledTimes(1)
    expect(quit).not.toHaveBeenCalled()
    expect(updates.stop()).toBeNull()
    expect(client.quitAndInstall).not.toHaveBeenCalled()
  })

  it('Later only installs at quit and does not open Saathi again', async () => {
    const { updates, client, quit } = setup()
    await updates.check()
    updates.later()
    expect(updates.status().later).toBe(true)
    expect(quit).not.toHaveBeenCalled()
    expect(client.quitAndInstall).not.toHaveBeenCalled()
    const install = updates.stop()
    expect(client.quitAndInstall).not.toHaveBeenCalled()
    install?.()
    expect(client.quitAndInstall).toHaveBeenCalledWith(true, false)
    expect(updates.stop()).toBeNull()
  })

  it('restarts only on a fresh click after sending, even when Later was chosen first', async () => {
    const { updates, client, quit, busy } = setup()
    await updates.check()
    updates.later()
    busy.mockReturnValue(updateBusy({ talking: false, speaking: false, phase: 'sent', mailWaits: false, sending: true }))
    expect(updates.restart()).toBe(false)
    busy.mockReturnValue(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(quit).not.toHaveBeenCalled()
    expect(updates.restart()).toBe(true)
    expect(quit).toHaveBeenCalledTimes(1)
    const install = updates.stop()
    expect(client.quitAndInstall).not.toHaveBeenCalled()
    install?.()
    expect(client.quitAndInstall).toHaveBeenCalledWith(true, true)
  })

  it('protects listening, spoken reminders, writing, editing and a hidden email', () => {
    const idle = { talking: false, speaking: false, phase: 'input', mailWaits: false, sending: false } as const
    expect(updateBusy(idle)).toBe(false)
    for (const activity of [{ talking: true }, { speaking: true }, { phase: 'working' }, { phase: 'email' }, { mailWaits: true }] as const) {
      expect(updateBusy({ ...idle, ...activity })).toBe(true)
    }
  })

  it.each(['offline', 'no published GitHub release (404)'])('handles %s quietly and allows retry', async (reason) => {
    const { updates, client, quit } = setup()
    client.checkForUpdates.mockRejectedValueOnce(new Error(reason))
    await updates.check()
    expect(updates.status().state).toBe('error')
    expect(client.downloadUpdate).not.toHaveBeenCalled()
    expect(quit).not.toHaveBeenCalled()
    await updates.check()
    expect(updates.status().state).toBe('ready')
  })

  it('requires the installer and its hash, and rejects a failed integrity check', async () => {
    const { updates, client } = setup()
    for (const invalid of [{ ...file, sha512: '' }, { ...file, url: 'other.exe' }]) {
      client.checkForUpdates.mockResolvedValueOnce({ ...release, updateInfo: { files: [invalid] } })
      await updates.check()
      expect(updates.status().state).toBe('error')
    }
    expect(client.downloadUpdate).not.toHaveBeenCalled()
    client.downloadUpdate.mockRejectedValueOnce(new Error('SHA-512 mismatch'))
    await updates.check()
    expect(updates.status().state).toBe('error')
    expect(updates.restart()).toBe(false)
    expect(updates.stop()).toBeNull()
  })

  it('checks activity again at the last moment before restarting', async () => {
    const { updates, busy, client } = setup()
    await updates.check()
    expect(updates.restart()).toBe(true)
    const install = updates.stop()
    busy.mockReturnValue(true)
    install?.()
    expect(client.quitAndInstall).not.toHaveBeenCalled()
  })

  it('recovers if the updater could not start on the first try', async () => {
    const { updates, create } = setup()
    create.mockImplementationOnce(() => { throw new Error('Unavailable') })
    await updates.check()
    expect(updates.status().state).toBe('error')
    await updates.check()
    expect(updates.status().state).toBe('ready')
  })

  it('does not start a download when a check finishes after quit', async () => {
    const { updates, client } = setup()
    const checking = updates.check()
    expect(updates.stop()).toBeNull()
    await checking
    expect(client.downloadUpdate).not.toHaveBeenCalled()
  })
})

describe('Updates in the main window', () => {
  it('shows the bar only after download and keeps a restart option in General after Later', async () => {
    const { updates } = setup()
    const bar = () => renderToStaticMarkup(createElement(UpdateBar, { updates: updates.status() }))
    expect(bar()).toBe('')
    await updates.check()
    expect(bar()).toContain('New version ready')
    expect(bar()).toContain('Restart now')
    expect(bar()).toContain('Later')
    updates.later()
    expect(bar()).toBe('')
    const general = renderToStaticMarkup(createElement(UpdateSettings, { updates: updates.status() }))
    expect(general).toContain('It will install when you quit Saathi.')
    expect(general).toContain('Restart now')
  })

  it('shows the version and a short answer in General, including failures with no alert bar', () => {
    for (const [state, answer] of [
      ['current', 'You have the newest version'], ['downloading', 'Downloading'],
      ['ready', 'Ready'], ['error', 'Could not check. Try again later.']
    ] as const) {
      const updates = { state, later: false, version: '1.2.3' }
      const general = renderToStaticMarkup(createElement(UpdateSettings, { updates }))
      expect(general).toContain('1.2.3')
      expect(general).toContain('Check for updates')
      expect(general).toContain(answer)
      if (state !== 'ready') expect(renderToStaticMarkup(createElement(UpdateBar, { updates }))).toBe('')
    }
  })
})
