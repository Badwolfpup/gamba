// From a stored round to the engine's input and back, and what a system's rows rely on.
import { evaluateCustom, grid, guaranteeOf, spread, MAX_FRAME, type Frame, type GroupInput } from '../engine/frame'
import type { Built } from '../engine/jobs'
import { best, OUTCOMES, poolFrom, rowDividend, share, SystemError, type MatchInput, type Sign } from '../engine/payout'
import { evaluatePayout } from '../engine/psystem'
import { scoreFrame, scoreRows, winnings, type Hits } from '../engine/score'
import { newId, nowIso, Refusal, type Coupon, type Reduction, type Round, type StoredPick } from './types'

export const GENERATED = ['m7h', 'u200', 'u500', 'u1000', 'p200', 'p500', 'p1000']
export const LABELS: Record<string, string> = {
  m7h: 'M07-128', m3f3h: 'M33-216', m10h: 'M10-1024', u200: 'U-system (max 200 kr)', u500: 'U-system (max 500 kr)', u1000: 'U-system (max 1000 kr)',
  p200: 'P utdelning (max 200 kr)', p500: 'P utdelning (max 500 kr)', p1000: 'P utdelning (max 1000 kr)',
}

/** `picks`: with the round's own base signs, as the generated systems have them. */
export const inputs = (r: Round, picks = false): MatchInput[] => r.matches.map((m) => ({ match_idx: m.match_idx, folket: m.folket, model: m.model, unpriced: m.unpriced,
  ...(picks && r.pick_signs[m.match_idx] ? { pick: r.pick_signs[m.match_idx] } : {}) }))
export const poolOf = (r: Round) => poolFrom(r.pool, r.game)
export const fixedOf = (r: Round): Frame => Object.fromEntries(Object.entries(r.fixed_signs).map(([i, s]) => [Number(i), s]))
export const frameOf = (c: { picks: { match_idx: number; outcomes: string }[] }): Frame => Object.fromEntries(c.picks.map((p) => [p.match_idx, p.outcomes]))
export const frameRows = (f: Frame) => Object.values(f).reduce((n, s) => n * s.length, 1)

export function couponOf(b: Built, at = nowIso()): Coupon {
  return { id: newId(), system: b.system, is_custom: false, kind: null, locked: false, locked_at: null, created_at: at, changed_at: at,
    picks: b.picks.map((p) => ({ match_idx: p.match_idx, reason: p.tier, pick_type: p.pick_type, outcomes: p.outcomes, alt_value: p.alt_value ?? null })),
    rows: b.rows, cost: b.cost, reduction: b.reduction as Reduction | null, score: null }
}

/** Every row played; a mathematical system's are written out from its signs. */
export function rowsOfCoupon(c: Coupon): string[] {
  if (c.rows) return c.rows
  const f = frameOf(c)
  let rows = ['']
  for (let i = 1; i <= 13; i++) rows = rows.flatMap((r) => [...f[i]].map((o) => r + o))
  return rows
}
export const hitsOf = (c: Coupon, row: string): Hits => (c.rows ? scoreRows(c.rows, row) : scoreFrame(frameOf(c), row))

/** What the played rows rely on: the base row, the covered matches and a U-system's guarantee. */
export function conditions(r: Round, picks: StoredPick[], rows: string[] | null, reduction: Reduction | null) {
  if (!picks.length) return null
  const frame = frameOf({ picks }), model = Object.fromEntries(r.matches.map((m) => [m.match_idx, m.model])), idxs = Object.keys(frame).map(Number).sort((a, b) => a - b)
  const strength = reduction?.kind === 'reduced' ? guaranteeOf(frame, reduction.groups ?? [], rows, model) : null
  return { base_row: idxs.map((i) => best(frame[i], (o) => model[i][o])).join(''), covered: idxs.filter((i) => frame[i].length > 1),
    rows: rows ? rows.length : frameRows(frame), frame_rows: frameRows(frame), guarantee: strength?.guarantee ?? null }
}

