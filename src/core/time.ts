const pad = (n: number): string => String(n).padStart(2, '0')

export const localDate = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const localDateTime = (d: Date): string => `${localDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`

/** Dates for the next two weeks, so the model looks a weekday up and does no date arithmetic. */
export function calendar(now: Date): string {
  return Array.from({ length: 15 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i)
    const name = d.toLocaleDateString('en-US', { weekday: 'long' })
    const tag = i === 0 ? ' (today, aaj)' : i === 1 ? ' (tomorrow, kal for a future promise)' : i === 2 ? ' (parso)' : ''
    return `${name} ${localDate(d)}${tag}`
  }).join('\n')
}

/** Returns the value only if it is a real local date and time, so `2026-02-31T10:00` is refused. */
export function parseLocal(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null
  const d = new Date(value)
  return !Number.isNaN(d.getTime()) && localDateTime(d) === value ? value : null
}

/** Reads the model's date and time even with extra words, such as `Saturday 2026-12-26`. */
export function parseDue(date: string, time: string): string | null {
  const day = /\d{4}-\d{2}-\d{2}/.exec(date)?.[0]
  if (!day) return null
  const clock = /(?<!\d)([01]\d|2[0-3]):[0-5]\d(?!\d)/.exec(time)?.[0] ?? '18:00'
  return parseLocal(`${day}T${clock}`)
}

/** Weekdays from Sunday, in the languages Saathi speaks. */
const WEEKDAYS = [
  /\b(?:sunday|ravi(?:v|w)aa?r|it(?:v|w)aa?r|rabibaa?ra?)\b|रविवार|इतवार|ରବିବାର|রবিবার|ஞாயிற|ஞாயிறு|ఆదివార|ಭಾನುವಾರ|ഞായറാഴ്ച|રવિવાર|ਐਤਵਾਰ/i,
  /\b(?:monday|som(?:v|w)aa?r|soma?baa?ra?)\b|सोमवार|ସୋମବାର|সোমবার|திங்கட்கிழமை|திங்கள்|సోమవార|ಸೋಮವಾರ|തിങ്കളാഴ്ച|સોમવાર|ਸੋਮਵਾਰ/i,
  /\b(?:tuesday|mangal(?:v|w)aa?r|mangala?baa?ra?)\b|मंगलवार|ମଙ୍ଗଳବାର|मंगळवार|মঙ্গলবার|செவ்வாய்|మంగళవార|ಮಂಗಳವಾರ|ചൊവ്വാഴ്ച|મંગળવાર|ਮੰਗਲਵਾਰ/i,
  /\b(?:wednesday|budh(?:v|w)aa?r|budha?baa?ra?)\b|बुधवार|ବୁଧବାର|বুধবার|புதன்|బుధవార|ಬುಧವಾರ|ബുധനാഴ്ച|બુધવાર|ਬੁੱਧਵਾਰ/i,
  /\b(?:thursday|guru(?:v|w)aa?r|gurubaa?ra?|veer(?:v|w)aa?r)\b|गुरुवार|गुरूवार|ଗୁରୁବାର|বৃহস্পতিবার|வியாழ|గురువార|ಗುರುವಾರ|വ്യാഴാഴ്ച|ગુરુવાર|ਵੀਰਵਾਰ/i,
  /\b(?:friday|shukra?(?:v|w)aa?r|sh?ukrabaa?ra?)\b|शुक्रवार|ଶୁକ୍ରବାର|শুক্রবার|வெள்ளிக்கிழமை|శుక్రవార|ಶುಕ್ರವಾರ|വെള്ളിയാഴ്ച|શુક્રવાર|ਸ਼ੁੱਕਰਵਾਰ/i,
  /\b(?:saturday|shani(?:v|w)aa?r|sh?anibaa?ra?)\b|शनिवार|ଶନିବାର|শনিবার|சனிக்கிழமை|శనివార|ಶನಿವಾರ|ശനിയാഴ്ച|શનિવાર|ਸ਼ਨੀਵਾਰ/i
]
/** With one of these, the weekday alone does not decide the date. */
const MORE_THAN_A_DAY = /\b(?:aaj|kal|parso|today|tomorrow|last|pichh?l[aei]|weeks?|hafte|hapte|every|har|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|aug|sept?|oct|nov|dec|tareekh|tarikh|\d+(?:st|nd|rd|th))\b|\d[\/-]\d|आज|कल|परसों/i
const NEXT = /\b(?:next|agl[aei])\b|अगले|अगला/i

/** Puts right a date for a weekday. "Friday" is the coming Friday, and "next Friday" the one in the next week.
 * The model sees two of each in the calendar and often takes the wrong one. */
export function onWeekday(value: string | null, words: string, now: Date): string | null {
  if (!value) return value
  const days = WEEKDAYS.flatMap((w, i) => (w.test(words) ? [i] : []))
  if (days.length !== 1 || MORE_THAN_A_DAY.test(words.replace(/\b(?:next|agle) (?:week|hafte)\b/i, 'next'))) return value
  const ahead = (days[0]! - now.getDay() + 7) % 7
  // Said on a Friday, "Friday" may be today or in a week, so the model's reading stays.
  if (ahead === 0 && new Date(value).getDay() === days[0]) return value
  const thisWeek = (days[0]! + 6) % 7 > (now.getDay() + 6) % 7
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (ahead || 7) + (NEXT.test(words) && thisWeek ? 7 : 0))
  return `${localDate(d)}T${value.slice(11)}`
}
