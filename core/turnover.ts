// How much a draw will sell for: fitted on a season of draws (gamba: tipset_turnover.py, fitted 2026-10-03).
import type { Draw } from './feeds'
import type { Game } from './types'

const TOP = new Set(['ENG-Premier League', 'ESP-La Liga', 'ITA-Serie A', 'DEU-Bundesliga', 'FRA-Ligue 1'])
const CUPS = ['Cup', 'Pokal', 'Coupe', 'Coppa', 'Copa', 'beker', 'Cupen']

export const drawLeagues = (d: Draw) => d.drawEvents.map((e) => `${(e.match.league?.country?.isoCode ?? '').toUpperCase()}-${e.match.league?.name ?? ''}`)

/** null outside the season (9 August – 25 May). `published`: the 13-pool when it holds extra money. */
export function estimateTurnover(game: Game, leagues: string[], closes: string, published: number | null, share: number): { turnover: number; extra: number } | null {
  const day = closes.slice(5, 10)
  if (day < '08-09' && day > '05-25') return null
  const top = leagues.filter((x) => TOP.has(x)).length, cup = leagues.filter((x) => !x.startsWith('INT-') && CUPS.some((w) => x.includes(w))).length
  const weekday = (new Date(`${closes.slice(0, 10)}T12:00:00Z`).getUTCDay() + 6) % 7
  const [base, perExtra] = game === 'stryktipset'
    ? [16.6771 + (top >= 3 ? 0.3711 : 0) + (cup >= 5 ? 0.2201 : 0), 0.0338]
    : [15.6889 + 0.0313 * top + (weekday < 5 ? -0.2927 : 0), 0.1178]
  let turnover = Math.exp(base), extra = 0
  for (let k = 0; k < 20; k++) {
    extra = Math.max(0, (published ?? 0) - share * turnover)
    const next = Math.exp(base + (perExtra * extra) / 1e6)
    if (Math.abs(next - turnover) < 1) break
    turnover = next
  }
  return { turnover, extra }
}
