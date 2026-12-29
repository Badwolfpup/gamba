// Team and league names: what Svenska Spel and football-data call them, and what the model does.
import type { FeedMatch } from './feeds'
import namn from './namn.json'

type Names = { alias: Record<string, string>; other: Record<string, string>; league: Record<string, string>; csv: Record<string, string>; codes: Record<string, string> }
const N = namn as Names
/** League -> football-data's file code, in the model's order. */
export const LEAGUE_FILES = Object.entries(N.codes)
export const TRAINED = new Set(LEAGUE_FILES.map(([l]) => l))
/** Names learnt after the app was built (names file on GitHub), below the user's own. */
let learnt: Record<string, string> = {}
export const learnNames = (n: Record<string, string>) => { learnt = n }

/** football-data's name -> the model's. */
export const resultName = (raw: string) => N.csv[raw] ?? raw
/** Svenska Spel's name -> the model's; `own`: the user's answers to "Vilket lag är det här?". */
export function teamName(raw: string, own: Record<string, string>): string {
  if (own[raw] ?? learnt[raw]) return own[raw] ?? learnt[raw]
  const x = N.alias[raw] ?? raw
  return N.other[x.toLowerCase()] ?? x
}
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
