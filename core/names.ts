// Team and league names: what Svenska Spel and football-data call them, and what the model does.
import type { FeedMatch } from './feeds'
import shared from '../lagnamn.json'
import namn from './namn.json'

type Names = { other: Record<string, string>; league: Record<string, string>; csv: Record<string, string>; codes: Record<string, string>; extra: Record<string, string>; espn: Record<string, string> }
const N = namn as Names
/** League -> football-data's file code, in the model's order. */
export const LEAGUE_FILES = Object.entries(N.codes)
/** Leagues outside the model that the match statistics know: their files at football-data. */
export const EXTRA_FILES = N.extra
/** League -> ESPN's code. */
export const ESPN = N.espn
export const TRAINED = new Set(LEAGUE_FILES.map(([l]) => l))
/** Svenska Spel's name -> the model's: lagnamn.json as it was when the app was built, then as it is on GitHub now. */
let alias: Record<string, string> = shared.alias
export const LIST = 'https://raw.githubusercontent.com/Badwolfpup/gamba/main/lagnamn.json'
export function learnNames(text: string): void {
  const now = (JSON.parse(text) as { alias?: Record<string, unknown> }).alias ?? {}
  alias = { ...shared.alias, ...Object.fromEntries(Object.entries(now).filter((x): x is [string, string] => typeof x[1] === 'string' && !!x[1])) }
}

/** football-data's name -> the model's. */
export const resultName = (raw: string) => N.csv[raw] ?? raw
/** Svenska Spel's name -> the model's; `own`: the user's answers to "Vilket lag är det här?". */
export function teamName(raw: string, own: Record<string, string>): string {
  if (own[raw]) return own[raw]
  const x = alias[raw] ?? raw
  return N.other[x.toLowerCase()] ?? x
}

// --- "Vilket lag är det här?": the teams a name may mean, the likeliest first --------------------------------
/** Words that say little about which club it is. */
const FILL = new Set('fc cf afc sc ac as cd ud sd ad sv rc aj us bc ssc fk sk bk if club de la el the calcio town city united'.split(' '))
const wordsOf = (s: string) => s.toLowerCase().replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ß/g, 'ss').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ')
/** How many letters must be changed, put in or taken out to get from one to the other. */
function changes(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next }
  return row[b.length]
}
const alike = (a: string, b: string) => 1 - changes(a, b) / Math.max(a.length, b.length, 1)
/** Two words: the same, one the start of the other (Nott, Nottingham), an abbreviation (Wed, Weds), or nearly the same. */
function sameWord(a: string, b: string): number {
  if (a === b) return 1
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  if (short.length >= 2 && long.startsWith(short)) return short.length >= 3 ? 0.9 : 0.6
  let i = 0
  for (const c of long) if (c === short[i]) i++
  return Math.max(i === short.length && short.length >= 3 && short[0] === long[0] ? 0.7 : 0, alike(a, b))
}
function covered(a: string[], b: string[]): number {
  const weight = (w: string) => (FILL.has(w) || /^\d+$/.test(w) ? 0.25 : 1)
  return a.reduce((s, w) => s + weight(w) * Math.max(...b.map((x) => sameWord(w, x))), 0) / a.reduce((s, w) => s + weight(w), 0)
}
export function likeness(a: string, b: string): number {
  const x = wordsOf(a), y = wordsOf(b), [p, q] = [covered(x, y), covered(y, x)], whole = [x.join(''), y.join('')], first = [x, y].map((w) => w.map((v) => v[0]).join(''))
  const initials = (whole[0] === first[1] && whole[0].length > 2) || (whole[1] === first[0] && whole[1].length > 2)
  return Math.max(alike(whole[0], whole[1]), 0.65 * Math.max(p, q) + 0.35 * Math.min(p, q), initials ? 0.95 : 0)
}
/** From here on the first suggestion is pointed out: right for 140 of 145 known spellings, and seldom when the team is missing. */
export const LIKELY = 0.7
export const suggest = (raw: string, teams: string[], n = 5): string[] =>
  teams.map((t) => ({ t, s: likeness(raw, t) })).sort((a, b) => b.s - a.s).slice(0, n).map((x) => x.t)

export function leagueCode(l: FeedMatch['league']): string {
  const iso = (l?.country?.isoCode ?? '').toUpperCase(), name = l?.name ?? ''
  return N.league[`${iso}|${name}`] ?? `${iso}-${name}`.replace(/^-+|-+$/g, '')
}

const UNTRAINED = new Set(['SWE-Allsvenskan', 'SWE-Superettan'])
/** null for league play the app knows, else 'cup', 'international' or 'unknown league'. */
export function leagueKind(code: string): string | null {
  if (TRAINED.has(code) || UNTRAINED.has(code)) return null
  const low = code.toLowerCase()
  if (low.startsWith('int-')) return ['europa', 'champions', 'conference'].some((w) => low.includes(w)) ? 'cup' : 'international'
  return ['cup', 'pokal', 'coupe', 'coppa', 'copa', 'trophy', 'shield'].some((w) => low.includes(w)) ? 'cup' : 'unknown league'
}
