// The generated U-systems u200, u500 and u1000 (gamba: generate_reduced and the annealing search).
import { band, baseSign, COLOURS, evaluateCustom, floorCut, framePicks, frameSize, halfGuard, MAX_SPIKES, spikes, structureRules, uSign, type CustomStats, type Frame, type Group, type Rules } from './frame'
import { optimiseCustom } from './optimise'
import { combo, SystemError, type MatchInput, type Pool, type Sign } from './payout'
import { allowedRanges, chooseRanges, fold, type Choice, type Fold } from './ranges'
import { random, type Random } from './random'

export const CAPS: Record<string, number> = { u200: 200, u500: 500, u1000: 1000 }
export const FLOORS: Record<string, number> = { u200: 20_000, u500: 50_000, u1000: 100_000 }
export const MIN_GUARANTEE = 0.9
const FLOOR_STEP = 0.8, FLOOR_MIN = 1000
export const SEARCH = { seed: 20261011, runs: 16, moves: 40_000, probe: 12_000, pRuns: 6, pMoves: 40_000 }
const HOT = 0.3, COLD = 0.003, GROUPS = 3

/** `fixedMath`: guards kept out of every group. `fixedGroup`: guards that must lie in one. */
export type RoundSigns = { fixed?: Frame | null; fixedMath?: number[] | null; fixedGroup?: number[] | null }
export type UOptions = RoundSigns & { floor?: number | null; minGuarantee?: number | null; minSpikes?: number | null; maxSpikes?: number | null; ceilingX?: number | null; search?: boolean }
export type USystem = {
  kind: 'reduced'; system: string; cap: number; frame: Frame; picks: ReturnType<typeof framePicks>; groups: Group[]; stats: CustomStats
  floor: number; floor_target: number | null; ceiling: number | null; min_guarantee: number | null; guarantee_met: boolean
  min_spikes: number; max_spikes: number | null
}

/** A half guard of the round is a floor: its match becomes free, with that half guard and never a spike. */
export function roundHalves(matches: MatchInput[], fixedIn?: Frame | null) {
  const fixed: Frame = {}, half: Frame = {}
  for (const [i, v] of Object.entries(fixedIn ?? {})) if (v.length === 2) half[+i] = combo(...v); else fixed[+i] = v
  return { matches: matches.map((m) => (half[m.match_idx] ? { ...m, half: half[m.match_idx] } : m)), fixed, halves: Object.keys(half).map(Number).sort((a, b) => a - b) }
}
export const certainty = (m: MatchInput) => Math.max(...Object.values(m.model))

/** The unpriced matches that stay guarded, least certain first, as many as the rules leave room for. */
function startGuards(matches: MatchInput[], cap: number, rules: Rules, fixed: Frame, halves: number[]): number[] {
  const n = matches.length, rows = frameSize(fixed) * 2 ** halves.length, guards = Object.values(fixed).filter((v) => v.length > 1).length + halves.length
  const { min_spikes: lo, max_spikes: hi, max_frame: most } = rules
  const out = matches.filter((m) => m.unpriced && !(m.match_idx in fixed) && !halves.includes(m.match_idx)).sort((a, b) => certainty(a) - certainty(b)).map((m) => m.match_idx)
  while (out.length && (rows * 2 ** out.length > most || n - guards - out.length < lo)) out.pop()
  const least = rows * 2 ** Math.max(hi == null ? 0 : Math.max(0, n - hi - guards), out.length)
  if (least > most) {
    let s = 0
    while (s < n && rows * 2 ** Math.max(0, n - s - guards) > most) s++
    throw new SystemError(`Högst ${hi} spikar ger minst ${least.toLocaleString('sv-SE')} rader före villkoren, men högst ${most.toLocaleString('sv-SE')} är tillåtna för ${cap} rader. Lägsta möjliga max spikar är ${s}.`)
  }
  if (n - guards < lo) throw new SystemError(`Omgångens tecken lämnar bara ${n - guards} möjliga spikar, minst ${lo} krävs.`)
  return out
}

/** Levels as numbers: 0 spike, 1 half, 2 full, -1 set by the round. Places: -1 no guard, 0 mathematical, 1–3 a group. */
type Point = { lv: Int8Array; at: Int8Array }

class Search {
  readonly idxs: number[]; readonly free: number[]; private readonly options: number[][]; private readonly signs: string[][]
  private readonly fixedRows: number; private readonly fixedSpikes: number
  private readonly inBand: (q: number) => boolean; private folds = new Map<number, Fold>()
  private readonly slot = new Int8Array(13)

