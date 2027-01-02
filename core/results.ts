// The results the model learns from: this season and the three before, fetched by the app itself from
// football-data.co.uk. Finished seasons are fetched once, this one at most once a day.
import type { Matches } from '../engine/model'
import { EXTRA_FILES, LEAGUE_FILES, resultName } from './names'
import { COUNTED, type Line } from './table'
import { Refusal, type Host } from './types'

const SEASONS_BEFORE = 3, AT_ONCE = 6, DAY = 86_400_000, EPOCH = Date.UTC(2020, 0, 1)
/** What a line holds; a season kept with an older number is fetched anew (2: with xG and red cards, 3: with shots, corners, fouls and yellow cards). */
const SHAPE = 3
type Season = { fetched_at: string; shape?: number; leagues: Record<string, Line[]> }
/** A league outside the model's, for the match statistics only: its seasons by their first year. */
type Extra = Record<string, { fetched_at: string; seasons: Record<string, Line[]> }>
const FILE = (s: string) => `resultat/${s}.json`, EXTRA = 'resultat/ovriga.json', SITE = 'https://www.football-data.co.uk'
const firstYear = (s: string) => String(2000 + Number(s.slice(0, 2)))

export function seasons(now = new Date()): string[] {
  const y = now.getUTCFullYear() - (now.getUTCMonth() < 6 ? 1 : 0)
  return Array.from({ length: SEASONS_BEFORE + 1 }, (_, k) => y - SEASONS_BEFORE + k).map((x) => `${String(x).slice(2)}${String(x + 1).slice(2)}`)
}

/** The lines by season, where the file holds several ('' where it holds one). */
function readCsv(text: string): Map<string, Line[]> {
  const [head, ...rows] = text.replace(/^\uFEFF|^ï»¿/, '').split(/\r?\n/).map((r) => r.split(',')), at = (...names: string[]) => names.map((c) => head.indexOf(c)).find((k) => k >= 0) ?? -1
  const [D, H, A, HG, AG] = [at('Date'), at('HomeTeam', 'Home'), at('AwayTeam', 'Away'), at('FTHG', 'HG'), at('FTAG', 'AG')], more = ['HxG', 'AxG', 'HR', 'AR', ...COUNTED.flatMap(([h, a]) => [h, a])].map((c) => at(c)), S = at('Season')
  if ([D, H, A, HG, AG].some((c) => c < 0)) throw new Error('ingen resultatfil')
  const out = new Map<string, Line[]>()
  for (const r of rows) {
    if (!r[H] || !r[A] || !r[HG] || !r[AG]) continue
    const [dd, mm, yy] = r[D].split('/').map(Number), day = Math.round((Date.UTC(yy < 100 ? 2000 + yy : yy, mm - 1, dd) - EPOCH) / DAY), season = S < 0 ? '' : r[S].trim().slice(0, 4)
    if (!Number.isFinite(day)) continue
    const line: Line = [day, resultName(r[H].trim()), resultName(r[A].trim()), +r[HG], +r[AG]], extra = more.map((c) => (r[c]?.trim() && Number.isFinite(+r[c]) ? +r[c] : null))
    if (extra.some((x) => x !== null)) line.push(...extra)
    out.set(season, [...(out.get(season) ?? []), line])
  }
  return out
}
export const parseCsv = (text: string): Line[] => [...readCsv(text).values()].flat()

export class Results {
  private seasons = new Map<string, Season>()
  private loading: Promise<void> | null = null
  constructor(private host: Host) {}

