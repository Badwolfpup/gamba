// The P-systems: every row inside the signs that pays at least the cut (gamba: optimise_payout, generate_payout).
import { baseSign, framePicks, frameSize, grid, halfGuard, MAX_FRAME, MAX_SPIKES, rowsOf, spikeLimits, spikes, spread, type Frame } from './frame'
import { rowDividend, share, shareAtCut, SystemError, type MatchInput, type Pool, type Sign } from './payout'
import { random, type Random } from './random'
import { certainty, FLOORS, roundHalves, SEARCH, type RoundSigns } from './usystem'

export const PCAPS: Record<string, number> = { p200: 200, p500: 500, p1000: 1000 }
export const P_FLOORS: Record<string, number> = { p200: FLOORS.u200, p500: FLOORS.u500, p1000: FLOORS.u1000 }
export const P_MARGIN = 0.95, P_OVER = 1.25, P_UNDER = 0.75
const PASSES = 60, HOT = 0.3, COLD = 0.003
const over = (cap: number) => Math.trunc(P_OVER * cap)

export type PayoutOptions = { margin?: number; cap?: number | null; skipLow?: number }
/** `cap`: over 125% of it the highest-paying rows go; `skipLow` moves the kept window up, past the lowest-paying. */
export function evaluatePayout(matches: MatchInput[], pool: Pool, frame: Frame, floor: number, { margin = 1, cap = null, skipLow = 0 }: PayoutOptions = {}) {
  const g = grid(matches, frame), asked = floor * margin, most = shareAtCut(pool, asked), keep = new Uint8Array(g.size), div = new Float64Array(g.size)
  let cut = asked, above = 0, p13_untrimmed = 0, p13_frame = 0, frame_max = 0, top = 0, ceiling: number | null = null, skip_max = 0, skip_low = 0
  for (let r = 0; r < g.size; r++) {
    div[r] = rowDividend(pool, g.q[r]); p13_frame += g.p[r]; frame_max = Math.max(frame_max, div[r])
    if (g.q[r] <= most) { keep[r] = 1; above++; p13_untrimmed += g.p[r]; top = Math.max(top, div[r]) }
  }
  if (cap && above > over(cap)) {
    skip_max = above - cap; skip_low = Math.max(0, Math.min(Math.trunc(skipLow || 0), skip_max))
    const order = div.filter((_, r) => keep[r]).sort()
    if (skip_low) cut = order[skip_low]
    if (skip_low < skip_max) ceiling = order[skip_low + cap - 1]
    for (let r = 0; r < g.size; r++) if (keep[r] && (div[r] < cut || (ceiling !== null && div[r] > ceiling))) keep[r] = 0
  }
  let p13 = 0, ev = 0
  const paid: number[] = []
  for (let r = 0; r < g.size; r++) if (keep[r]) { p13 += g.p[r]; ev += g.p[r] * div[r]; paid.push(div[r]) }
  const kept = paid.length
  return {
    kind: 'payout' as const, frame_rows: g.size, kept, dropped_floor: g.size - above, dropped_group: 0, floor, cut, margin,
    above_cut: above, trimmed: above - kept, ceiling_cut: ceiling, skip_low, skip_max, asked_cut: asked, p13_untrimmed, above_cut_max_dividend: top,
    p13, p13_frame, ...spread(paid), frame_max_dividend: frame_max, ev13_per_kr: kept ? ev / kept : 0, groups: [] as never[], yellow: g.idxs,
    rows: () => rowsOf(g, keep),
  }
}
export type PayoutStats = ReturnType<typeof evaluatePayout>

type Stat = { rows: number; p: number; best: number }
type Half = { q: Float64Array; p: Float64Array }
/** Rows above the cut and their probability, for many frames: the 13 matches are split in two, each part's rows
 *  sorted by crowd share with running sums, and the two walked against each other. */
