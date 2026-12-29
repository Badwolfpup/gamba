// The heart of the U-system builder: the best conditions for a frame and a placement of its guards.
//
// A condition only counts how many U-signs a row has right, so rows with the same U-signs right are the same
// to it. Each frame is therefore folded once into 2^guards buckets (rows, played probability, all probability),
// and every placement is judged from the buckets instead of from every row.
import type { Frame } from './frame'
import { share, type MatchInput, type Sign } from './payout'

export type Fold = { guards: number[]; rows: Float64Array; p: Float64Array; all: Float64Array; soft: number }

/** `signs`: the U-sign of every guarded match. `soft` (optional) weighs how near the cut a row is. */
export function fold(matches: MatchInput[], frame: Frame, signs: Record<number, string>, inBand: (q: number) => boolean, soft?: (q: number) => number): Fold {
  let P = [1], Q = [1], B = [0]
  const guards: number[] = []
  for (const m of matches) {
    const s = frame[m.match_idx], bit = s.length > 1 ? 1 << guards.length : 0
    if (bit) guards.push(m.match_idx)
    const n = P.length, k = s.length, p = new Array<number>(n * k), q = new Array<number>(n * k), b = new Array<number>(n * k)
    for (let j = 0; j < k; j++) {
      const o = s[j] as Sign, mp = m.model[o], mq = share(m, o), add = bit && o === signs[m.match_idx] ? bit : 0
      for (let r = 0, t = j; r < n; r++, t += k) { p[t] = P[r] * mp; q[t] = Q[r] * mq; b[t] = B[r] | add }
    }
    P = p; Q = q; B = b
  }
  const size = 1 << guards.length, f: Fold = { guards, rows: new Float64Array(size), p: new Float64Array(size), all: new Float64Array(size), soft: 0 }
  for (let r = 0; r < P.length; r++) {
    f.all[B[r]] += P[r]
    if (inBand(Q[r])) { f.rows[B[r]]++; f.p[B[r]] += P[r] }
    if (soft) f.soft += P[r] * soft(Q[r])
  }
  return f
}

export type Range = readonly [number, number]
const allowedCache = new Map<number, Range[]>()
/** The ranges the program may choose for a group of n. `minWidth`: at least half the group, never a single count,
 *  never from 0. `keepSigns`: none that makes a sign unplayable. */
export function allowedRanges(n: number, minWidth: boolean, keepSigns: boolean): Range[] {
  const key = n * 4 + (minWidth ? 2 : 0) + (keepSigns ? 1 : 0)
  let out = allowedCache.get(key)
  if (!out) {
    const need = minWidth ? Math.max(2, Math.ceil(n / 2)) : 1
    out = []
    for (let lo = minWidth ? 1 : 0; lo <= n; lo++) for (let hi = lo; hi <= n; hi++) {
      if (hi - lo + 1 >= need && !(keepSigns && lo === hi && (lo === 0 || lo === n))) out.push([lo, hi])
    }
    if (!out.length) out = [[0, n]]
    allowedCache.set(key, out)
  }
  return out
}

export type Choice = {
  /** Within the max rows, and the guarantee when one is asked for. */
  fits: boolean
  p13: number; rows: number; box: number; ranges: Range[]
  /** The fewest rows any choice leaves. */
  minRows: number
  /** Within the max rows and with a row played: the highest guarantee, the highest P(13), and the ranges of the former. */
  reach: number; reachP: number; reachRanges: Range[]; free: number
  /** Some choice is within the max rows, though perhaps empty. */
  capOk: boolean
}

const cellOf = new Uint16Array(1 << 13), rowsC = new Float64Array(15 ** 3), pC = new Float64Array(15 ** 3), allC = new Float64Array(15 ** 3)
const ONE: Range[] = [[0, 0]], round14 = (x: number) => Math.round(x * 1e14), round9 = (x: number) => Math.round(x * 1e9)