  private async season(s: string): Promise<Season | null> {
    if (!this.seasons.has(s)) { const t = await this.host.files.read(FILE(s)); if (t) this.seasons.set(s, JSON.parse(t) as Season) }
    return this.seasons.get(s) ?? null
  }
  /** Brings the results up to date. Without a network the ones at hand are used. */
  refresh(step: (text: string) => void = () => {}, force = false): Promise<void> { return (this.loading ??= this.fetch(step, force).finally(() => (this.loading = null))) }
  private async fetch(step: (text: string) => void, force: boolean): Promise<void> {
    const list = seasons(), current = list.at(-1)!, todo: { s: string; league: string; code: string }[] = []
    for (const s of list) {
      const have = await this.season(s), old = !have || have.shape !== SHAPE || (s === current && (force || Date.now() - Date.parse(have.fetched_at) > DAY * 0.8))
      for (const [league, code] of LEAGUE_FILES) if (old || !(league in have!.leagues)) todo.push({ s, league, code })
    }
    if (!todo.length) return
    let done = 0
    const got = new Map<string, Record<string, Line[]>>(), queue = [...todo]
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let t = queue.shift(); t; t = queue.shift()) {
        try { const lines = parseCsv(await this.host.get(`${SITE}/mmz4281/${t.s}/${t.code}.csv`)); got.set(t.s, { ...got.get(t.s), [t.league]: lines }) } catch { /* what was there stays, and it is asked for again next time */ }
        step(`Hämtar resultat ${++done} av ${todo.length}`)
      }
    }))
    for (const [s, leagues] of got) {
      const old = this.seasons.get(s), before = old?.leagues ?? {}, whole = Object.keys(leagues).length === todo.filter((t) => t.s === s).length
      const next: Season = { fetched_at: whole ? new Date().toISOString() : old?.fetched_at ?? new Date(0).toISOString(), shape: whole ? SHAPE : old?.shape, leagues: { ...before, ...leagues } }
      this.seasons.set(s, next)
      await this.host.files.write(FILE(s), JSON.stringify(next))
    }
  }
  private async every(): Promise<Season[]> { return (await Promise.all(seasons().map((s) => this.season(s)))).filter((x): x is Season => !!x) }

  async matches(): Promise<Matches> {
    const m: Matches = { teams: [], leagues: LEAGUE_FILES.map(([l]) => l), d: [], h: [], a: [], l: [], hg: [], ag: [], hx: [], ax: [] }, at = new Map<string, number>()
    const id = (t: string) => { let i = at.get(t); if (i === undefined) { i = m.teams.length; m.teams.push(t); at.set(t, i) } return i }
    for (const s of await this.every()) for (const [league, lines] of Object.entries(s.leagues)) {
      const l = m.leagues.indexOf(league)
      if (l >= 0) for (const [d, h, a, hg, ag] of lines) { m.d.push(d); m.h.push(id(h)); m.a.push(id(a)); m.l.push(l); m.hg.push(hg); m.ag.push(ag); m.hx.push(null); m.ax.push(null) }
    }
    if (m.d.length < 5000) throw new Refusal(503, 'Resultaten som modellen tränar på gick inte att hämta. Kontrollera nätet och försök igen.')
    return m
  }
  /** Every team the model can rate, by league. */
  async teams(): Promise<Record<string, string[]>> {
    const out: Record<string, Set<string>> = {}
    for (const s of await this.every()) for (const [league, lines] of Object.entries(s.leagues)) for (const [, h, a] of lines) (out[league] ??= new Set()).add(h).add(a)
    return Object.fromEntries(Object.entries(out).map(([l, t]) => [l, [...t].sort((a, b) => a.localeCompare(b, 'sv'))]))
  }
  async status(): Promise<{ max_date: string | null; age_days: number | null; refreshing: boolean }> {
    const last = (await this.every()).reduce((x, s) => Math.max(x, ...Object.values(s.leagues).map((l) => l.reduce((y, r) => Math.max(y, r[0]), -1))), -1)
    return last < 0 ? { max_date: null, age_days: null, refreshing: !!this.loading }
      : { max_date: new Date(EPOCH + last * DAY).toISOString().slice(0, 10), age_days: Math.max(0, Math.floor((Date.now() - EPOCH) / DAY) - last), refreshing: !!this.loading }
  }
  // --- For the match statistics ---
  private extra: Extra | null = null
  private async extraSeasons(league: string, code: string): Promise<Record<string, Line[]>> {
    this.extra ??= await this.host.files.read(EXTRA).then((t) => JSON.parse(t ?? '{}') as Extra).catch(() => ({}))
    const have = this.extra[league]
    if (have && Date.now() - Date.parse(have.fetched_at) < DAY * 0.8) return have.seasons
    const next = { ...have?.seasons }, list = seasons()
    try {
      if (code.startsWith('new/')) for (const [s, lines] of [...readCsv(await this.host.get(`${SITE}/${code}.csv`))].slice(-SEASONS_BEFORE - 1)) next[s] = lines
      else await Promise.all(list.map(async (s) => {
        const y = firstYear(s), now = s === list.at(-1)
        // a season that has not begun has no file yet
        if (now || !next[y]) next[y] = await this.host.get(`${SITE}/mmz4281/${s}/${code}.csv`).then(parseCsv).catch((e) => { if (now) return next[y] ?? []; throw e })
      }))
      this.extra = { ...this.extra, [league]: { fetched_at: new Date().toISOString(), seasons: next } }
      await this.host.files.write(EXTRA, JSON.stringify(this.extra))
    } catch (e) { if (!have) throw e }
    return next
  }
  /** A league's seasons, the newest first, by the year they began; empty for a league the app has no results of. */
  async seasonsOf(league: string): Promise<{ year: number; lines: Line[] }[]> {
    const code = EXTRA_FILES[league], out = code ? Object.entries(await this.extraSeasons(league, code)) : await Promise.all(seasons().map(async (s): Promise<[string, Line[]]> => [firstYear(s), (await this.season(s))?.leagues[league] ?? []]))
    return out.filter(([, l]) => l.length).map(([y, lines]) => ({ year: Number(y), lines })).sort((a, b) => b.year - a.year)
  }
}