class Frames {
  readonly by: Map<number, MatchInput>; private readonly most: number; private halves = new Map<string, Half>(); private known = new Map<string, Stat | null>()
  private readonly parts: number[][]
  constructor(matches: MatchInput[], readonly pool: Pool, cut: number, readonly fixed: Frame, readonly need: number, readonly max: number | null, readonly free: number[]) {
    this.by = new Map(matches.map((m) => [m.match_idx, m])); this.most = shareAtCut(pool, cut)
    const idxs = matches.map((m) => m.match_idx)
    this.parts = [idxs.slice(0, 7), idxs.slice(7)]
  }
  private half(part: number[], f: Frame): Half {
    const key = part[0] + part.map((i) => f[i]).join()
    let h = this.halves.get(key)
    if (!h) {
      let rows: [number, number][] = [[1, 1]]
      for (const i of part) { const m = this.by.get(i)!; rows = rows.flatMap(([q, p]) => [...f[i]].map((o): [number, number] => [q * share(m, o), p * m.model[o as Sign]])) }
      rows.sort((a, b) => a[0] - b[0])
      h = { q: Float64Array.from(rows, (x) => x[0]), p: new Float64Array(rows.length + 1) }
      rows.forEach((x, k) => { h!.p[k + 1] = h!.p[k] + x[1] })
      if (this.halves.size > 6000) this.halves.clear()
      this.halves.set(key, h)
    }
    return h
  }
  stat(lv: Frame): Stat | null {
    const key = this.free.map((i) => lv[i]).join()
    let st = this.known.get(key)
    if (st === undefined) {
      const f = { ...this.fixed, ...lv }, sp = spikes(f)
      if (frameSize(f) > MAX_FRAME || sp < this.need || (this.max != null && sp > this.max)) st = null
      else {
        const A = this.half(this.parts[0], f), B = this.half(this.parts[1], f)
        let rows = 0, p = 0, j = B.q.length
        for (let i = 0; i < A.q.length; i++) {
          while (j > 0 && A.q[i] * B.q[j - 1] > this.most) j--
          if (!j) break
          rows += j; p += (A.p[i + 1] - A.p[i]) * B.p[j]
        }
        st = { rows, p, best: rowDividend(this.pool, A.q[0] * B.q[0]) }
      }
      if (this.known.size > 200_000) this.known.clear()
      this.known.set(key, st)
    }
    return st
  }
}

export type OptimisePayoutOptions = { margin?: number; minSpikes?: number | null; maxSpikes?: number | null; noSpike?: number[] }
export function optimisePayout(matches: MatchInput[], pool: Pool, fixed: Frame, cap: number, floorIn: number, o: OptimisePayoutOptions = {}) {
  if (!(cap >= 1 && cap <= MAX_FRAME)) throw new SystemError(`Max rader måste vara 1–${MAX_FRAME.toLocaleString('sv-SE')}`)
  const margin = o.margin ?? 1, floor = floorIn > 0 ? floorIn : 0, by = new Map(matches.map((m) => [m.match_idx, m]))
  const free = matches.map((m) => m.match_idx).filter((i) => !(i in fixed)), noSpike = new Set(o.noSpike ?? [])
  const options: Record<number, string[]> = Object.fromEntries(free.map((i) => { const m = by.get(i)!; return [i, [...(noSpike.has(i) ? [] : [baseSign(m)]), halfGuard(m), '1X2']] }))
  const [least, most] = spikeLimits(o.minSpikes, o.maxSpikes), own = spikes(fixed)
  if (most != null && own > most) throw new SystemError(`Dina tecken har ${own} spikar, fler än max ${most}. Höj max spikar eller gardera någon av dem.`)
  const need = Math.min(least, own + free.filter((i) => !noSpike.has(i)).length), frames = new Frames(matches, pool, floor * margin, fixed, need, most, free)
  const above = (a: Stat, b: Stat) => a.p !== b.p ? a.p > b.p : (a.rows ? 0 : a.best) !== (b.rows ? 0 : b.best) ? (a.rows ? 0 : a.best) > (b.rows ? 0 : b.best) : a.rows < b.rows

  const climb = (limit: number, lv: Frame): Frame => {
    let cur = frames.stat(lv)
    for (let pass = 0; pass < PASSES; pass++) {
      let bestSt: Stat | null = null, bestLv: Frame | null = null
      const look = (next: Frame) => { const st = frames.stat(next); if (st && st.rows <= limit && (!bestSt || above(st, bestSt))) { bestSt = st; bestLv = next } }
      const better = () => bestSt && (!cur || cur.rows > limit || above(bestSt, cur))
      for (const i of free) for (const a of options[i]) if (a !== lv[i]) look({ ...lv, [i]: a })
      if (!better()) {
        bestSt = bestLv = null
        for (let x = 0; x < free.length; x++) for (let y = x + 1; y < free.length; y++) for (const a of options[free[x]]) if (a !== lv[free[x]]) for (const b of options[free[y]]) if (b !== lv[free[y]]) look({ ...lv, [free[x]]: a, [free[y]]: b })
        if (!better()) return lv
      }
      cur = bestSt; lv = bestLv!
    }
    return lv
  }

  const start: Frame = Object.fromEntries(free.map((i) => [i, options[i][0]])), own_rows = frames.stat(start)?.rows ?? null
  let lv = start
  if (most == null) lv = climb(cap, start)
  else {
    const sp = free.filter((i) => start[i].length === 1), excess = Math.max(0, own + sp.length - most), fav = (i: number) => Math.max(...Object.values(by.get(i)!.folket))
    let bestSt: Stat | null = null
    for (const key of [(i: number) => certainty(by.get(i)!), (i: number) => -fav(i), fav]) {
      const from = { ...start }
      for (const i of [...sp].sort((a, b) => key(a) - key(b)).slice(0, excess)) from[i] = halfGuard(by.get(i)!)
      const got = climb(cap, from), st = frames.stat(got)
      if (st && (!bestSt || above(st, bestSt))) { bestSt = st; lv = got }
    }
  }
  const st = frames.stat(lv)
  if (st && st.rows < P_UNDER * cap) {
    const wide = climb(over(cap), lv), s2 = frames.stat(wide)
    if (s2 && s2.rows <= over(cap) && s2.p > st.p) lv = wide
  }
  const frame: Frame = { ...fixed, ...lv }, stats = evaluatePayout(matches, pool, frame, floor, { margin, cap })
  return { fits: stats.kept > 0, frame, stats, cap, floor, cut: floor * margin, margin, over: stats.kept > cap, short: stats.kept < P_UNDER * cap,
    min_spikes: need, max_spikes: most, free: free.length, own_rows, frames, options }
}

