import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import { parseClient } from './src/core/gmail'

// React's live reload needs an inline script. Only the dev server allows it.
const devCsp: Plugin = {
  name: 'dev-csp',
  apply: 'serve',
  transformIndexHtml: (html) => html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
}

/**
 * With this file, everybody who installs the app connects Gmail with one click. It stays outside the project,
 * so it cannot be committed. Without it, each user chooses their own file.
 */
const googleFile = process.env.SAATHI_GOOGLE_FILE ?? join(homedir(), '.saathi', 'google-client.json')
const google = existsSync(googleFile) ? JSON.stringify(parseClient(readFileSync(googleFile, 'utf8'))) : ''
console.log(google ? 'Gmail: one-click sign-in is included.' : 'Gmail: no Google file found, so users choose their own.')

export default defineConfig({
  main: { define: { __GOOGLE_CLIENT__: JSON.stringify(google) }, build: { rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].js' } } } },
  preload: { build: { rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].js' } } } },
  renderer: { plugins: [react(), devCsp] }
})
