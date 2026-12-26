import { mkdirSync, writeFileSync } from 'node:fs'
import { SarvamAIClient } from 'sarvamai'
import { expect, it } from 'vitest'
import { speak } from '../src/core/speech'
import type { Language } from '../src/core/speech'
import { transcribe, understand } from '../src/core/voice'
import type { Command } from '../src/core/voice'
import type { Commitment } from '../src/core/types'

const make = (id: string, action: string, person: string): Commitment => ({
  id, direction: 'mine', action, person, dueAt: '2026-12-26T18:00', quote: '', context: '', source: 'slack', app: '', place: '', proof: null, draft: null, status: 'pending', createdAt: '2026-12-26T04:00:00Z'
})
const LIST = [make('a', 'Send budget sheet', 'Bapuni'), make('b', 'Send invoice', 'Priya'), make('c', 'Call the design team', 'Rahul')]

// Spoken by Bulbul, heard by Saaras, understood by Sarvam 105B. The reminder on screen is "a".
const CASES: [Language, string, Command][] = [
  ['hi-IN', 'हो गया, भेज दिया।', { intent: 'done', id: 'a' }],
  ['hi-IN', 'दस मिनट बाद याद दिलाना।', { intent: 'snooze', id: 'a', minutes: 10 }],
  ['hi-IN', 'आधे घंटे बाद बताना।', { intent: 'snooze', id: 'a', minutes: 30 }],
  ['hi-IN', 'कल सुबह याद दिलाना।', { intent: 'snooze_tomorrow', id: 'a' }],
  ['hi-IN', 'उसके लिए mail ready करो, formal style में।', { intent: 'write_email', id: 'a' }],
  ['hi-IN', 'Priya वाला invoice भेज दिया है।', { intent: 'done', id: 'b' }],
  ['hi-IN', 'आज मेरा क्या pending है?', { intent: 'list' }],
  ['hi-IN', 'याद रखना, कल Amit को contract भेजना है।', { intent: 'remember' }],
  ['en-IN', 'Remind me in one hour.', { intent: 'snooze', id: 'a', minutes: 60 }],
  ['en-IN', 'Write an email to Priya for the invoice.', { intent: 'write_email', id: 'b' }],
  ['hi-IN', 'ये किसको भेजना है?', { intent: 'about', id: 'a' }],
  ['hi-IN', 'Invoice कब तक भेजना है?', { intent: 'about', id: 'b' }],
  ['hi-IN', 'वो Amit के लिए है।', { intent: 'set_person', id: 'a', person: 'Amit' }],
  ['od-IN', 'ହୋଇଗଲା, ମୁଁ ପଠାଇଦେଇଛି।', { intent: 'done', id: 'a' }],
  ['od-IN', 'ଦଶ ମିନିଟ୍ ପରେ ମନେ ପକାଇଦେବ।', { intent: 'snooze', id: 'a', minutes: 10 }]
]

it('hears and understands spoken commands', async () => {
  const key = process.env.SARVAM_API_KEY
  if (!key) throw new Error('Set SARVAM_API_KEY to run this.')
  const save = process.env.SAVE_WAV
  if (save) mkdirSync(save, { recursive: true })
  const rows = await Promise.all(
    CASES.map(async ([language, text, want], i) => {
      await new Promise((r) => setTimeout(r, i * 1500))
      try {
        const wav = Buffer.from(await speak(new SarvamAIClient({ apiSubscriptionKey: key }), { language, text }), 'base64')
        if (save) writeFileSync(`${save}/${i}.wav`, wav)
        const t = Date.now()
        const heard = await transcribe(key, wav, LIST.map((c) => c.person))
        const got = await understand(key, heard.text, LIST, 'a')
        return { ok: JSON.stringify(got) === JSON.stringify(want), line: `${Date.now() - t}ms ${heard.language} “${heard.text}” ${JSON.stringify(got)}` }
      } catch (e) {
        return { ok: false, line: `${text} ${(e as Error).message.slice(0, 200)}` }
      }
    })
  )
  for (const r of rows) console.log(`voice ${r.ok ? 'PASS' : 'FAIL'} ${r.line}`)
  const passed = rows.filter((r) => r.ok).length
  console.log(`voice: ${passed}/${rows.length} correct`)
  expect(passed).toBeGreaterThanOrEqual(13)
})