export type POptions = RoundSigns & { floor?: number | null; minSpikes?: number | null; maxSpikes?: number | null; search?: boolean }
export type PSystem = { kind: 'payout'; system: string; cap: number; frame: Frame; picks: ReturnType<typeof framePicks>; stats: PayoutStats; floor: number; margin: number; min_spikes: number; max_spikes: number | null }

function anneal(frames: Frames, options: Record<number, string[]>, start: Frame, limit: number, r: Random): Frame {
  const free = frames.free, score = (st: Stat | null) => (!st ? -1e9 : st.rows > limit ? -60 - 0.01 * (st.rows - limit) : st.rows ? Math.log(st.p) : -50)
  let lv = start, s = score(frames.stat(lv)), best = lv, bestS = s
  for (let it = 0; it < SEARCH.pMoves; it++) {
    const next = { ...lv }
    for (const i of r.next() < 0.6 || free.length < 2 ? [r.choice(free)] : r.two(free)) { const others = options[i].filter((x) => x !== next[i]); if (others.length) next[i] = r.choice(others) }
    const s2 = score(frames.stat(next))
    if (s2 >= s || r.next() < Math.exp((s2 - s) / (HOT * (COLD / HOT) ** (it / SEARCH.pMoves)))) { lv = next; s = s2; if (s > bestS) { best = lv; bestS = s } }
  }
  return best
}

export function generateP(matchesIn: MatchInput[], system: string, pool: Pool, o: POptions = {}): PSystem {
  const cap = PCAPS[system], floor = o.floor || P_FLOORS[system], [need, most] = spikeLimits(o.minSpikes, o.maxSpikes ?? MAX_SPIKES[cap])
  const { matches, fixed, halves } = roundHalves(matchesIn, o.fixed), rows = frameSize(fixed) * 2 ** halves.length
  const guards = Object.values(fixed).filter((v) => v.length > 1).length + halves.length
  const guarded = matches.filter((m) => m.unpriced && !(m.match_idx in fixed) && !halves.includes(m.match_idx)).sort((a, b) => certainty(a) - certainty(b)).map((m) => m.match_idx)
  while (guarded.length && (rows * 2 ** guarded.length > MAX_FRAME || matches.length - guards - guarded.length < need)) guarded.pop()
  let out: ReturnType<typeof optimisePayout>
  for (;;) {
    out = optimisePayout(matches, pool, fixed, cap, floor, { margin: P_MARGIN, minSpikes: need, maxSpikes: most, noSpike: [...guarded, ...halves] })
    if (out.stats.above_cut <= over(cap) || !guarded.length) break
    guarded.pop()
  }
  let frame = out.frame
  if (o.search !== false && out.free) {
    const { frames, options } = out, free = frames.free, r = random(SEARCH.seed + cap + Math.trunc(floor)), found: Frame[] = [frame]
    for (const limit of [cap, over(cap)]) for (let run = 0; run < SEARCH.pRuns; run++) {
      const start: Frame = Object.fromEntries(free.map((i) => [i, run === 0 ? frame[i] : r.choice(options[i])]))
      found.push({ ...fixed, ...anneal(frames, options, start, limit, r) })
    }
    const scored = found.flatMap((f) => { const st = frames.stat(Object.fromEntries(free.map((i) => [i, f[i]]))); return st && st.rows ? [{ st, f }] : [] })
    const best = (limit: number) => scored.filter((x) => x.st.rows <= limit).reduce<(typeof scored)[number] | null>((a, b) => (!a || b.st.p > a.st.p || (b.st.p === a.st.p && b.st.rows < a.st.rows) ? b : a), null)
    const wide = best(over(cap)), within = best(cap)
    if (wide) frame = within && (within.st.rows >= P_UNDER * cap || wide.st.p <= within.st.p) ? within.f : wide.f
  }
  return { kind: 'payout', system, cap, frame, picks: framePicks(frame), stats: evaluatePayout(matches, pool, frame, floor, { margin: P_MARGIN, cap }), floor, margin: P_MARGIN, min_spikes: need, max_spikes: most }
}