  constructor(readonly matches: MatchInput[], pool: Pool, readonly cap: number, floor: number, ceiling: number | null, readonly minG: number | null,
    readonly rules: Rules, readonly fixed: Frame, noSpike: number[], readonly math: Set<number>, readonly must: Set<number>) {
    this.idxs = matches.map((m) => m.match_idx)
    this.free = matches.flatMap((m, k) => (m.match_idx in fixed ? [] : [k]))
    this.options = matches.map((m) => (noSpike.includes(m.match_idx) ? [1, 2] : [0, 1, 2]))
    this.signs = matches.map((m) => (m.match_idx in fixed ? [fixed[m.match_idx]] : [baseSign(m), halfGuard(m), '1X2']))
    this.fixedRows = frameSize(fixed); this.fixedSpikes = spikes(fixed)
    this.inBand = band(pool, floor, ceiling)
  }
  sign(k: number, lv: Int8Array) { return this.signs[k][Math.max(lv[k], 0)] }
  frame(lv: Int8Array): Frame { return Object.fromEntries(this.idxs.map((i, k) => [i, this.sign(k, lv)])) }
  valid(lv: Int8Array) {
    let sp = this.fixedSpikes, rows = this.fixedRows
    for (const k of this.free) { if (lv[k] === 0) sp++; rows *= lv[k] + 1 }
    return rows <= this.rules.max_frame && sp >= this.rules.min_spikes && (this.rules.max_spikes == null || sp <= this.rules.max_spikes)
  }
  private fold(lv: Int8Array): Fold {
    let key = 0
    for (const k of this.free) key = key * 3 + lv[k]
    let f = this.folds.get(key)
    if (!f) {
      if (this.folds.size > 4000) this.folds.clear()
      const frame = this.frame(lv)
      f = fold(this.matches, frame, Object.fromEntries(this.matches.map((m) => [m.match_idx, uSign(m, frame[m.match_idx])])), this.inBand)
      this.folds.set(key, f)
    }
    return f
  }
  /** The groups of two or more, as match positions. */
  groups(at: Int8Array): number[][] {
    const g: number[][] = [[], [], []]
    for (let k = 0; k < at.length; k++) if (at[k] > 0) g[at[k] - 1].push(k)
    return g.filter((x) => x.length > 1)
  }
  evaluate(s: Point): Choice | null {
    const sizes = [0, 0, 0], to = [-1, -1, -1]
    for (let k = 0; k < s.at.length; k++) if (s.at[k] > 0) sizes[s.at[k] - 1]++
    const n: number[] = []
    for (let g = 0; g < GROUPS; g++) { if (sizes[g] > this.rules.max_group) return null; if (sizes[g] > 1) { to[g] = n.length; n.push(sizes[g]) } }
    if (this.must.size) for (let k = 0; k < s.at.length; k++) if (this.must.has(this.idxs[k]) && (s.at[k] < 1 || to[s.at[k] - 1] < 0)) return null
    let b = 0
    for (let k = 0; k < s.at.length; k++) if (s.at[k] >= 0 || this.sign(k, s.lv).length > 1) this.slot[b++] = s.at[k] > 0 ? to[s.at[k] - 1] : -1
    return chooseRanges(this.fold(s.lv), this.slot, n, n.map((x) => allowedRanges(x, true, false)), this.cap, this.minG)
  }
  fits = (c: Choice | null) => !!c && c.fits && c.rows > 0
  score(c: Choice | null): number {
    if (!c) return -1e9
    if (this.fits(c)) return Math.log(Math.max(c.p13, 1e-300))
    return -60 - 40 * Math.max(0, (this.minG ?? 0) - c.reach) - 0.01 * Math.max(0, c.free > 0 ? 0 : c.minRows - this.cap) + Math.log(Math.max(c.free, 1e-30)) / 60
  }
  private canGroup(k: number, lv: Int8Array) { return this.sign(k, lv).length > 1 && !this.math.has(this.idxs[k]) }
  randomPoint(r: Random): Point | null {
    for (let t = 0; t < 500; t++) {
      const lv = new Int8Array(13).fill(-1)
      for (const k of this.free) lv[k] = r.choice(this.options[k])
      if (this.valid(lv)) return { lv, at: Int8Array.from(this.idxs, (_, k) => (this.canGroup(k, lv) ? (this.must.has(this.idxs[k]) ? 1 + r.below(GROUPS) : r.below(GROUPS + 1)) : -1)) }
    }
    return null
  }
  /** A finished system as a point of the search; null when it lies outside it. */
  pointOf(frame: Frame, groups: Group[]): Point | null {
    const lv = new Int8Array(13).fill(-1)
    for (const k of this.free) { const v = frame[this.idxs[k]]; lv[k] = v.length - 1; if (this.signs[k][v.length - 1] !== v || !this.options[k].includes(lv[k])) return null }
    if (this.idxs.some((i) => i in this.fixed && this.fixed[i] !== frame[i])) return null
    const at = Int8Array.from(this.idxs, (_, k) => (this.canGroup(k, lv) ? 0 : -1))
    for (const [g, x] of groups.entries()) for (const i of x.matches) { const k = this.idxs.indexOf(i); if (at[k] < 0) return null; at[k] = g + 1 }
    return { lv, at }
  }
  private neighbour(s: Point, r: Random): Point | null {
    const u = r.next(), guards: number[] = []
    for (let k = 0; k < 13; k++) if (s.at[k] >= 0) guards.push(k)
    if (u < 0.45 && guards.length) {
      const at = s.at.slice(), k = r.choice(guards), to = r.below(GROUPS)
      at[k] = to >= at[k] ? to + 1 : to
      return { lv: s.lv, at }
    }
    if (u < 0.55 && guards.length > 1) {
      const at = s.at.slice(), [a, b] = r.two(guards)
      at[a] = s.at[b]; at[b] = s.at[a]
      return { lv: s.lv, at }
    }
    if (!this.free.length) return null
    const lv = s.lv.slice()
    if (u < 0.85) { const k = r.choice(this.free); lv[k] = r.choice(this.options[k].filter((x) => x !== lv[k])) }
    else {
      const sp = this.free.filter((k) => lv[k] === 0), gd = this.free.filter((k) => lv[k] > 0 && this.options[k][0] === 0)
      if (!sp.length || !gd.length) return null
      lv[r.choice(sp)] = 1 + r.below(2); lv[r.choice(gd)] = 0
    }
    if (!this.valid(lv)) return null
    const at = s.at.slice()
    for (let k = 0; k < 13; k++) if (!this.canGroup(k, lv)) at[k] = -1; else if (at[k] < 0) at[k] = r.below(GROUPS + 1)
    return { lv, at }
  }
  anneal(start: Point, moves: number, r: Random, giveUp: number | null): { score: number; point: Point; choice: Choice | null } {
    let cur = start, c = this.evaluate(cur), s = this.score(c), best = { score: s, point: cur, choice: c }
    for (let it = 0; it < moves; it++) {
      if (it === giveUp && !this.fits(best.choice)) break
      const next = this.neighbour(cur, r)
      if (!next) continue
      c = this.evaluate(next)
      const s2 = this.score(c)
      if (s2 >= s || r.next() < Math.exp((s2 - s) / (HOT * (COLD / HOT) ** (it / moves)))) { cur = next; s = s2; if (s > best.score) best = { score: s, point: cur, choice: c } }
    }
    return best
  }
}

