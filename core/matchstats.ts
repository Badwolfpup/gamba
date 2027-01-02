// The statistics behind a match on the coupon: the league table, both teams' recent matches and their meetings. The league
// matches come from football-data (results.ts); ESPN adds the cups, the last days, the red cards of the last
// two months (where the two differ it is ESPN that names the player) and what happened in each match.
import type { Detail, Espn, Played, Standing } from './espn'
import { ESPN, EXTRA_FILES, leagueKind, likeness, LIKELY, TRAINED } from './names'
import type { Results } from './results'
import { COUNTED, dayOf, type Line } from './table'
import { Refusal } from './types'

/** A match as the page lists it: `day` as in Line; `slug` and `id` find what happened in it; `counted` is football-data's statistics, for when ESPN has none. */
export type Recent = { day: number; home: string; away: string; hg: number; ag: number; cup: string | null; after: string | null; xg: [number, number] | null; reds: number | null; counted: Detail['stats']; slug: string | null; id: string | null }
export type TeamStats = { name: string; found: boolean; matches: (Recent & { at: 'hemma' | 'borta' })[] }
export type League = { league: string; season: string; split: boolean; deducted: Record<string, number>; lines: Line[] }
export type MatchStats = { leagues: League[]; teams: [TeamStats, TeamStats]; meetings: Recent[]; espn: boolean }

/** At most this long after the league's last known match ESPN is asked for later ones. */
const CATCH_UP = 45
/** Sweden plays within one year. */
const seasonName = (league: string, year: number) => (league.startsWith('SWE-') ? `${year}` : `${year}/${String(year + 1).slice(2)}`)

/** Two lists of the same teams spelled in two ways, the most alike paired first. */
export function pair(ours: string[], theirs: string[]): Map<string, string> {
  const all = ours.flatMap((o) => theirs.map((t) => ({ o, t, s: likeness(o, t) }))).sort((a, b) => b.s - a.s), out = new Map<string, string>(), taken = new Set<string>()
  for (const { o, t } of all) if (!out.has(o) && !taken.has(t)) { out.set(o, t); taken.add(t) }
  return out
}
/** The coupon's name among the league's: as it is, or the one that is clearly the most alike. Only for showing, and the page shows which team it became. */
function among(name: string, teams: string[]): string | null {
  if (teams.includes(name)) return name
  const [a, b] = teams.map((t) => ({ t, s: likeness(name, t) })).sort((x, y) => y.s - x.s)
  return a && a.s >= LIKELY && a.s - (b?.s ?? 0) >= 0.05 ? a.t : null
}
type Result = Pick<Played, 'day' | 'hg' | 'ag'>
const same = (l: Line, p: Result, days = 1) => Math.abs(l[0] - p.day) <= days && l[3] === p.hg && l[4] === p.ag
/** A postponed match keeps its first date at football-data: between the same teams the days may be this far apart. */
const MOVED = 100

