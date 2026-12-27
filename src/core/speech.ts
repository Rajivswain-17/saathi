import { SarvamAIClient } from 'sarvamai'
import { due, spokenDue, spokenLate } from './format'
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
  const deadline = !c.dueAt ? '' : new Date(c.dueAt) < now ? ` ${spokenLate(c.dueAt, now)}` : ` ${c.direction === 'mine' ? 'Please finish it' : 'It should come'} ${spokenDue(c.dueAt, now)}.`
  if (c.direction === 'waiting') return `${c.person || 'Someone'} promised you${where}${day} to ${verb}.${deadline}`
  const to = c.person && !named ? ` ${c.person}` : ''
  return `You promised${to}${where}${day} to ${verb}.${deadline}${c.person ? '' : ' You have not told me who it is for.'}`
}

/** Sentences Saathi made lately, so the same answer is instant the next time. Kept in memory only. */
const made = new Map<string, Promise<string>>()
function once(name: string, make: () => Promise<string>): Promise<string> {
  const old = made.get(name)
  if (old) return old
  const now = make()
  made.set(name, now)
  now.catch(() => made.delete(name))
  if (made.size > 60) made.delete(made.keys().next().value!)
  return now
}

/**
 * Cuts an answer into parts that can be spoken one after another. The first part is short, so the voice
 * starts early. `from` and `to` say which share of the whole text a part is.
 */
export function speechParts(text: string): { text: string; from: number; to: number }[] {
  const parts: string[] = []
  for (const sentence of text.split(/(?<=[.?!])(?<!\b(?:Dr|Mr|Mrs|Ms|Prof|St|No|Rs)\.)\s+(?=[A-Z])/)) {
    const last = parts.at(-1)
    if (last !== undefined && last.length < (parts.length === 1 ? 25 : 90)) parts[parts.length - 1] = `${last} ${sentence}`
    else parts.push(sentence)
  }
  let at = 0
  return parts.map((p) => {
    const from = at / text.length
    at = Math.min(text.length, at + p.length + 1)
    return { text: p, from, to: at / text.length }
  })
}

/**
 * Says an English sentence the way people really talk, for example Hinglish and not textbook Hindi.
 * `letters: 'english'` writes it as people type it, for reading. Bulbul speaks the native script better.
 */
const everyday = (client: SarvamAIClient, english: string, language: Language, letters: 'native' | 'english'): Promise<string> =>
  once(`${letters} ${language} ${english}`, () => translate(client, english, language, letters))

async function translate(client: SarvamAIClient, english: string, language: Language, letters: 'native' | 'english'): Promise<string> {
  const { translated_text: text } = await client.text.translate(
    {
      model: 'mayura:v1',
      mode: 'code-mixed',
      input: english,
      source_language_code: 'en-IN',
      target_language_code: language,
      // Matches Saathi's voice, as in "remind kar dunga".
      speaker_gender: 'Male',
      ...(letters === 'english' ? { output_script: 'roman' as const } : {})
    },
    { timeoutInSeconds: 15, maxRetries: 1 }
  )
  return text
}

export async function inLanguage(client: SarvamAIClient, english: string, language: Language): Promise<Line> {
  if (language === 'en-IN') return { language, text: english }
  const text = await everyday(client, english, language, 'native')
  if (!LANGUAGES[language].script.test(text)) throw new Error('The translation was not usable.')
  return { language, text }
}

export const writeLine = (client: SarvamAIClient, c: Commitment): Promise<Line> =>
  inLanguage(client, englishLine(c), languageOf(c.quote || c.action))

/** Returns a WAV file as base64. */
export const speak = (client: SarvamAIClient, line: Line): Promise<string> => once(`voice ${line.language} ${line.text}`, () => voice(client, line))

async function voice(client: SarvamAIClient, line: Line): Promise<string> {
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

/** Makes the first words of a likely answer before it is asked for. They stay in memory, see `once`. */
export function prepare(apiKey: string, english: string, language: Language): void {
  const client = new SarvamAIClient({ apiSubscriptionKey: apiKey })
  inLanguage(client, speechParts(english)[0]!.text, language).then((line) => speak(client, line)).catch(() => undefined)
}

export interface SpokenPart {
  audio: Promise<string>
  from: number
  to: number
}

export const replyLanguage = (heard: { text: string; language: string }): Language => (heard.language in LANGUAGES ? (heard.language as Language) : languageOf(heard.text))

/**
 * Answers in the language the user just spoke. The voice comes in parts, all made at the same time, so the
 * first one can be played while the other parts and the text for the card are still being made.
 */
export function sayReply(apiKey: string, english: string, heard: { text: string; language: string }, aloud = true): { text: Promise<string>; parts: SpokenPart[] } {
  const client = new SarvamAIClient({ apiSubscriptionKey: apiKey })
  const spoken = replyLanguage(heard)
  const pieces = speechParts(english)
  const parts = !aloud ? [] : pieces.map((p): SpokenPart => {
    const audio = inLanguage(client, p.text, spoken).catch((): Line => ({ language: 'en-IN', text: p.text })).then((line) => speak(client, line))
    // The caller looks at each part in turn. A part that fails early must not crash the app.
    audio.catch(() => undefined)
    return { audio, from: p.from, to: p.to }
  })
  const text = spoken === 'en-IN' ? Promise.resolve(english) : Promise.all(pieces.map((p) => everyday(client, p.text, spoken, 'english').catch(() => p.text))).then((t) => t.join(' '))
  return { text, parts }
}
