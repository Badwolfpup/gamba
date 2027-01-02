// What the program does with the rounds: opens the next one, updates it before it closes, follows it and scores it.
import type { Built } from '../engine/jobs'
import { OUTCOMES, type Probs, type Sign } from '../engine/payout'
import { fetchDraw, fetchForecast, fetchPool, fetchResult, liveOf, number, slateOf, type Forecast, type Slate, type SlateMatch } from './feeds'
import { Espn } from './espn'
import { matchStats } from './matchstats'
import { mergeRounds } from './merge'
import { learnNames, leagueKind, LIKELY, likeness, LIST, suggest, teamName, TRAINED } from './names'
import { Results } from './results'
import { Setting, Store } from './store'
import { couponOf, fixedOf, GENERATED, inputs, scoreCoupon } from './systems'
import { firstKickoff, FORMAT, lastKickoff, nowIso, Refusal, started, type Game, type Host, type Odds, type Round, type RoundMatch } from './types'

const LIST_AGE = 6 * 3_600_000, LIST_WAIT = 4000
const TRACK = 3 * 3_600_000, SCORE_AFTER = 4 * 3_600_000, AGAIN = 10 * 60_000
export type Job = { state: 'running' | 'done' | 'failed'; step: string | null; last_line: null; error: string | null; draw: number; coupon_date: string }
/** A name on the coupon that the user is asked about, or has answered. `team`: the answer; null: not known yet. `likely`: the first suggestion is much like it. */
export type Asked = { feed: string; team: string | null; match_idx: number; league: string; suggest: string[]; likely: boolean }
export type RoundSigns = { fixed_signs: Record<string, string>; fixed_math: number[]; fixed_group: number[]; pick_signs: Record<string, Sign> }

/** Probabilities from odds, the margin taken out by a power: plain rescaling flatters the outsiders. */
export function fromOdds(odds: Odds): Probs | null {
  const p = OUTCOMES.map((o) => (odds[o] ? 1 / odds[o]! : 0))
  if (p.some((x) => !(x > 0 && x < 1))) return null
  const total = (k: number) => p.reduce((s, x) => s + x ** k, 0)
  let lo = 1, hi = 1
  while (total(hi) > 1 && hi < 1e6) hi *= 2
  for (let n = 0; n < 100; n++) { const mid = (lo + hi) / 2; if (total(mid) > 1) lo = mid; else hi = mid }
  const q = p.map((x) => x ** ((lo + hi) / 2)), s = q.reduce((a, b) => a + b, 0)
  return { 1: q[0] / s, X: q[1] / s, 2: q[2] / s }
}

export class App {
  readonly store: Store
  readonly results: Results
  readonly espn: Espn
  readonly names: Setting<{ names: Record<string, string> }>
  readonly jobs: Partial<Record<Game, Job>> = {}
  private forecasts = new Map<string, { at: number; value: Promise<Forecast | null> }>()
  private asked = new Map<string, number>()
  private busy = new Set<string>()
  private ticking: Promise<void> | null = null

  constructor(readonly host: Host) {
    this.store = new Store(host.files, () => host.changed?.())
    this.results = new Results(host)
    this.espn = new Espn(host)
    this.names = new Setting(host.files, 'lagnamn-egna.json', { names: {} })
  }

  /** What lies behind a match: the table, the teams' matches, their meetings. */
  async stats(league: string, home: string, away: string) {
    const { names } = await this.names.get()
    return matchStats(this.results, this.espn, league, teamName(home, names), teamName(away, names))
  }

