// ESPN's open feed: cup matches, points taken from a team, and what happened in a match. It is nobody's promise: whatever
// is missing here, the page shows without. What is fetched is kept in one file and used again, also without a network. Few
// questions at a time, and none for a while after a no.
import { ESPN } from './names'
import { dayOf } from './table'
import { Refusal, type Files, type Host } from './types'

const SITE = 'https://site.api.espn.com/apis', SOCCER = `${SITE}/site/v2/sports/soccer`, FILE = 'resultat/espn.json'
const HOUR = 3_600_000, FRESH = 12 * HOUR, KEPT = 45 * 24 * HOUR, FOREVER = Infinity, AT_ONCE = 4, PAUSE = HOUR / 2

export type Side = 'h' | 'a'
/** A finished match. `cup`: the competition when it is not a league; `after`: decided in extra time or on penalties. */
export type Played = { id: string; slug: string; cup: string | null; day: number; home: string; away: string; hid: string; aid: string; hg: number; ag: number; after: 'förl.' | 'str.' | null; reds?: number }
export type Standing = { id: string; name: string; deducted: number }
export type Happening = { minute: string; side: Side; kind: 'goal' | 'own' | 'penalty' | 'red'; who: string }
export type Detail = { events: Happening[]; stats: { name: string; home: number; away: number }[] }

const CUPS: Record<string, string> = { 'eng.fa': 'FA-cupen', 'eng.league_cup': 'Ligacupen', 'eng.trophy': 'EFL Trophy', 'eng.charity': 'Community Shield', 'esp.copa_del_rey': 'Spanska cupen', 'esp.super_cup': 'Spanska supercupen',
  'ger.dfb_pokal': 'Tyska cupen', 'ger.super_cup': 'Tyska supercupen', 'ita.coppa_italia': 'Italienska cupen', 'ita.super_cup': 'Italienska supercupen', 'fra.coupe_de_france': 'Franska cupen', 'fra.super_cup': 'Franska supercupen',
  'ned.cup': 'Nederländska cupen', 'ned.supercup': 'Nederländska supercupen', 'por.taca.portugal': 'Portugisiska cupen', 'sco.tennents': 'Skotska cupen', 'sco.cis': 'Skotska ligacupen', 'sco.challenge': 'Challenge Cup', 'uefa.champions': 'Champions League', 'uefa.europa': 'Europa League',
  'uefa.europa.conf': 'Conference League', 'uefa.super_cup': 'Europeiska supercupen', 'fifa.cwc': 'Klubb-VM' }
const isLeague = (slug: string) => /^[a-z]{3}\.\d+$/.test(slug)
/** A competition's name; null for a league, undefined for friendlies and the like. */
function cupOf(slug: string, name: string): string | null | undefined {
  if (isLeague(slug)) return null
  if (!/^(eng|esp|ger|ita|fra|ned|por|bel|tur|gre|sco|swe|den|uefa|fifa)\./.test(slug) || /friendl|gamper|trofeo|trophy_tour/i.test(`${slug} ${name}`)) return undefined
  if (/promotion|relegation/i.test(name)) return 'Kvalspel'
  return CUPS[slug] ?? (slug.endsWith('_qual') && CUPS[slug.slice(0, -5)] ? `${CUPS[slug.slice(0, -5)]}, kval` : name)
}

type Team = { id: string; displayName: string }
type Event = { id: string; date: string; league?: { slug?: string; name?: string }; season?: { slug?: string }
  competitions: { status: { type: { name: string; completed: boolean } }; competitors: { homeAway: string; team: Team; score?: string | { value?: number } }[]; details?: { redCard?: boolean }[] }[] }
function played(e: Event, slug: string, name = ''): Played[] {
  const c = e.competitions[0], cup = cupOf(slug, name), [h, a] = ['home', 'away'].map((w) => c.competitors.find((x) => x.homeAway === w)), status = c.status.type.name
  const goals = (x: typeof h) => Number(typeof x?.score === 'object' ? x.score.value : x?.score ?? NaN), hg = goals(h), ag = goals(a)
  if (!c.status.type.completed || cup === undefined || !h || !a || !Number.isFinite(hg + ag) || /POSTPONED|CANCEL|ABANDON|FORFEIT/.test(status)) return []
  return [{ id: e.id, slug, cup, day: dayOf(e.date), home: h.team.displayName, away: a.team.displayName, hid: h.team.id, aid: a.team.id, hg, ag, after: /AET/.test(status) ? 'förl.' : /PEN/.test(status) ? 'str.' : null, ...(c.details ? { reds: c.details.filter((d) => d.redCard).length } : {}) }]
}

const SHOWN: [string, string][] = [['possessionPct', 'Bollinnehav %'], ['totalShots', 'Skott'], ['shotsOnTarget', 'Skott på mål'], ['wonCorners', 'Hörnor'], ['foulsCommitted', 'Regelbrott'], ['offsides', 'Offside'], ['yellowCards', 'Gula kort'], ['redCards', 'Röda kort']]
type Summary = { header?: { competitions?: { status?: { type?: { completed?: boolean } } }[] }; boxscore?: { teams?: { homeAway: string; team: Team; statistics?: { name: string; displayValue: string }[] }[] }
  keyEvents?: { type: { text: string }; clock?: { displayValue?: string }; scoringPlay?: boolean; shootout?: boolean; team?: { id?: string }; participants?: { athlete?: { displayName?: string } }[] }[] }
