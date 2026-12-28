import type { AppUpdater } from 'electron-updater'
import type { CardState, UpdateStatus } from '../core/types'

const START_DELAY = 10_000
const SIX_HOURS = 6 * 60 * 60_000

/** win-unpacked is packaged too. Only the NSIS installation has the uninstaller. */
export function installedWindowsApp(env: { packaged: boolean; platform: string; test: boolean; hasUninstaller: boolean }): boolean {
  return env.packaged && env.platform === 'win32' && !env.test && env.hasUninstaller
}

export function updateBusy(activity: {
  talking: boolean; speaking: boolean; phase: CardState['phase']; mailWaits: boolean; sending: boolean
}): boolean {
  return activity.talking || activity.speaking || activity.sending || activity.mailWaits ||
    activity.phase === 'working' || activity.phase === 'email'
}

type Client = Pick<AppUpdater, 'autoDownload' | 'autoInstallOnAppQuit' | 'autoRunAppAfterInstall' |
  'allowDowngrade' | 'allowPrerelease' | 'disableWebInstaller' | 'logger' | 'downloadUpdate' | 'quitAndInstall'> & {
  on(event: 'error', listener: (error: Error) => void): void
  checkForUpdates(): Promise<{
    isUpdateAvailable: boolean
    updateInfo: { files: Array<{ url: string; sha512: string }> }
  } | null>
}

/** Only the main process can select a release, download it or start its installer. */
export class AppUpdates {
  private state: UpdateStatus['state'] = 'disabled'
  private choice: 'later' | 'restart' | null = null
  private client?: Client
  private timer?: NodeJS.Timeout
  private stopped = false

  constructor(
    private version: string,
    private create: (() => Client) | null,
    private changed: () => void,
    private busy: () => boolean,
    private quit: () => void
  ) {
    if (!create) return
    this.state = 'idle'
    this.timer = setTimeout(() => {
      this.timer = setInterval(() => void this.check(), SIX_HOURS)
      void this.check()
    }, START_DELAY)
  }

  status(): UpdateStatus {
    return { version: this.version, state: this.state, later: this.choice === 'later' }
  }

  private set(state: UpdateStatus['state']): void {
    if (this.stopped) return
    this.state = state
    this.changed()
  }

  async check(): Promise<void> {
    if (this.stopped || !this.create || !['idle', 'current', 'error'].includes(this.state)) return
    this.set('checking')
    try {
      if (!this.client) {
        const client = this.create()
        client.logger = null
        client.allowDowngrade = false
        client.allowPrerelease = false
        client.disableWebInstaller = true
        // Download automatically below, after checking that the expected file has a SHA-512.
        client.autoDownload = false
        // The library's own quit handler cannot wait for the reader and database.
        client.autoInstallOnAppQuit = false
        client.autoRunAppAfterInstall = false
        // The same failure also rejects checkForUpdates or downloadUpdate. Never show a dialog.
        client.on('error', () => {})
        this.client = client
      }
      const result = await this.client.checkForUpdates()
      if (this.stopped) return
      if (!result) return this.set('error')
      if (!result.isUpdateAvailable) return this.set('current')
      const files = result.updateInfo.files
      const file = files[0]
      if (files.length !== 1 || file?.url !== 'Saathi-Setup.exe' || !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512)) {
        return this.set('error')
      }
      this.set('downloading')
      // electron-updater checks the downloaded bytes against latest.yml before resolving.
      const paths = await this.client.downloadUpdate()
      this.set(paths.length ? 'ready' : 'error')
    } catch {
      this.set('error')
    }
  }

  later(): void {
    if (this.stopped || this.state !== 'ready') return
    this.choice = 'later'
    this.changed()
  }

  restart(): boolean {
    // Do not queue a restart for the moment a conversation or email ends.
    if (this.stopped || this.state !== 'ready' || this.busy()) return false
    this.choice = 'restart'
    this.quit()
    return true
  }

  /** Called at before-quit. Run the returned action only on a clean exit, after releasing files. */
  stop(): (() => void) | null {
    if (this.stopped) return null
    this.stopped = true
    clearTimeout(this.timer)
    const client = this.client
    if (!client || this.state !== 'ready' || !this.choice) return null
    const restart = this.choice === 'restart'
    return () => {
      if (restart && this.busy()) return
      // Silent installation. Only an explicit Restart now may reopen the app.
      client.quitAndInstall(true, restart)
    }
  }
}
