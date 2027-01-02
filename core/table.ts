// A league table and a team's recent results, worked out from single matches. Pure: the page uses it too.

/** One league match: day (days since 2020-01-01), home, away, goals, goals, xG, xG, red cards, red cards, then home and away in turn for each of COUNTED. From xG on where the source has them. */
export type Line = [number, string, string, number, number, (number | null)?, (number | null)?, (number | null)?, (number | null)?, ...(number | null)[]]
/** What football-data counts in a match besides, by its columns. */
export const COUNTED: [string, string, string][] = [['HS', 'AS', 'Skott'], ['HST', 'AST', 'Skott på mål'], ['HC', 'AC', 'Hörnor'], ['HF', 'AF', 'Regelbrott'], ['HY', 'AY', 'Gula kort']]
export type Where = 'alla' | 'hemma' | 'borta'
/** Won, drawn, lost. */
export type Outcome = 'V' | 'O' | 'F'
export const outcome = (own: number, other: number): Outcome => (own > other ? 'V' : own < other ? 'F' : 'O')

const DAY = 86_400_000, EPOCH = Date.UTC(2020, 0, 1)
export const dayOf = (iso: string): number => Math.floor((Date.parse(iso) - EPOCH) / DAY)
export const isoOf = (day: number): string => new Date(EPOCH + day * DAY).toISOString().slice(0, 10)

export type TableRow = { team: string; played: number; V: number; O: number; F: number; scored: number; conceded: number; points: number; deducted: number; last: { line: Line; outcome: Outcome }[] }
/** `deducted`: points taken from a team by the league; they count in the whole table only. `last`: the newest first. */
export function tableOf(lines: Line[], where: Where, deducted: Record<string, number> = {}): TableRow[] {
  const rows = new Map<string, TableRow>()
  const row = (team: string) => { let r = rows.get(team); if (!r) rows.set(team, (r = { team, played: 0, V: 0, O: 0, F: 0, scored: 0, conceded: 0, points: 0, deducted: where === 'alla' ? deducted[team] ?? 0 : 0, last: [] })); return r }
  const add = (r: TableRow, line: Line, own: number, other: number) => { const o = outcome(own, other); r.played++; r[o]++; r.scored += own; r.conceded += other; r.points += o === 'V' ? 3 : o === 'O' ? 1 : 0; r.last.push({ line, outcome: o }) }
  for (const l of [...lines].sort((a, b) => b[0] - a[0])) {
    const home = row(l[1]), away = row(l[2])
    if (where !== 'borta') add(home, l, l[3], l[4])
    if (where !== 'hemma') add(away, l, l[4], l[3])
  }
  for (const r of rows.values()) r.points -= r.deducted
  return [...rows.values()].sort((a, b) => b.points - a.points || b.scored - b.conceded - (a.scored - a.conceded) || b.scored - a.scored || a.team.localeCompare(b.team, 'sv'))
}