  // --- The next round ---------------------------------------------------------------------------------------
  private async slate(game: Game, draw?: number | null) {
    const [d] = await Promise.all([fetchDraw(this.host, game, draw), this.learn()])
    return { draw: d, slate: slateOf(d, (await this.names.get()).names) }
  }
  /** Why a match without odds cannot be priced by the model either: 'expected' in a league it does not follow, 'alias' for a name it should know. */
  private check(m: SlateMatch, teams: Record<string, string[]>, known: Set<string>) {
    const no_odds = !fromOdds(m.odds), missing = no_odds ? [m.home, m.away].filter((t) => !known.has(t)) : []
    return { kind: leagueKind(m.league), no_odds, missing, unpriced: !missing.length ? null : TRAINED.has(m.league) && teams[m.league]?.length ? 'alias' as const : 'expected' as const }
  }
  /** The slate's matches as the page shows them, the names it asks about, and per league the teams to choose from: its own first, then the country's. */
  private asks(slate: Slate, teams: Record<string, string[]>, own: Record<string, string>) {
    const known = new Set(Object.values(teams).flat()), matches = slate.matches.map((m) => ({ ...m, ...this.check(m, teams, known) }))
    const taken = new Set(matches.flatMap((m) => [m.home, m.away]).filter((t) => known.has(t))), choice: Record<string, string[]> = {}
    const names = matches.flatMap((m) => ([m.home, m.away] as const).flatMap((t, k): Asked[] => {
      const feed = m.feed[k], unknown = m.unpriced === 'alias' && m.missing.includes(t)
      if (!unknown && !own[feed]) return []
      const all = (choice[m.league] ??= [...new Set([...(teams[m.league] ?? []), ...Object.keys(teams).filter((l) => l.split('-')[0] === m.league.split('-')[0]).flatMap((l) => teams[l])])])
      const like = suggest(feed, all.filter((x) => x === t || !taken.has(x)))
      return [{ feed, team: unknown ? null : t, match_idx: m.match_idx, league: m.league, suggest: like, likely: !!like[0] && likeness(feed, like[0]) >= LIKELY }]
    }))
    return { matches, names, teams: choice, flagged: matches.filter((m) => m.kind).length, unpriced: matches.filter((m) => m.unpriced).length }
  }
  async preview(game: Game, draw?: number | null) {
    const [{ draw: feed, slate }] = await Promise.all([this.slate(game, draw), this.results.refresh((s) => this.step(game, s))])
    const [pool, teams, seeded, { names }] = await Promise.all([fetchPool(this.host, game, feed), this.results.teams(), this.store.find(game, slate.date), this.names.get()])
    if (!Object.keys(teams).length && slate.matches.some((m) => !fromOdds(m.odds))) throw new Refusal(503, 'Resultaten som modellen tränar på gick inte att hämta. Kontrollera nätet och försök igen.')
    return { open: true as const, draw: slate.draw, coupon_date: slate.date, close_time: slate.closes, seeded: !!seeded, started: started(seeded ?? slate),
      fixed_signs: seeded?.fixed_signs ?? {}, fixed_math: seeded?.fixed_math ?? [], fixed_group: seeded?.fixed_group ?? [], pick_signs: seeded?.pick_signs ?? {}, jackpot_text: pool.jackpot_text ?? null, ...this.asks(slate, teams, names) }
  }
  private step(game: Game, text: string) { const j = this.jobs[game]; if (j?.state === 'running') j.step = text }

  /** Opens a round: the answer comes at once, the work goes on (jobs). `absent`: names the user says the model has no team for. */
  async open(game: Game, draw: number, exception: boolean, signs: RoundSigns, absent: string[] = []): Promise<Job> {
    if (Object.values(this.jobs).some((j) => j?.state === 'running')) throw new Refusal(409, 'En omgång håller redan på att byggas.')
    const p = await this.preview(game, draw)
    if (p.seeded) throw new Refusal(400, `Omgången ${p.coupon_date} finns redan.`)
    if (p.started) throw new Refusal(400, 'Omgången har redan startat.')
    if (p.names.some((n) => !n.team && !absent.includes(n.feed))) throw new Refusal(400, 'Tala om vilka lag de okända namnen är först.')
    if (p.flagged && !exception) throw new Refusal(400, 'Omgången har cup- eller landskampsmatcher. Godkänn den som ett undantag.')
    if (Object.values(this.jobs).some((j) => j?.state === 'running')) throw new Refusal(409, 'En omgång håller redan på att byggas.')
    const job: Job = (this.jobs[game] = { state: 'running', step: 'Hämtar omgången', last_line: null, error: null, draw, coupon_date: p.coupon_date })
    void this.make(game, draw, signs).then(() => { job.state = 'done'; job.step = null }, (e: Error) => { job.state = 'failed'; job.error = e.message }).finally(() => this.host.changed?.())
    return job
  }
  private async make(game: Game, draw: number, signs: RoundSigns): Promise<void> {
    const { draw: feed, slate } = await this.slate(game, draw), pool = await fetchPool(this.host, game, feed), now = nowIso()
    this.step(game, 'Räknar chanserna')
    const matches = await this.price(slate, null)
    const r: Round = { format: FORMAT, game, date: slate.date, draw: slate.draw, closes: slate.closes, updated_at: now, folket_at: now, modelled_at: now, generated_at: null, matches, pool,
      ...signs, result: null, turnover: null, coupons: [], drafts: [], gone: {}, notes: [] }
    const { built, notes } = await this.build(r, GENERATED, (n) => this.step(game, `Bygger systemen, ${n} av ${GENERATED.length} klara`))
    r.coupons = built.map((b) => couponOf(b)); r.notes = notes; r.generated_at = nowIso()
    // merged, should it have been synced in from the other device meanwhile
    await this.store.merge(r, mergeRounds)
  }