/** What a mathematical system's rows are projected to pay; the others keep theirs in `reduction`. */
export function payoutEstimate(r: Round, c: Coupon) {
  const f = frameOf(c)
  if (c.reduction || c.rows || frameRows(f) > MAX_FRAME) return undefined
  const pool = poolOf(r), s = spread(Array.from(grid(inputs(r), f).q, (q) => rowDividend(pool, q)))
  return { min: Math.round(s.min_dividend), median: Math.round(s.median_dividend), max: Math.round(s.max_dividend) }
}

/** The row as it stands and what it is projected to pay; null until every match has a score. */
export function rowNow(r: Round): { row: string | null; projection: number | null } {
  let row = r.result?.row ?? null
  if (!row) {
    const signs = r.matches.map(({ live: l }) => (!l || l.state === 'pre' || l.home_score === null || l.away_score === null ? null : l.home_score > l.away_score ? '1' : l.home_score < l.away_score ? '2' : 'X'))
    if (signs.includes(null)) return { row: null, projection: null }
    row = signs.join('')
  }
  return { row, projection: rowDividend(poolOf(r), inputs(r).reduce((q, m, k) => q * share(m, row![k]), 1)) }
}

export function scoreCoupon(r: Round, c: Coupon): void {
  if (!r.result) return
  const h = hitsOf(c, r.result.row)
  c.score = { ...h, winnings: winnings(h, r.result.dividends) }
}

// --- The user's own systems ---------------------------------------------------------------------------------

type Key = { full: number; half: number; lines: number; key: string[] }
/** Published reduction keys: a digit per full guard (0/1/2 = 1/X/2) and per half guard (0/1 = its first or second sign). */
const bits = (n: number, len: number) => n.toString(2).padStart(len, '0')
export const R_SYSTEMS: Record<string, Key> = {
  // the [7,4] Hamming code: positions 1, 2, 3 and 5 count, 4, 6 and 7 are their parities
  'R0-7-16': { full: 0, half: 7, lines: 16, key: Array.from({ length: 16 }, (_, n) => { const [a, b, c, d] = [...bits(n, 4)].map(Number); return [a, b, c, a ^ b ^ c, d, a ^ b ^ d, b ^ c ^ d].join('') }) },
  // read from Svenska Spel's own row file for a played R3-3-24
  'R3-3-24': { full: 3, half: 3, lines: 24, key: ('001010 001101 010000 010011 010100 010111 022001 022110 100001 100110 112010 112101 121000 121011 121100 121111 ' +
    '202000 202011 202100 202111 211001 211110 220010 220101').split(' ') },
}
/** Every outcome inside the signs within one miss of a line played, or the key is wrong. */
export function checkKeys(): string[] {
  return Object.entries(R_SYSTEMS).flatMap(([name, { full, half, lines, key }]) => {
    let all = ['']
    for (let i = 0; i < full + half; i++) all = all.flatMap((r) => (i < full ? ['0', '1', '2'] : ['0', '1']).map((d) => r + d))
    const near = (a: string, b: string) => [...a].filter((d, i) => d !== b[i]).length <= 1
    return key.length === lines && new Set(key).size === lines && all.every((x) => key.some((k) => near(x, k))) ? [] : [name]
  })
}

function keyRows(kind: string, f: Frame, math: Set<number>): string[] | null {
  const spec = R_SYSTEMS[kind], idxs = Array.from({ length: 13 }, (_, k) => k + 1), of = (n: number) => idxs.filter((i) => f[i].length === n && !math.has(i))
  const full = of(3), half = of(2)
  if (full.length !== spec.full || half.length !== spec.half) return null
  return spec.key.flatMap((line) => {
    let rows = ['']
    for (const i of idxs) {
      const at = full.indexOf(i), b = half.indexOf(i), signs = math.has(i) || f[i].length === 1 ? f[i] : f[i][Number(at >= 0 ? line[at] : line[spec.full + b])]
      rows = rows.flatMap((r) => [...signs].map((o) => r + o))
    }
    return rows
  })
}

export type OwnSystem = {
  name: string; kind: string; picks: Record<string, string[]>; groups?: GroupInput[]; floor?: number | null; min_guarantee?: number | null
  min_spikes?: number | null; max_spikes?: number | null; ceiling?: number | null; margin?: number | null; cap?: number | null; skip_low?: number; math?: number[]
}

