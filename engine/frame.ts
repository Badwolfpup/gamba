// Frames, conditions and the exact evaluation of a U-system (gamba: stryktipset_reduce.py).
import { best, combo, OUTCOMES, rowDividend, share, shareAtCut, SystemError, type MatchInput, type Pool, type Sign } from './payout'

export type Frame = Record<number, string>
export const COLOURS = ['green', 'orange', 'red'] as const
export type Colour = (typeof COLOURS)[number]
export type Group = {
  colour: Colour; matches: number[]; base: Record<string, string>
  n: number; min_correct: number; max_correct: number
  tier?: string; auto?: boolean; fixed_range?: boolean; removes?: number
}
/** A group as the user has it: a missing range is open. */
export type GroupInput = {
  colour: string; matches: number[]; base?: Record<string, string> | null
  min_correct?: number | null; max_correct?: number | null; auto?: boolean; fixed_range?: boolean
}

export const FLOOR_MARGIN = 0.6
export const MAX_FRAME = 3 ** 10
export const MAX_FRAME_X_CAP = 5, MIN_SPIKES = 3, MAX_GROUP = 5
export const MAX_SPIKES: Record<number, number> = { 200: 6, 500: 5, 1000: 4 }
export const floorCut = (floor: number) => floor * FLOOR_MARGIN
export const ceilingCut = (ceiling: number) => ceiling / FLOOR_MARGIN

export const baseSign = (m: MatchInput): Sign => m.pick || best(OUTCOMES, (o) => m.model[o])
export const uSign = (m: MatchInput, signs: string): Sign => (m.pick && signs.includes(m.pick) ? m.pick : best(signs, (o) => m.model[o]))
export function halfGuard(m: MatchInput): string {
  if (m.half) return m.half
  const b = baseSign(m)
  return b !== 'X' ? combo(b, 'X') : combo('X', best(['1', '2'], (o) => m.model[o]))
}

export const frameSize = (f: Frame) => Object.values(f).reduce((n, s) => n * s.length, 1)
export const spikes = (f: Frame) => Object.values(f).filter((s) => s.length === 1).length
const KINDS = { 1: ['spike', 'spike'], 2: ['cover', 'half'], 3: ['three_way', 'full'] } as const
export const framePicks = (f: Frame) => Object.keys(f).map(Number).sort((a, b) => a - b).map((i) => {
  const [tier, pick_type] = KINDS[f[i].length as 1 | 2 | 3]
  return { match_idx: i, tier, pick_type, outcomes: f[i] }
})

export type Rules = { max_frame: number; max_group: number; min_spikes: number; max_spikes: number | null }
export function spikeLimits(min: number | null | undefined, max: number | null | undefined): [number, number | null] {
  const hi = max == null ? null : Math.max(0, Math.min(13, Math.trunc(max)))
  const lo = min == null ? MIN_SPIKES : Math.max(0, Math.min(12, Math.trunc(min)))
  return [hi == null ? lo : Math.min(lo, hi), hi]
}
export function structureRules(cap: number, min?: number | null, max?: number | null): Rules {
  const [min_spikes, max_spikes] = spikeLimits(min, max)
  return { max_frame: MAX_FRAME_X_CAP * cap, max_group: MAX_GROUP, min_spikes, max_spikes }
}

/** The crowd shares whose rows lie between the floor's cut and the ceiling's: [over, at most]. */
export function band(pool: Pool, floor?: number | null, ceiling?: number | null): (q: number) => boolean {
  const most = floor ? shareAtCut(pool, floorCut(floor)) : Infinity
  if (!ceiling) return (q) => q <= most
  const top = ceilingCut(ceiling)
  return (q) => q <= most && rowDividend(pool, q) <= top
}

export type Grid = { idxs: number[]; sets: string[]; size: number; p: Float64Array; q: Float64Array }
/** Every row of the frame, the last match changing fastest, with its probability and crowd share. */
export function grid(matches: MatchInput[], frame: Frame): Grid {
  const by = new Map(matches.map((m) => [m.match_idx, m])), idxs = Object.keys(frame).map(Number).sort((a, b) => a - b)
  if (idxs.length !== by.size || idxs.some((i) => !by.has(i))) throw new SystemError('Alla matcher måste ha minst ett tecken')
  const sets = idxs.map((i) => frame[i]), size = frameSize(frame)
  if (size > MAX_FRAME) throw new SystemError(`Tecknen ger ${size.toLocaleString('sv-SE')} rader, högst ${MAX_FRAME.toLocaleString('sv-SE')} går att räkna på`)
  const p = new Float64Array(size), q = new Float64Array(size)
  p[0] = q[0] = 1
  let n = 1
  idxs.forEach((i, c) => {
    const m = by.get(i)!, k = sets[c].length, P = [...sets[c]].map((o) => m.model[o as Sign]), Q = [...sets[c]].map((o) => share(m, o))
    for (let r = n - 1; r >= 0; r--) { const pr = p[r], qr = q[r]; for (let j = k - 1; j >= 0; j--) { p[r * k + j] = pr * P[j]; q[r * k + j] = qr * Q[j] } }
    n *= k
  })
  return { idxs, sets, size, p, q }
}

/** The rows `keep` marks, as text, sorted. */
export function rowsOf(g: Grid, keep: Uint8Array): string[] {
  const out: string[] = []
  for (let r = 0; r < g.size; r++) {
    if (!keep[r]) continue
    let x = r, s = ''
    for (let c = g.sets.length - 1; c >= 0; c--) { const k = g.sets[c].length; s = g.sets[c][x % k] + s; x = Math.floor(x / k) }
    out.push(s)
  }
  return out.sort()
}

