import { SarvamAIClient } from 'sarvamai'
import { due, spokenDue } from './format'
import { localDateTime } from './time'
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

/** Exact English sentences made only from saved facts, so nothing can be invented. Says who, where, what and when. */
export function englishLine(c: Commitment, now = new Date()): string {
  const task = c.action.replace(/[.!?\s]+$/, '')
  const verb = task.charAt(0).toLowerCase() + task.slice(1)
  // "Call Ravi" already says who.
  const named = c.person !== '' && task.toLowerCase().includes(c.person.toLowerCase())
  const where = c.source === 'slack' ? ' on Slack' : ''
  const made = /^(Today|Yesterday),/.exec(due(localDateTime(new Date(c.createdAt)), now).text)?.[1]?.toLowerCase()
  const day = made ? ` ${made}` : ''
  const deadline = c.dueAt ? (new Date(c.dueAt) < now ? ` The deadline was ${spokenDue(c.dueAt, now).replace(/^by /, '')}.` : ` ${c.direction === 'mine' ? 'Please finish it' : 'It should come'} ${spokenDue(c.dueAt, now)}.`) : ''
  if (c.direction === 'waiting') return `${c.person || 'Someone'} promised you${where}${day} to ${verb}.${deadline}`
  const to = c.person && !named ? ` ${c.person}` : ''
  return `You promised${to}${where}${day} to ${verb}.${deadline}${c.person ? '' : ' You have not told me who it is for.'}`
}

/** Says an English sentence in another language. */
export async function inLanguage(client: SarvamAIClient, english: string, language: Language): Promise<Line> {
  if (language === 'en-IN') return { language, text: english }
  const { translated_text: text } = await client.text.translate(
    { model: 'sarvam-translate:v1', input: english, source_language_code: 'en-IN', target_language_code: language },
    { timeoutInSeconds: 15, maxRetries: 1 }
  )
  if (!LANGUAGES[language].script.test(text)) throw new Error('The translation was not usable.')
  return { language, text }
}

export const writeLine = (client: SarvamAIClient, c: Commitment): Promise<Line> =>
  inLanguage(client, englishLine(c), languageOf(c.quote || c.action))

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

/** Answers in the language the user just spoke. The text comes back too, for the card. */
export async function sayReply(apiKey: string, english: string, heard: { text: string; language: string }): Promise<{ text: string; audio: () => Promise<string> }> {
  const client = new SarvamAIClient({ apiSubscriptionKey: apiKey })
  const spoken = heard.language in LANGUAGES ? (heard.language as Language) : languageOf(heard.text)
  const line = await inLanguage(client, english, spoken).catch((): Line => ({ language: 'en-IN', text: english }))
  return { text: line.text, audio: () => speak(client, line) }
}
