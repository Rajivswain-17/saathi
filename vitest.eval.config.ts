import { defineConfig } from 'vitest/config'
// Calls the real Sarvam API and spends credits. Needs SARVAM_API_KEY.
export default defineConfig({ test: { include: ['tests/**/*.eval.ts'], testTimeout: 90_000, silent: false } })