/** The user's signs, checked. `whole`: every match must have one. */
export function signsOf(picks: unknown, whole: boolean): Frame {
  const f: Frame = {}
  for (const [k, v] of Object.entries((picks ?? {}) as Record<string, unknown>)) {
    const i = Number(k), list = Array.isArray(v) ? (v as string[]) : [...String(v)]
    if (!Number.isInteger(i) || i < 1 || i > 13 || list.some((o) => !OUTCOMES.includes(o as Sign))) throw new Refusal(400, `Match ${k}: okända tecken`)
    if (list.length) f[i] = OUTCOMES.filter((o) => list.includes(o)).join('')
  }
  if (whole && Object.keys(f).length !== 13) throw new Refusal(400, 'Alla 13 matcher måste ha minst ett tecken.')
  return f
}
export function marginOf(m: number | null | undefined): number {
  const x = m ?? 1
  if (!(x >= 0.1 && x <= 1)) throw new Refusal(400, 'Gränsen måste vara 10–100 % av lägsta utdelningen.')
  return x
}
export const asRefusal = <T>(f: () => T): T => { try { return f() } catch (e) { if (e instanceof SystemError) throw new Refusal(400, e.message); throw e } }

export const previewOwn = (r: Round, b: OwnSystem) => asRefusal(() => {
  const f = signsOf(b.picks, true)
  return b.kind === 'payout'
    ? evaluatePayout(inputs(r), poolOf(r), f, Math.max(0, b.floor ?? 0), { margin: marginOf(b.margin), cap: b.cap && b.cap > 0 ? b.cap : null, skipLow: b.skip_low })
    : evaluateCustom(inputs(r), poolOf(r), f, b.groups ?? [], b.floor, b.ceiling)
})

const typeOf = (s: string) => ['spike', 'half', 'full'][s.length - 1]
/** An own system ready to store: its picks, rows, cost and settings. */
export function buildOwn(r: Round, b: OwnSystem): Pick<Coupon, 'system' | 'kind' | 'picks' | 'rows' | 'cost' | 'reduction'> {
  const f = signsOf(b.picks, true), name = b.name?.trim(), math = new Set(b.kind in R_SYSTEMS ? b.math ?? [] : [])
  if (!name) throw new Refusal(400, 'Systemet saknar namn.')
  for (const i of math) if ((f[i] ?? '').length < 2) throw new Refusal(400, `Match ${i}: en matematisk gardering behöver två eller tre tecken.`)
  const picks = Object.entries(f).map(([i, o]): StoredPick => ({ match_idx: Number(i), reason: math.has(Number(i)) ? 'math' : 'custom', pick_type: typeOf(o), outcomes: o, alt_value: null }))
  const done = (rows: string[] | null, cost: number, reduction: Reduction | null) => ({ system: name, kind: b.kind, picks, rows, cost, reduction })
  if (b.kind === 'mathematical') return done(null, frameRows(f), null)
  if (b.kind in R_SYSTEMS) {
    const rows = keyRows(b.kind, f, math), { full, half } = R_SYSTEMS[b.kind]
    if (!rows) throw new Refusal(400, `${b.kind} behöver exakt ${full} hel- och ${half} halvgarderingar i nyckeln; resten spikar eller matematiska garderingar.`)
    return done(rows, rows.length, null)
  }
  if (b.kind !== 'reduced' && b.kind !== 'payout') throw new Refusal(400, `Okänd sorts system: ${b.kind}`)
  const { rows: get, ...ev } = previewOwn(r, b), rows = get(), limits = { min_spikes: b.min_spikes ?? null, max_spikes: b.max_spikes ?? null }
  if (!rows.length) throw new Refusal(400, b.kind === 'payout' ? `Ingen rad inom tecknen beräknas ge ${Math.round(ev.cut ?? 0).toLocaleString('sv-SE')} kr.` : 'Villkoren lämnar inga rader att spela.')
  const reduction = b.kind === 'payout' ? { ...ev, cap: b.cap ?? null, dropped_tail: 0, floor_margin: marginOf(b.margin), ...limits }
    : { ...ev, kind: 'reduced', cap: null, dropped_tail: ev.dropped_group, min_guarantee: b.min_guarantee ?? null, ...limits }
  return done(rows, rows.length, reduction as unknown as Reduction)
}
