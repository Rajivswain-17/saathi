# Windows updates

The installed Windows app checks [Saathi releases](https://github.com/Rajivswain-17/saathi/releases) 10 seconds after startup and every six hours until an update is ready. It downloads a newer stable version in the background. In **Settings → General**, you can see your version and choose **Check for updates**. If you are offline or there is no release yet, keep using Saathi and try again later. Development builds, tests and the unpacked folder skip these checks.

When **New version ready** appears, choose **Restart now** or **Later**. Finish your conversation or email before restarting. A blocked restart needs another click. **Later** installs quietly when you choose **Quit Saathi** in Settings or **Quit** from the tray. Closing the window with × only hides it. After choosing Later, you can still restart from General.

Saathi stops the chat reader and closes the database before installing. If the reader does not close in five seconds, Saathi skips the installation on that exit. It keeps your promises, settings, encrypted keys and logins in the same Windows user profile. You do not need to uninstall Saathi.

**The installer is unsigned.** Windows may show a warning. `electron-updater` checks the download against the SHA-512 hash in `latest.yml`. This catches a damaged download. It cannot prove who published it if someone replaces both files. Use only the official release. See the [Windows release guide](release.md).
