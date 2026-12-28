# Release Saathi for Windows

Use a Windows x64 computer, Node.js 22.13 or newer and a clean checkout of the approved release branch. These builds are unsigned. The app checks the SHA-512 from the same public release as the installer. Protect access to the repository and use a trusted build computer.

## 1. Raise the version

Choose a version higher than the latest published one. For example, to move from 0.1.0 to 0.1.1, run the following.

```powershell
npm version patch --no-git-tag-version
npm pkg get version
```

Use `minor` or `major` in place of `patch` for a larger change. Review and commit both `package.json` and `package-lock.json` on the release branch. The command does not create a Git commit or tag. Use the approved commit for the build and tag.

Keep the application ID `app.saathi.desktop`, product name `Saathi`, per-user NSIS install and existing user data path. Existing installations keep their database, settings and Windows-encrypted keys and logins. Use the same Gmail client configuration as the previous build. Keep credentials outside the project and out of release attachments.

## 2. Build and check

```powershell
npm ci
npm run typecheck
npm test
npm run build
npm run installer
```

Stop if a command fails. The installer command uses `--publish never`. It does not upload files or require a GitHub token.

Use these three files from the **same build**.

| File | Purpose |
| --- | --- |
| `dist/Saathi-Setup.exe` | Windows installer |
| `dist/Saathi-Setup.exe.blockmap` | Lets the updater download changed blocks when possible |
| `dist/latest.yml` | Version, file name, size and SHA-512 for the updater |

Check that `latest.yml` has the version you just built and names `Saathi-Setup.exe`. Compare its `sha512` with this command's output.

```powershell
node -e "const fs = require('node:fs'); console.log(require('node:crypto').createHash('sha512').update(fs.readFileSync('dist/Saathi-Setup.exe')).digest('base64'))"
```

Also check that `dist/win-unpacked/resources/app-update.yml` points to GitHub, owner `Rajivswain-17`, repo `saathi`. This file is already inside the installer. Leave it out of the release attachments.

## 3. Publish manually when approved

1. Open [Saathi Releases](https://github.com/Rajivswain-17/saathi/releases) and choose **Draft a new release**.
2. Create a tag like `v0.1.1` at the exact commit you built. The version after `v` must match both `package.json` and `latest.yml`.
3. Add release notes. Attach all three files above, keeping their exact names. Wait for each upload to finish. Do not edit the manifest or mix files from different builds.
4. Leave **Set as a pre-release** unchecked. Choose **Set as the latest release**. Save as a draft until the owner approves publishing.
5. Publish the complete release together. Check that all three assets are publicly downloadable. Keep older releases available. For a correction, raise the version again and make a fresh release.

## 4. Check an upgrade

The first version with this feature must be installed manually. Older versions without the updater cannot fetch it. A full test needs a higher stable version on GitHub.

- Install the earlier update-capable version with `Saathi-Setup.exe` on a test Windows profile. Create a sample promise and change a setting. Use test accounts for connected services.
- Open **Settings → General**. After the newer version is published, click **Check for updates**. Expect **Downloading**, then **Ready**. You can keep working during the download.
- While listening, speaking or editing an email, try **Restart now**. Saathi should stay open. Finish the activity. It should restart only after another click.
- On a second test installation, choose **Later**. Close the window and reopen it from the tray. It should still be the previous version. Choose **Quit** from the tray and wait for installation. Saathi should stay closed until you start it.
- In both cases confirm the new version under **General**, the sample promise and settings, and access to the same saved connections. Check again and expect **You have the newest version**.
- Offline, check again. Expect **Could not check. Try again later.** in General with no error window. If the reader cannot close safely, Saathi skips installation on that exit. Open it again and retry.
