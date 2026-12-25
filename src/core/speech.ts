import { SarvamAIClient } from 'sarvamai'
import { spokenDue } from './format'
import type { Commitment } from './types'

/** The 11 languages Bulbul can speak, with the script each is written in. */
const LANGUAGES = {
  'en-IN': { name: 'English', script: /[a-z]/i },
  'hi-IN': { name: 'Hindi', script: /\p{Script=Devanagari}/u },
  'mr-IN': { name: 'Marathi', script: /\p{Script=Devanagari}/u },
  'bn-IN': { name: 'Bengali', script: /\p{Script=Bengali}/u },
  'ta-IN': { name: 'Tamil', script: /\p{Script=Tamil}/u },
  'te-IN': { name: 'Telugu', script: /\p{Script=Telugu}/u },
  'kn-IN': { name: 'Kannada', script: /\p{Script=Kannada}/u },
  'ml-IN': { name: 'Malayalam', script: /\p{Script=Malayalam}/u },
  'gu-IN': { name: 'Gujarati', script: /\p{Script=Gujarati}/u },
  'pa-IN': { name: 'Punjabi', script: /\p{Script=Gurmukhi}/u },
  'od-IN': { name: 'Odia', script: /\p{Script=Oriya}/u }
} as const
export type Language = keyof typeof LANGUAGES

const HINGLISH = new Set('haan han ha kal aaj parso tak ko ka ki ke hai hain main mein hum bhej bhejna dunga dungi doonga doongi denge deta deti kar karunga karungi karenge raha rahi shaam subah dopahar raat baje bhai ji nahi abhi jaldi pakka zaroor'.split(' '))

/** Finds the language to answer in from the user's own words. */
export function languageOf(text: string): Language {
  const native = (Object.keys(LANGUAGES) as Language[]).find((l) => l !== 'en-IN' && l !== 'mr-IN' && LANGUAGES[l].script.test(text))
  if (native === 'hi-IN' && /आहे|उद्या|(?:^|\s)मी\s|तुम्ही|पाठव|करतो|करते|करेन/u.test(text)) return 'mr-IN'
  if (native) return native
  // Urdu and other scripts Bulbul has no voice for are closest to spoken Hindi.
  if (/\p{Script=Arabic}/u.test(text)) return 'hi-IN'
  const words = text.toLowerCase().split(/[^a-z]+/)
  return words.filter((w) => HINGLISH.has(w)).length >= 2 ? 'hi-IN' : 'en-IN'
}

export interface Line {
  language: Language
  text: string
}

/** An exact English sentence made only from saved facts, so nothing can be invented. */
export function englishLine(c: Commitment, now = new Date()): string {
  const task = c.action.replace(/[.!?\s]+$/, '')
  const verb = task.charAt(0).toLowerCase() + task.slice(1)
  // "Call Ravi" needs no "for Ravi".
  const person = c.person && !task.toLowerCase().includes(c.person.toLowerCase()) ? ` for ${c.person}` : ''
  if (c.direction === 'waiting') return `${c.person || 'Someone'} promised to ${verb} for you, ${spokenDue(c.dueAt, now)}.`
  const late = c.dueAt !== null && new Date(c.dueAt) < now
  return `You ${late ? 'had' : 'have'} to ${verb}${person}${c.dueAt ? ` ${spokenDue(c.dueAt, now)}` : ''}.`
}

export async function writeLine(client: SarvamAIClient, c: Commitment): Promise<Line> {
  const language = languageOf(c.quote || c.action)
  const english = englishLine(c)
  if (language === 'en-IN') return { language, text: english }
  const { translated_text: text } = await client.text.translate(
    { model: 'sarvam-translate:v1', input: english, source_language_code: 'en-IN', target_language_code: language },
    { timeoutInSeconds: 15, maxRetries: 1 }
  )
  if (!LANGUAGES[language].script.test(text)) throw new Error('The translation was not usable.')
  return { language, text }
}

/** Returns a WAV file as base64. */
export async function speak(client: SarvamAIClient, line: Line): Promise<string> {
  const { audios } = await client.textToSpeech.convert(
    { model: 'bulbul:v4-flash', text: line.text, language_code: line.language },
    { timeoutInSeconds: 20, maxRetries: 1 }
  )
  if (!audios[0]) throw new Error('Sarvam returned no audio.')
  return audios[0]
}

/** If the translation fails, the reminder is spoken in English. */
export async function sayReminder(apiKey: string, c: Commitment): Promise<string> {
  const client = new SarvamAIClient({ apiSubscriptionKey: apiKey })
  return speak(client, await writeLine(client, c).catch((): Line => ({ language: 'en-IN', text: englishLine(c) })))
}
