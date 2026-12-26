import { expect, it } from 'vitest'
import { changeMail, mailRequest, mailWish, writeMail } from '../src/core/compose'
import type { MailFacts, MailWish, Tone } from '../src/core/compose'

const key = process.env.SARVAM_API_KEY ?? ''
const base: MailFacts = {
  promise: { action: 'Send budget sheet', person: 'Bapuni', context: 'Bapuni: Budget sheet kal tak bhej dena', quote: 'Haan, kal shaam tak bhej dunga' },
  person: 'Bapuni', sender: 'Rajiv', attachment: 'Budget Sheet Dec.pdf', tone: 'normal', language: 'English', note: ''
}

const REQUESTS: [string, { tone: Tone; file: string; resume: boolean; person: string; language: string }][] = [
  ['Uske liye mail ready karo formal style mein.', { tone: 'formal', file: '', resume: false, person: '', language: 'English' }],
  ['Okay, make a Gmail ready for him, informal, and send my current resume.', { tone: 'informal', file: '', resume: true, person: '', language: 'English' }],
  ['Bapuni ko mail banao aur budget sheet attach karo.', { tone: 'normal', file: 'budget sheet', resume: false, person: 'Bapuni', language: 'English' }],
  ['Isko Hindi mein ek mail likho.', { tone: 'normal', file: '', resume: false, person: '', language: 'Hindi' }]
]
const WISHES: [string, MailWish['wish']][] = [
  ['Thoda chhota karo.', 'change'], ['Make it more polite.', 'change'], ['Resume bhi lagao.', 'attach'], ['File hata do.', 'remove_file'],
  ['Haan theek hai, bhej do.', 'send'], ['Rehne do, cancel karo.', 'close'], ['Isme likho ki kal call karenge.', 'change']
]

it('understands wishes about an email', async () => {
  let ok = 0
  const total = REQUESTS.length + WISHES.length
  await Promise.all([
    ...REQUESTS.map(async ([said, want], i) => {
      await new Promise((r) => setTimeout(r, i * 1500))
      const { note: _, ...got } = await mailRequest(key, said)
      const same = got.tone === want.tone && got.resume === want.resume && got.person === want.person && got.language === want.language && (want.resume || got.file.toLowerCase() === want.file)
      if (same) ok++
      console.log(`mail ${same ? 'PASS' : 'FAIL'} ${said} ${JSON.stringify(got)}`)
    }),
    ...WISHES.map(async ([said, want], i) => {
      await new Promise((r) => setTimeout(r, 700 + i * 1500))
      const got = await mailWish(key, said)
      if (got.wish === want) ok++
      console.log(`mail ${got.wish === want ? 'PASS' : 'FAIL'} ${said} ${JSON.stringify(got)}`)
    })
  ])
  console.log(`mail wishes: ${ok}/${total} correct`)
  expect(ok).toBeGreaterThanOrEqual(total - 1)
})

it('writes emails from facts only', async () => {
  const show = (name: string, m: { subject: string; body: string }): void => console.log(`mail --- ${name}\nmail SUBJECT ${m.subject}\n${m.body.split('\n').map((l) => `mail | ${l}`).join('\n')}`)
  const [normal, formal, noFile, leave, hindi] = await Promise.all([
    writeMail(key, base),
    writeMail(key, { ...base, tone: 'formal', person: 'Priya Sharma', promise: { action: 'Send client report', person: 'Priya Sharma', context: 'Priya: Client report kal tak bhej dena.', quote: "Haan ma'am, kal 11 baje tak bhej dunga." }, attachment: 'Client_Report_Dec.pdf' }),
    writeMail(key, { ...base, attachment: '' }),
    writeMail(key, { ...base, promise: null, person: 'Sharma Sir', attachment: '', tone: 'formal', note: 'I cannot come to class tomorrow' }),
    writeMail(key, { ...base, language: 'Hindi' })
  ])
  show('normal', normal!), show('formal', formal!), show('no file', noFile!), show('leave', leave!), show('hindi', hindi!)
  show('shorter', await changeMail(key, formal!, 'Thoda chhota karo aur friendly banao', { person: 'Priya Sharma', sender: 'Rajiv', attachment: 'Client_Report_Dec.pdf' }))
  expect(normal!.body).toMatch(/Bapuni/)
  expect(normal!.body).toMatch(/Rajiv/)
  expect(hindi!.body).toMatch(/\p{Script=Devanagari}/u)
})