export function detailOf(x: Summary): Detail {
  const teams = x.boxscore?.teams ?? [], [h, a] = ['home', 'away'].map((w) => teams.find((t) => t.homeAway === w)), value = (t: typeof h, k: string) => { const v = t?.statistics?.find((s) => s.name === k)?.displayValue; return v ? Number(v) : NaN }
  return {
    events: (x.keyEvents ?? []).filter((e) => !e.shootout && (e.scoringPlay || /red card/i.test(e.type.text))).map((e) => ({
      minute: (e.clock?.displayValue ?? '').replace(/'/g, ''), side: e.team?.id === h?.team.id ? 'h' : 'a', who: e.participants?.[0]?.athlete?.displayName ?? '',
      kind: /red card/i.test(e.type.text) ? 'red' : /own goal/i.test(e.type.text) ? 'own' : /penalty/i.test(e.type.text) ? 'penalty' : 'goal' })),
    stats: SHOWN.map(([k, name]) => ({ name, home: value(h, k), away: value(a, k) })).filter((s) => Number.isFinite(s.home + s.away)),
  }
}

type Kept = Record<string, { at: number; value: unknown }>
export class Espn {
  private kept: Promise<Kept> | null = null
  private asking = new Map<string, Promise<unknown>>()
  private writing: Promise<void> = Promise.resolve()
  private files: Files
  constructor(private host: Host) { this.files = host.files }

  private free = AT_ONCE
  private line: (() => void)[] = []
  private closed = 0
  private async get(url: string): Promise<string> {
    if (this.free) this.free--; else await new Promise<void>((go) => this.line.push(go))
    try {
      if (Date.now() < this.closed) throw new Refusal(503, 'ESPN svarar inte just nu. Försök igen om en stund.')
      return await this.host.get(url)
    } catch (e) { if (/svarade (403|429)/.test((e as Error).message)) this.closed = Date.now() + PAUSE; throw e } finally { const next = this.line.shift(); if (next) next(); else this.free++ }
  }

  private load() { return (this.kept ??= this.files.read(FILE).then((t) => JSON.parse(t ?? '{}') as Kept).catch((): Kept => ({}))) }
  /** The answer at hand while it is younger than `age`, else a new one; an old one rather than none. */
  private async ask<T>(key: string, url: string, age: number | ((x: T) => number), make: (x: any) => T): Promise<T> {
    const kept = await this.load(), have = kept[key] as { at: number; value: T } | undefined
    if (have && Date.now() - have.at < (typeof age === 'function' ? age(have.value) : age)) return have.value
    let job = this.asking.get(key) as Promise<T> | undefined
    if (!job) {
      job = this.get(url).then((t) => make(JSON.parse(t))).then((value) => { kept[key] = { at: Date.now(), value }; this.save(kept); return value }, (e) => { if (have) return have.value; throw e }).finally(() => this.asking.delete(key))
      this.asking.set(key, job)
    }
    return job
  }
  private saving = false
  /** One write for all that came in the same moment. */
  private save(kept: Kept) {
    if (this.saving) return
    this.saving = true
    this.writing = new Promise((r) => setTimeout(r, 1500)).then(() => {
      this.saving = false
      for (const [k, v] of Object.entries(kept)) if (Date.now() - v.at > KEPT) delete kept[k]
      return this.files.write(FILE, JSON.stringify(kept))
    }).catch(() => {})
  }
  /** Settles when everything fetched is on disk. */
  saved() { return this.writing }

  /** A league's teams. `groups`: more than one when the league has been split for its last rounds. */
  standings(league: string, year: number): Promise<{ teams: Standing[]; groups: number }> {
    return this.ask(`tabell ${league} ${year}`, `${SITE}/v2/sports/soccer/${ESPN[league]}/standings?season=${year}`, 3 * 24 * HOUR, (x: { children?: { standings: { entries: { team: Team; stats: { name: string; value?: number }[] }[] } }[] }) => ({
      teams: (x.children ?? []).flatMap((c) => c.standings.entries.map((e) => ({ id: e.team.id, name: e.team.displayName, deducted: Math.abs(e.stats.find((s) => s.name === 'deductions')?.value ?? 0) }))), groups: x.children?.length ?? 0 }))
  }
  /** Every match a team has finished in a season, the newest first. */
  schedule(team: string, year: number): Promise<Played[]> {
    const over = Date.now() > Date.UTC(year + 1, 7, 1)
    return this.ask(`lag ${team} ${year}`, `${SOCCER}/all/teams/${team}/schedule?season=${year}`, over ? FOREVER : FRESH, (x: { events?: Event[] }) =>
      (x.events ?? []).flatMap((e) => played(e, e.league?.slug ?? '', e.league?.name)).sort((a, b) => b.day - a.day))
  }
  /** A league's finished matches in a month (yyyymm), play-offs left out. */
  month(league: string, month: string): Promise<Played[]> {
    const over = Date.now() > Date.UTC(Number(month.slice(0, 4)), Number(month.slice(4)), 3)
    return this.ask(`manad ${league} ${month}`, `${SOCCER}/${ESPN[league]}/scoreboard?dates=${month}&limit=300`, over ? FOREVER : FRESH, (x: { events?: Event[] }) =>
      (x.events ?? []).filter((e) => !/play-?off|semi|final/i.test(e.season?.slug ?? '')).flatMap((e) => played(e, ESPN[league])))
  }
  detail(slug: string, id: string): Promise<Detail> { return this.ask(`match ${id}`, `${SOCCER}/${slug}/summary?event=${id}`, (d) => (d.stats.length ? FOREVER : FRESH), detailOf) }
}