/** The best ranges for up to three groups. `slot[k]`: the group (0–2) guard k lies in, or -1. */
export function chooseRanges(f: Fold, slot: ArrayLike<number>, sizes: number[], options: Range[][], cap: number, ratio: number | null): Choice {
  const G = sizes.length
  const d2 = G > 2 ? sizes[2] + 2 : 2, d1 = G > 1 ? sizes[1] + 2 : 2, d0 = G > 0 ? sizes[0] + 2 : 2, s1 = d2, s0 = d1 * d2, cells = d0 * s0
  rowsC.fill(0, 0, cells); pC.fill(0, 0, cells); allC.fill(0, 0, cells)
  // cell (c0+1, c1+1, c2+1), so index 0 is the empty edge of the prefix sums
  const n = f.guards.length, size = 1 << n
  cellOf[0] = s0 + s1 + 1
  for (let k = 0; k < n; k++) {
    const add = slot[k] === 0 ? s0 : slot[k] === 1 ? s1 : slot[k] === 2 ? 1 : 0, half = 1 << k
    for (let b = 0; b < half; b++) cellOf[half + b] = cellOf[b] + add
  }
  for (let b = 0; b < size; b++) { const c = cellOf[b]; rowsC[c] += f.rows[b]; pC[c] += f.p[b]; allC[c] += f.all[b] }
  for (const A of [rowsC, pC, allC]) {
    for (let c = s0; c < cells; c++) A[c] += A[c - s0]
    if (G > 1) for (let a = 1; a < d0; a++) for (let c = a * s0 + s1; c < (a + 1) * s0; c++) A[c] += A[c - s1]
    if (G > 2) for (let a = 1; a < d0; a++) for (let b = 1; b < d1; b++) { const o = a * s0 + b * s1; for (let c = 1; c < d2; c++) A[o + c] += A[o + c - 1] }
  }
  const O0 = G > 0 ? options[0] : ONE, O1 = G > 1 ? options[1] : ONE, O2 = G > 2 ? options[2] : ONE
  let bi = -1, bj = 0, bk = 0, bp = 0, bn = 0, bb = 0, br = 0, ri = -1, rj = 0, rk = 0, reach = 0, reachP = 0, free = 0, minRows = Infinity, capOk = false
  const line = (A: Float64Array, a: number, b: number, lo: number, hi: number) => (G > 2 ? A[a + b + hi + 1] - A[a + b + lo] : A[a + b + 1])
  const plane = (A: Float64Array, a: number, lo1: number, hi1: number, lo2: number, hi2: number) =>
    G > 1 ? line(A, a, (hi1 + 1) * s1, lo2, hi2) - line(A, a, lo1 * s1, lo2, hi2) : line(A, a, s1, lo2, hi2)
  const box = (A: Float64Array, r0: Range, r1: Range, r2: Range) =>
    plane(A, (r0[1] + 1) * s0, r1[0], r1[1], r2[0], r2[1]) - (r0[0] ? plane(A, r0[0] * s0, r1[0], r1[1], r2[0], r2[1]) : 0)
  for (let i = 0; i < O0.length; i++) for (let j = 0; j < O1.length; j++) for (let k = 0; k < O2.length; k++) {
    const rows = box(rowsC, O0[i], O1[j], O2[k])
    if (rows < minRows) minRows = rows
    if (rows > cap + 0.5) continue
    capOk = true
    const p = box(pC, O0[i], O1[j], O2[k]), all = box(allC, O0[i], O1[j], O2[k]), some = rows > 0.5
    if (some) {
      const g = p / Math.max(all, 1e-300)
      if (p > free) free = p
      if (ri < 0 || round9(g) > round9(reach) || (round9(g) === round9(reach) && p > reachP)) { ri = i; rj = j; rk = k; reach = g; reachP = p }
    }
    if (ratio ? !some || p < ratio * all - 1e-15 : false) continue
    const rp = round14(p)
    if (bi < 0 || rp > br || (rp === br && (rows < bn || (rows === bn && all < bb)))) { bi = i; bj = j; bk = k; bp = p; bn = rows; bb = all; br = rp }
  }
  const at = (i: number, j: number, k: number) => [O0[i], O1[j], O2[k]].slice(0, G)
  return { fits: bi >= 0, p13: bp, rows: Math.round(bn), box: bb, ranges: bi >= 0 ? at(bi, bj, bk) : [], minRows: Math.round(minRows),
    reach: Math.min(reach, 1), reachP, reachRanges: ri >= 0 ? at(ri, rj, rk) : [], free, capOk }
}
