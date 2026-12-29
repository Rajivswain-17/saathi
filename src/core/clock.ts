import { plain } from './extract'

export const HOURS = 'one two three four five six seven eight nine ten eleven twelve'.split(' ')
const HINDI = 'ek do teen char paanch chhah saat aath nau das gyarah barah'.split(' ')
/** Other spellings of the same numbers. */
const SPELLED: Record<string, string> = { chaar: 'char', panch: 'paanch', chhe: 'chhah', che: 'chhah', chah: 'chhah', cheh: 'chhah', chheh: 'chhah', aat: 'aath', dus: 'das', dass: 'das', gyara: 'gyarah', baarah: 'barah', bara: 'barah', baara: 'barah' }
const SPOKEN = new RegExp(`(?<= )(saadhe |sadhe |sava |sawa |paune )?(\\d{1,2}|${[...HOURS, ...HINDI, ...Object.keys(SPELLED)].join('|')})(?: (\\d{2}))? ?(a ?m|p ?m|baje|bje|o clock)(?= )(?! (?:nahi|nahin|nhi|not) )`, 'g')

/** The clock times in a sentence, in 24 hours. `sure` is false when morning or evening was not said. */
export function clocks(said: string): { hour: number; minute: number; sure: boolean }[] {
  const text = ` ${plain(said)} `
  const night = / (?:raat|night|tonight) /.test(text)
  const early = / (?:subah|savere|morning) /.test(text)
  const later = / (?:shaam|sham|evening|dopahar|dopaher|afternoon) /.test(text)
  return [...text.matchAll(SPOKEN)].flatMap(([, part, word, min, unit]) => {
    const name = SPELLED[word!] ?? word!
    let hour = /\d/.test(name) ? Number(name) : Math.max(HOURS.indexOf(name), HINDI.indexOf(name)) + 1
    let minute = Number(min ?? 0)
    if (hour > 23 || minute > 59) return []
    if (part?.startsWith('sa') && part.includes('dhe')) minute = 30
    else if (part?.startsWith('sa')) minute = 15
    else if (part) { hour -= 1; minute = 45 }
    if (hour > 12 || hour === 0) return [{ hour, minute, sure: true }]
    const pm = /^p/.test(unit!) || (!/^a/.test(unit!) && (later || (night && hour >= 6 && hour < 12)))
    const am = /^a/.test(unit!) || (!/^p/.test(unit!) && !pm && (early || night))
    return [{ hour: pm ? (hour % 12) + 12 : hour % 12 === 0 ? (am ? 0 : 12) : hour, minute, sure: pm || am }]
  })
}

/** Puts right a time that the model misread, such as 21:00 for "raat 10 baje", when exactly one time was said.
 * Without morning or evening in the words, the model still decides the half of the day. */
export function onSaidClock(value: string | null, words: string): string | null {
  const [only, ...more] = clocks(words)
  if (!value || !only || more.length) return value
  const model = Number(value.slice(11, 13))
  const hour = only.sure || only.hour > 12 ? only.hour : (only.hour % 12) + (model >= 12 ? 12 : 0)
  // Midnight belongs to two days, so the model's reading stays.
  if (hour === 0) return value
  return `${value.slice(0, 11)}${String(hour).padStart(2, '0')}:${String(only.minute).padStart(2, '0')}`
}