export async function matchStats(results: Results, espn: Espn, league: string, home: string, away: string): Promise<MatchStats> {
  await results.refresh()
  const names = [home, away], known = TRAINED.has(league) || league in EXTRA_FILES, country = league.split('-')[0]
  // in a cup the two teams may come from different leagues
  const candidates = known ? [league] : leagueKind(league) === 'international' ? [] : [...TRAINED, ...Object.keys(EXTRA_FILES)].filter((l) => league.startsWith('INT-') || l.split('-')[0] === (country === 'DEU' ? 'GER' : country))
  const loaded = await Promise.all(candidates.map(async (l) => ({ league: l, seasons: await results.seasonsOf(l) }))), all = loaded.filter((l) => l.seasons.length)
  if (!all.length) throw new Refusal(404, known ? 'Resultaten gick inte att hämta. Kontrollera nätet och försök igen.' : 'Det finns ingen statistik för den här ligan.')
  const teamsIn = (l: (typeof all)[number], k = 0) => [...new Set((l.seasons[k]?.lines ?? []).flatMap((x) => [x[1], x[2]]))]
  const places = names.map((n) => {
    // the season before, for a team that has not played yet in a new one
    for (const k of [0, 1]) {
      const exact = all.find((l) => teamsIn(l, k).includes(n)); if (exact) return { in: exact, name: n }
      for (const l of all) { const t = among(n, teamsIn(l, k)); if (t) return { in: l, name: t } }
    }
    return null
  })
  if (!places.some(Boolean)) throw new Refusal(404, 'Inget av lagen finns i de ligor appen har statistik för.')
  const shown = known ? [all[0]] : [...new Set(places.flatMap((p) => (p ? [p.in] : [])))]

  let reached = true
  const miss = <T>(instead: T) => () => { reached = false; return instead }
  const today = dayOf(new Date().toISOString())
  const leagues = await Promise.all(shown.map(async (l) => {
    const { year, lines } = l.seasons[0], ours = teamsIn(l), last = lines.reduce((d, x) => Math.max(d, x[0]), 0), now = last > today - 120
    const s = ESPN[l.league] && now ? await espn.standings(l.league, year).catch(miss({ teams: [] as Standing[], groups: 0 })) : { teams: [], groups: 0 }
    const pairs = s.teams.length ? pair(ours, s.teams.map((t) => t.name)) : new Map<string, string>(), standing = new Map(s.teams.map((t) => [t.name, t])), of = new Map([...pairs].map(([o, t]) => [o, standing.get(t)!])), back = new Map([...of].map(([o, t]) => [t.id, o]))
    // the days since the results were last brought up to date
    const later: Line[] = [], reds = new Map<string, number>()
    if (of.size && today - last <= CATCH_UP) {
      const months = new Set<string>()
      for (let d = Math.min(last, today - 31); d <= today; d++) months.add(new Date(Date.UTC(2020, 0, 1 + d)).toISOString().slice(0, 7).replace('-', ''))
      for (const p of (await Promise.all([...months].map((m) => espn.month(l.league, m).catch(miss([] as Played[]))))).flat()) {
        const h = back.get(p.hid), a = back.get(p.aid)
        if (p.reds !== undefined) reds.set(p.id, p.reds)
        if (h && a && p.day >= last - 7 && !lines.some((x) => x[1] === h && x[2] === a && (Math.abs(x[0] - p.day) <= 3 || same(x, p, MOVED)))) later.push([p.day, h, a, p.hg, p.ag])
      }
    }
    const whole = [...lines, ...later]
    return { espn: of, back, reds, year, out: { league: l.league, season: seasonName(l.league, year), split: s.groups > 1, lines: whole.map((x) => x.slice(0, 5) as Line),
      deducted: Object.fromEntries([...of].filter(([, t]) => t.deducted).map(([o, t]) => [o, t.deducted])) } satisfies League, own: l, later }
  }))

  // --- Each team's matches ---
  const teams = await Promise.all(places.map(async (p, k): Promise<{ stats: TeamStats; id: string | null; year: number; back: Map<string, string> }> => {
    if (!p) return { stats: { name: names[k], found: false, matches: [] }, id: null, year: 0, back: new Map() }
    const l = leagues.find((x) => x.own === p.in)!, lines = [...all.flatMap((x) => x.seasons.filter((s) => s.year >= l.year - 1).flatMap((s) => s.lines)), ...l.later].filter((x) => x[1] === p.name || x[2] === p.name)
    let id = l.espn.get(p.name)?.id ?? null
    let list = id ? (await Promise.all([l.year, l.year - 1].map((y) => espn.schedule(id!, y).catch(miss([] as Played[]))))).flat() : []
    // paired with the wrong team: its results would not be the same
    const recent = lines.filter((x) => x[0] > today - 300)
    if (list.length && recent.length > 3 && recent.filter((x) => list.some((e) => same(x, e))).length < recent.length * 0.6) { list = []; id = null }
    const left = new Set(lines), matches: TeamStats['matches'] = [...new Map(list.map((e) => [e.id, e])).values()].map((e) => {
      const at = e.hid === id ? 'hemma' as const : 'borta' as const, mine = e.cup ? [] : [...left].filter((x) => (x[1] === p.name) === (at === 'hemma')), other = l.back.get(at === 'hemma' ? e.aid : e.hid)
      const against = mine.filter((x) => x[at === 'hemma' ? 2 : 1] === other)
      // the two seldom differ about a score (1 of 9 766): then it is football-data's, as in the table
      const line = against.find((x) => Math.abs(x[0] - e.day) <= 1) ?? mine.find((x) => same(x, e)) ?? against.find((x) => same(x, e, MOVED))
      if (line) left.delete(line)
      return { ...recentOf({ ...e, reds: l.reds.get(e.id) }, line, l.back), at }
    })
    for (const x of left) matches.push({ ...plain(x), at: x[1] === p.name ? 'hemma' : 'borta' })
    return { stats: { name: p.name, found: true, matches: matches.sort((a, b) => b.day - a.day) }, id, year: l.year, back: l.back }
  }))

  // --- Their meetings: the league's as far back as the results go, the cups' as far as the two schedules do ---
  const [A, B] = teams, meetings: Recent[] = []
  if (A.stats.found && B.stats.found) {
    const between = (x: Line) => (x[1] === A.stats.name && x[2] === B.stats.name) || (x[1] === B.stats.name && x[2] === A.stats.name)
    const lines = [...all.flatMap((l) => l.seasons.flatMap((s) => s.lines.map((x) => ({ x, year: s.year })))), ...leagues.flatMap((l) => l.later.map((x) => ({ x, year: l.year })))].filter((l) => between(l.x)).sort((a, b) => b.x[0] - a.x[0]).slice(0, 5)
    const found = A.id && B.id ? [...new Map((await Promise.all([...new Set([A.year, A.year - 1, ...lines.map((l) => l.year)])].map((y) => espn.schedule(A.id!, y).catch(miss([] as Played[]))))).flat().filter((e) => e.hid === B.id || e.aid === B.id).map((e) => [e.id, e])).values()] : []
    for (const { x } of lines) { const e = found.find((f) => !f.cup && (f.hid === A.id) === (x[1] === A.stats.name) && (Math.abs(x[0] - f.day) <= 1 || same(x, f, MOVED))); meetings.push(e ? recentOf(e, x, A.back) : plain(x)) }
    for (const e of found) if (e.cup) meetings.push(recentOf(e, undefined, A.back))
    meetings.sort((a, b) => b.day - a.day)
  }
  return { leagues: leagues.map((l) => l.out), teams: [A.stats, B.stats], meetings, espn: reached }
}
const countedOf = (x?: Line): Detail['stats'] => {
  if (!x) return []
  const rows = COUNTED.map(([, , name], k) => ({ name, home: x[9 + 2 * k], away: x[10 + 2 * k] })), reds = { name: 'Röda kort', home: x[7], away: x[8] }
  return [...rows, reds].filter((s): s is Detail['stats'][number] => s.home != null && s.away != null)
}
const extras = (x?: Line) => ({ counted: countedOf(x), xg: x && x[5] != null && x[6] != null ? [x[5], x[6]] as [number, number] : null, reds: x && x[7] != null && x[8] != null ? x[7] + x[8] : null })
const plain = (x: Line): Recent => ({ day: x[0], home: x[1], away: x[2], hg: x[3], ag: x[4], cup: null, after: null, ...extras(x), slug: null, id: null })
const recentOf = (e: Played, x: Line | undefined, back: Map<string, string>): Recent =>
  ({ day: e.day, home: x?.[1] ?? back.get(e.hid) ?? e.home, away: x?.[2] ?? back.get(e.aid) ?? e.away, hg: x?.[3] ?? e.hg, ag: x?.[4] ?? e.ag, cup: e.cup, after: e.after, ...extras(x), ...(e.reds !== undefined ? { reds: e.reds } : {}), slug: e.slug, id: e.id })
