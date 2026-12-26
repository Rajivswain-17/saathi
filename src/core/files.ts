import { readdir, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { plain } from './extract'

export interface FoundFile {
  path: string
  name: string
  size: number
  changed: number
}

/** Gmail takes 25 MB, and sending makes a file about a third bigger. */
export const MAX_FILE = 18 * 1024 * 1024

const TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  csv: 'text/csv',
  txt: 'text/plain',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  zip: 'application/zip'
}
const typeOf = (name: string): string | undefined => TYPES[extname(name).slice(1).toLowerCase()]
export const fileType = (name: string): string => typeOf(name) ?? 'application/octet-stream'

const words = (s: string): string[] => plain(s.replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2').replace(/_/g, ' ')).split(' ').filter(Boolean)
const SMALL = new Set('the a an my mera meri latest newest new naya current file document doc ka ki ke of for and'.split(' '))

/** How many of the wanted words are in a file name. "Reports" matches "report". */
export function matchScore(query: string, name: string): number {
  const have = words(basename(name, extname(name)))
  return words(query).filter((w) => !SMALL.has(w)).filter((w) => have.some((h) => h === w || (w.length > 3 && (h === `${w}s` || `${h}s` === w)))).length
}

/** Looks only inside the folders the user allowed. Links are not followed, so nothing outside can be reached. */
export async function findFiles(folders: string[], query: string, limit = 5): Promise<FoundFile[]> {
  const wanted = words(query).filter((w) => !SMALL.has(w)).length
  if (!wanted) return []
  const hits: (FoundFile & { score: number })[] = []
  let seen = 0
  const walk = async (dir: string, depth: number): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (++seen > 20_000 || e.name.startsWith('.') || e.name.startsWith('~$') || e.name === 'node_modules') continue
      const path = join(dir, e.name)
      if (e.isDirectory() && depth < 6) await walk(path, depth + 1)
      else if (e.isFile() && typeOf(e.name)) {
        const score = matchScore(query, e.name)
        // More than half of the words must fit, so "budget sheet" does not find every sheet.
        if (score * 2 <= wanted) continue
        const s = await stat(path).catch(() => null)
        if (s) hits.push({ path, name: e.name, size: s.size, changed: s.mtimeMs, score })
      }
    }
  }
  for (const f of folders) await walk(f, 0)
  const best = Math.max(0, ...hits.map((h) => h.score))
  return hits
    .filter((h) => h.score === best)
    .sort((a, b) => b.changed - a.changed)
    .slice(0, limit)
    .map(({ path, name, size, changed }) => ({ path, name, size, changed }))
}
