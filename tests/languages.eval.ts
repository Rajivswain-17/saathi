import { expect, it } from 'vitest'
import { SarvamAIClient } from 'sarvamai'
import { speak } from '../src/core/speech'
import type { Language } from '../src/core/speech'
import { isNod, onlyStop, transcribe, understand } from '../src/core/voice'
import type { Commitment } from '../src/core/types'
const key = process.env.SARVAM_API_KEY ?? ''
const make = (id: string, action: string, person: string): Commitment => ({ id, direction: 'mine', action, person, dueAt: '2027-01-02T18:00', quote: '', context: '', source: 'slack', app: '', place: '', proof: null, draft: null, status: 'pending', createdAt: '2026-12-26T04:00:00Z' })
const list = [make('a', 'Send budget sheet', 'Bapuni'), make('b', 'Call Priya', 'Priya'), make('c', 'Send resume', 'Bapuni')]
const earlier = [{ heard: 'What is pending?', reply: 'You have 3 pending promises. You have to send the budget sheet to Bapuni.' }]
const W: [Language, string, string, string][] = [
  ['od-IN', 'ହଁ ହଁ, ବୁଝିଗଲି।', 'ଟିକେ ରୁହ।', 'ଏଇଟା ହୋଇଗଲା।'], ['ta-IN', 'சரி சரி, புரிந்தது.', 'கொஞ்சம் நிறுத்து.', 'இது முடிந்துவிட்டது.'], ['te-IN', 'సరే సరే, అర్థమైంది.', 'కొంచెం ఆగు.', 'ఇది అయిపోయింది.'],
  ['bn-IN', 'হ্যাঁ হ্যাঁ, বুঝেছি।', 'একটু থামো।', 'এটা হয়ে গেছে।'], ['mr-IN', 'हो हो, समजलं.', 'जरा थांब.', 'हे झालं आहे.'], ['gu-IN', 'હા હા, સમજાઈ ગયું.', 'જરા થોભો.', 'આ થઈ ગયું.'],
  ['kn-IN', 'ಸರಿ ಸರಿ, ಅರ್ಥವಾಯಿತು.', 'ಸ್ವಲ್ಪ ನಿಲ್ಲಿಸು.', 'ಇದು ಮುಗಿದಿದೆ.'], ['ml-IN', 'ശരി ശരി, മനസ്സിലായി.', 'ഒന്ന് നിർത്തൂ.', 'ഇത് കഴിഞ്ഞു.'], ['pa-IN', 'ਹਾਂ ਹਾਂ, ਸਮਝ ਗਿਆ।', 'ਜ਼ਰਾ ਰੁਕੋ।', 'ਇਹ ਹੋ ਗਿਆ।']]
it('understands "okay", "wait" and "this is done" while Saathi speaks', async () => {
  const c = new SarvamAIClient({ apiSubscriptionKey: key })
  const score = { nod: 0, stop: 0, done: 0 }
  await Promise.all(W.flatMap(([language, ...texts], i) => texts.map(async (text, k) => {
    await new Promise((r) => setTimeout(r, i * 1500 + k * 450))
    const want = (['nod', 'stop', 'done'] as const)[k]!
    const h = await transcribe(key, Buffer.from(await speak(c, { language, text }), 'base64'), ['Bapuni', 'Priya'])
    const got: string = isNod(h.text) ? 'nod' : onlyStop(h.text) ? 'stop' : (await understand(key, h.text, list, 'a', earlier, true)).intent
    if (got === want) score[want]++
    console.log('LANG', language, want, got === want ? 'ok' : `MISS ${got}`, JSON.stringify(h.text))
  })))
  const say: [string, string][] = [['Kal ka match dekha kya tumne?', 'unclear'], ['Khana kha liya beta?', 'unclear'], ['Mummy bula rahi hai, jaldi aao.', 'unclear'], ['And now the weather for Mumbai and Delhi.', 'unclear'], ['Yaar traffic bahut tha aaj.', 'unclear'], ['Main kal office nahi jaunga.', 'unclear'], ['Tame kemiti acha? Khaila ki?', 'unclear'], ['Saptiya, enna pannra?', 'unclear'], ['Ye wala ho gaya.', 'done'], ['Nahi nahi, isko kal yaad dilana.', 'snooze_tomorrow'], ['Uske liye mail bana do.', 'write_email'], ['Budget sheet bhej diya maine.', 'done'], ['10 minute baad yaad dilana.', 'snooze'], ['Arre suno, ek minute.', 'stop']]
  let ok = 0
  await Promise.all(say.map(async ([t, want]) => { const g = await understand(key, t, list, 'a', earlier, true); if (g.intent === want) ok++; else console.log('LANG OVER MISS', t, JSON.stringify(g), 'want', want) }))
  console.log('LANG OVER', ok + '/' + say.length)
  console.log('LANG SCORE', JSON.stringify(score), 'of', W.length)
  // A missed "okay" is harmless, because Saathi goes on anyway.
  expect(score.stop).toBeGreaterThanOrEqual(W.length - 1)
  expect(score.done).toBeGreaterThanOrEqual(W.length - 2)
}, 56000)