  /** What the model says, trained on the results at hand; null for a match it lacks a team for, or all when there are no results. */
  private async own(slate: Slate): Promise<(Probs | null)[]> {
    const games = slate.matches.map(({ home, away, league }) => ({ home, away, league }))
    try { await this.results.refresh(); return await this.host.run({ kind: 'fit', matches: await this.results.matches(), games }) } catch { return games.map(() => null) }
  }
  /** The slate with fresh probabilities: from the odds, or from the model where there are none yet. */
  private async price(slate: Slate, before: Round | null): Promise<RoundMatch[]> {
    const own = await this.own(slate)
    return slate.matches.map((m, k): RoundMatch => {
      const old = before?.matches.find((x) => x.match_idx === m.match_idx), { feed: _, ...rest } = m, odds = fromOdds(m.odds)
      if (!odds && !own[k] && !old) throw new Refusal(409, `${m.home} – ${m.away} har varken odds eller modell. Försök igen när Svenska Spel har lagt ut oddsen.`)
      return { ...rest, live: old?.live ?? null, own: own[k] ?? old?.own ?? null, ...(odds ? { model: odds, unpriced: false, prob_source: 'odds' } : own[k] ? { model: own[k], unpriced: false, prob_source: 'model' }
        : { model: old!.model, unpriced: old!.unpriced, prob_source: old!.prob_source }) }
    })
  }
  private async build(r: Round, systems: string[], done: (n: number) => void = () => {}): Promise<{ built: Built[]; notes: string[] }> {
    let n = 0
    const notes: string[] = [], options = { fixed: fixedOf(r), fixedMath: r.fixed_math, fixedGroup: r.fixed_group }
    const built = await Promise.all(systems.map(async (system) => {
      try { return await this.host.run({ kind: 'system', system, game: r.game, pool: r.pool, matches: inputs(r, true), options }) }
      catch (e) { if (!(e instanceof Refusal)) throw e; notes.push(`${system}: ${e.message}`); return null } finally { done(++n) }
    }))
    return { built: built.filter((b): b is Built => !!b), notes: notes.sort() }
  }

  // --- An open round ----------------------------------------------------------------------------------------
  /** Fresh folket, odds, pool, results and model; then the systems not played are built again. */
  async refresh(game: Game, date: string, signs?: Partial<RoundSigns>) {
    const key = `${game} ${date}`, r = await this.store.get(game, date)
    if (r.result) throw new Refusal(400, 'Omgången är redan rättad.')
    if (started(r)) throw new Refusal(400, 'Omgången har startat, så raderna är vad de är.')
    if (this.busy.has(key)) throw new Refusal(409, 'Omgången uppdateras redan.')
    this.busy.add(key)
    try {
      const { draw: feed, slate } = await this.slate(game, r.draw)
      if (slate.date !== date) throw new Refusal(409, `Svenska Spels omgång ${slate.draw} stänger ${slate.date}, inte ${date}.`)
      const [pool, matches] = [await fetchPool(this.host, game, feed), await this.price(slate, r)], now = nowIso()
      const next: Round = { ...r, ...signs, matches, pool, closes: slate.closes, updated_at: now, folket_at: now, modelled_at: now }
      const systems = GENERATED.filter((s) => !r.coupons.some((c) => !c.is_custom && c.system === s && c.locked)), { built, notes } = await this.build(next, systems)
      return await this.store.update(game, date, (x) => {
        if (started(x)) throw new Refusal(400, 'Omgången startade medan systemen byggdes, så inget ändrades.')
        const locked = new Set(x.coupons.filter((c) => !c.is_custom && c.locked).map((c) => c.system)), fresh = built.filter((b) => !locked.has(b.system))
        const changes = x.matches.filter((m, k) => OUTCOMES.some((o) => Math.abs(m.folket[o] - matches[k].folket[o]) >= 0.005)).length
        Object.assign(x, signs, { matches, pool, closes: slate.closes, draw: slate.draw, updated_at: now, folket_at: now, modelled_at: now, notes, generated_at: nowIso() })
        x.coupons = [...fresh.map((b) => couponOf(b)), ...x.coupons.filter((c) => c.is_custom || c.locked || !systems.includes(c.system))]
        return { game, coupon_date: date, refreshed: fresh.map((b) => b.system), skipped_locked: [...locked], folket_changes: changes, notes }
      })
    } finally { this.busy.delete(key) }
  }