/** How many of the group's U-signs each row has. */
function correct(g: Grid, group: { matches: number[]; base: Record<string, string> }): Uint8Array {
  const n = new Uint8Array(g.size)
  for (const i of group.matches) {
    const c = g.idxs.indexOf(i), at = g.sets[c].indexOf(group.base[i]), k = g.sets[c].length
    let after = 1
    for (let d = c + 1; d < g.sets.length; d++) after *= g.sets[d].length
    if (at >= 0) for (let r = 0; r < g.size; r++) if (Math.floor(r / after) % k === at) n[r]++
  }
  return n
}

export function checkGroups(frame: Frame, groups: GroupInput[]): Group[] {
  const seen = new Set<number>(), out: Group[] = []
  for (const g of groups) {
    if (!COLOURS.includes(g.colour as Colour)) throw new SystemError(`Okänd grupp: ${g.colour}`)
    const matches = g.matches.map(Number).sort((a, b) => a - b), n = matches.length
    if (!n) continue
    const base: Record<string, string> = {}
    for (const i of matches) {
      if (seen.has(i)) throw new SystemError(`Match ${i} ligger i flera grupper`)
      seen.add(i)
      if ((frame[i] ?? '').length < 2) throw new SystemError(`Match ${i} är en spik och kan inte ligga i en grupp`)
      const u = g.base?.[i]
      if (!u || !frame[i].includes(u)) throw new SystemError(`Match ${i}: U-tecknet måste vara ett av tecknen ${frame[i]}`)
      base[i] = u
    }
    const min_correct = g.min_correct ?? 0, max_correct = g.max_correct ?? n
    if (!(min_correct >= 0 && min_correct <= max_correct && max_correct <= n)) throw new SystemError(`Villkoret ${min_correct}–${max_correct} går inte med ${n} matcher`)
    out.push({ colour: g.colour as Colour, tier: 'custom', matches, base, n, min_correct, max_correct,
      ...(g.auto ? { auto: true } : {}), ...(g.fixed_range ? { fixed_range: true } : {}) })
  }
  return out
}

export function spread(values: number[]) {
  if (!values.length) return { min_dividend: 0, median_dividend: 0, max_dividend: 0 }
  const s = values.sort((a, b) => a - b), n = s.length
  return { min_dividend: s[0], median_dividend: n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2, max_dividend: s[n - 1] }
}

/** Every frame row that meets every condition and pays within the band is played. */
export function evaluateCustom(matches: MatchInput[], pool: Pool, frame: Frame, groupsIn: GroupInput[], floor?: number | null, ceiling?: number | null) {
  const groups = checkGroups(frame, groupsIn), g = grid(matches, frame), inBand = band(pool, floor, ceiling)
  const counts = groups.map((x) => correct(g, x)), keep = new Uint8Array(g.size), div: number[] = []
  let dropped_floor = 0, p13 = 0, p13_frame = 0, p13_conditions = 0, ev = 0
  for (const x of groups) x.removes = 0
  for (let r = 0; r < g.size; r++) {
    const paid = inBand(g.q[r])
    let cond = true
    groups.forEach((x, k) => { if (counts[k][r] < x.min_correct || counts[k][r] > x.max_correct) { x.removes!++; cond = false } })
    p13_frame += g.p[r]
    if (!paid) dropped_floor++
    if (cond) p13_conditions += g.p[r]
    if (cond && paid) { const d = rowDividend(pool, g.q[r]); keep[r] = 1; p13 += g.p[r]; ev += g.p[r] * d; div.push(d) }
  }
  const kept = div.length
  return {
    frame_rows: g.size, kept, dropped_floor, dropped_group: g.size - kept - dropped_floor,
    floor: floor || null, cut: floor ? floorCut(floor) : null, ceiling: ceiling || null, ceiling_cut: ceiling ? ceilingCut(ceiling) : null,
    p13, p13_frame, p13_conditions, guarantee: p13_conditions > 0 ? p13 / p13_conditions : null,
    ...spread(div), ev13_per_kr: kept ? ev / kept : 0,
    groups, yellow: g.idxs.filter((i) => !groups.some((x) => x.matches.includes(i))),
    rows: () => rowsOf(g, keep),
  }
}
export type CustomStats = ReturnType<typeof evaluateCustom>

/** The guarantee of a stored system; `rows` null: every row meeting the conditions is played. */
export function guaranteeOf(frame: Frame, groups: GroupInput[], rows: string[] | null, model: Record<number, Probs | null | undefined>) {
  const idxs = Object.keys(frame).map(Number).sort((a, b) => a - b)
  if (frameSize(frame) > MAX_FRAME || idxs.some((i) => !model[i] || [...frame[i]].some((o) => model[i]![o as Sign] == null))) return null
  const one = { 1: 1, X: 1, 2: 1 }
  const g = grid(idxs.map((i) => ({ match_idx: i, folket: one, model: model[i]! })), frame), counts = groups.map((x) => correct(g, { matches: x.matches, base: x.base ?? {} }))
  let cond = 0, kept = 0
  for (let r = 0; r < g.size; r++) if (groups.every((x, k) => counts[k][r] >= x.min_correct! && counts[k][r] <= x.max_correct!)) cond += g.p[r]
  if (rows === null) kept = cond
  else for (const row of rows) {
    let r = 0
    for (let c = 0; c < g.sets.length; c++) { const at = g.sets[c].indexOf(row[c]); if (at < 0) return null; r = r * g.sets[c].length + at }
    kept += g.p[r]
  }
  return { p13: kept, p13_conditions: cond, guarantee: cond > 0 ? kept / cond : null }
}
type Probs = MatchInput['model']