export function generateU(matchesIn: MatchInput[], system: string, pool: Pool, o: UOptions = {}): USystem {
  const cap = CAPS[system], rules = structureRules(cap, o.minSpikes, o.maxSpikes ?? MAX_SPIKES[cap])
  const { matches, fixed, halves } = roundHalves(matchesIn, o.fixed)
  const math = new Set((o.fixedMath ?? []).map(Number).filter((i) => halves.includes(i) || (fixed[i] ?? '').length > 1))
  const must = new Set((o.fixedGroup ?? []).map(Number).filter((i) => !math.has(i) && (halves.includes(i) || (fixed[i] ?? '').length > 1)))
  const mustNames = `match ${[...must].sort((a, b) => a - b).join(', ')}`
  if (must.size === 1 && !matches.some((m) => !must.has(m.match_idx) && !math.has(m.match_idx) && (fixed[m.match_idx] ?? '').length !== 1))
    throw new SystemError(`U på ${mustNames} går inte: en grupp behöver minst två matcher, och alla andra är spikar eller M.`)
  const guarded = startGuards(matches, cap, rules, fixed, halves), noSpike = [...guarded, ...halves]
  const asked = o.minGuarantee === undefined ? MIN_GUARANTEE : o.minGuarantee || null

  const finish = (frame: Frame, groups: Group[], floor: number, ceiling: number | null, g: number | null, fits: boolean): USystem => {
    const stats = evaluateCustom(matches, pool, frame, groups, floor, ceiling)
    return { kind: 'reduced', system, cap, frame, picks: framePicks(frame), groups: stats.groups.map(({ auto: _, fixed_range: __, ...x }) => ({ ...x, tier: 'mixed' })), stats,
      floor, floor_target: null, ceiling, min_guarantee: g, guarantee_met: fits && (!g || (stats.guarantee ?? 0) >= g - 1e-9), min_spikes: rules.min_spikes, max_spikes: rules.max_spikes }
  }
  const good = (x: USystem | null) => !!x && x.stats.kept > 0 && x.guarantee_met

  const attempt = (floor: number, g0: number | null): USystem | null => {
    const g = floor ? g0 : null, ceiling = o.ceilingX && floor ? o.ceilingX * floor : null
    const out = optimiseCustom(matches, pool, fixed, [], cap, { floor, ceiling, minGuarantee: g, rules, noSpike, noGroup: math, mustGroup: must,
      undecided: Object.keys(fixed).map(Number).filter((i) => fixed[i].length > 1 && !math.has(i)) })
    const plan = out.fits ? out : out.reason === 'guarantee' ? out.closest : null
    // a group that rules nothing out is tidied away, and with it a guard that had to lie in one
    const greedy = plan && [...must].every((i) => plan.groups.some((x) => x.n > 1 && x.matches.includes(i))) ? finish(plan.frame, plan.groups, floor, ceiling, g, out.fits) : null
    if (o.search === false) return greedy
    const search = new Search(matches, pool, cap, floor, ceiling, g, rules, fixed, noSpike, math, must), r = random(SEARCH.seed + cap + Math.trunc(floor))
    const from = greedy && good(greedy) ? search.pointOf(greedy.frame, greedy.groups) : null
    let best: ReturnType<Search['anneal']> | null = null, found = !!from
    for (let run = 0; run < SEARCH.runs; run++) {
      const start = run === 0 && from ? from : search.randomPoint(r)
      if (!start) continue
      const b = search.anneal(start, SEARCH.moves, r, found ? null : SEARCH.probe)
      if (!best || b.score > best.score) best = b
      found ||= search.fits(best.choice)
      if (run === 0 && !found) break
    }
    if (!best || !search.fits(best.choice)) return greedy
    const { point } = best, choice = best.choice!, frame = search.frame(point.lv)
    const groups: Group[] = search.groups(point.at).map((x, k) => {
      const mem = x.map((at) => search.idxs[at])
      return { colour: COLOURS[k], matches: mem, base: Object.fromEntries(x.map((at) => [search.idxs[at], uSign(matches[at], frame[search.idxs[at]])])) as Record<string, Sign>,
        n: mem.length, min_correct: choice.ranges[k][0], max_correct: choice.ranges[k][1] }
    })
    const mine = finish(frame, groups, floor, ceiling, g, true)
    // trusted only when the exact evaluation agrees
    if (!good(mine) || mine.stats.kept > cap || !search.valid(point.lv)) return greedy
    return !greedy || !good(greedy) || mine.stats.p13 > greedy.stats.p13 * (1 + 1e-12) ? mine : greedy
  }

  let floor = o.floor == null ? FLOORS[system] : o.floor, got: USystem | null = null
  if (o.floor == null && asked) {
    const target = floor
    for (;;) {
      got = attempt(floor, asked)
      if (got && good(got)) return { ...got, min_guarantee: asked, floor_target: floor !== target ? target : null }
      if (!floor) break
      floor = Math.round((floor * FLOOR_STEP) / 100) * 100
      if (floor < FLOOR_MIN) floor = 0
    }
  } else {
    got = attempt(floor, asked)
    if (got && good(got)) return got
  }
  if (got?.stats.kept) return got
  if (must.size) throw new SystemError(`Inget ${system}-system går att bygga med U på ${mustNames}. Ta bort U på någon match eller ändra gränserna.`)
  if (floor) throw new SystemError(`Ingen rad som reglerna tillåter beräknas ge ${Math.round(floorCut(floor)).toLocaleString('sv-SE')} kr. Sänk lägsta utdelningen.`)
  throw new SystemError(`Inget ${system}-system ryms på ${cap} rader: omgångens tecken och gränserna för spikar ger för många rader.`)
}