  /** The forecast "if it ended now", asked for at most once a minute. */
  forecast(r: Round): Promise<Forecast | null> {
    const key = `${r.game} ${r.draw}`, hit = this.forecasts.get(key)
    if (hit && Date.now() - hit.at < 60_000) return hit.value
    const value = fetchForecast(this.host, r.game, r.draw!)
    this.forecasts.set(key, { at: Date.now(), value })
    value.catch(() => this.forecasts.delete(key))
    return value
  }

  score(game: Game, date: string, result: Omit<NonNullable<Round['result']>, 'at'>, turnover: number | null, scores: Record<number, [number, number]> = {}) {
    return this.store.update(game, date, (r) => {
      const at = nowIso()
      r.result = { ...result, at }; r.turnover = turnover ?? r.turnover
      for (const m of r.matches) if (scores[m.match_idx]) m.live = { state: 'post', description: 'Slut', detail: 'FT', home_score: scores[m.match_idx][0], away_score: scores[m.match_idx][1], updated_at: at }
      for (const c of r.coupons) scoreCoupon(r, c)
      return Object.fromEntries(r.coupons.map((c) => [c.system, c.score]))
    })
  }

  // --- Looking after the rounds -----------------------------------------------------------------------------
  /** Once a minute while the program is open: live scores, the final turnover and the result. Never builds systems. */
  tick(): Promise<void> { return (this.ticking ??= this.look().finally(() => (this.ticking = null))) }
  private due(key: string) { if (Date.now() - (this.asked.get(key) ?? 0) < AGAIN) return false; this.asked.set(key, Date.now()); return true }
  private async look(): Promise<void> {
    const now = Date.now()
    for (const r of await this.store.list()) {
      if (r.result || !r.draw || firstKickoff(r) > now) continue
      const { game, date, draw } = r
      try {
        if (now > lastKickoff(r) + SCORE_AFTER) {
          if (!this.due(`${game} ${date} result`)) continue
          const res = await fetchResult(this.host, game, draw)
          if (res) { await this.score(game, date, { row: res.row, dividends: res.dividends }, res.turnover, res.scores); continue }
        }
        const open = r.matches.filter((m) => m.kickoff_utc && Date.parse(m.kickoff_utc) <= now && m.live?.state !== 'post' && (Date.parse(m.kickoff_utc) >= now - TRACK || m.live?.state === 'in' || !m.live))
        if (!open.length && (r.turnover !== null || !this.due(`${game} ${date} sale`))) continue
        const feed = await fetchDraw(this.host, game, draw), sale = number(feed.currentNetSale), live = new Map(feed.drawEvents.map((e) => [e.eventNumber, liveOf(e.match)]))
        await this.store.update(game, date, (x) => {
          for (const m of x.matches) { const l = live.get(m.match_idx); if (l && open.some((o) => o.match_idx === m.match_idx)) m.live = l }
          if (x.turnover === null && sale && Date.parse(feed.regCloseTime) < now) x.turnover = sale
        })
      } catch { /* no network, or Svenska Spel does not answer: the next minute, then */ }
    }
  }
  /** Names learnt since the program was built; the app works without. */
  /** Names put right since the app was built. Waited for a moment at most: without them, the ones it has. */
  private learnt = { at: 0, done: Promise.resolve() }
  private learn(): Promise<void> {
    if (Date.now() - this.learnt.at > LIST_AGE) this.learnt = { at: Date.now(), done: this.host.get(LIST).then(learnNames).catch(() => { this.learnt.at = Date.now() - LIST_AGE + AGAIN }) }
    return Promise.race([this.learnt.done, new Promise<void>((r) => setTimeout(r, LIST_WAIT))])
  }
}

/** Rounds from the old program, laid in the folder as import.json: merged with what is here. */
export async function takeImport(app: App): Promise<number> {
  const text = await app.host.files.read('import.json')
  if (!text) return 0
  const rounds = JSON.parse(text) as Round[]
  for (const r of rounds) await app.store.merge(r, mergeRounds)
  await app.host.files.write('import-klar.json', text)
  await app.host.files.remove('import.json')
  return rounds.length
}
