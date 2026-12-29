// The pool and the projected 13-payout (gamba: stryktipset_generator.py).
export type Sign = '1' | 'X' | '2'
export type Probs = Record<Sign, number>
export type Game = 'stryktipset' | 'europatipset'
export const OUTCOMES: readonly Sign[] = ['1', 'X', '2']

export type MatchInput = {
  match_idx: number
  folket: Probs
  model: Probs
  /** Priced from the odds, since the model does not know a team: guarded as far as the rules allow. */
  unpriced?: boolean
  /** The round's own base sign for the generated U- and P-systems. */
  pick?: Sign | null
  /** A half guard the round asks for: may be widened, never narrowed. */
  half?: string | null
}

/** A setting no system can meet, or a system that cannot be read: the message is shown to the user. */
export class SystemError extends Error {}

const PAYOUT_SHARE = 0.65
export const TIER_SHARE: Record<Game, Record<number, number>> = {
  stryktipset: { 13: 0.4, 12: 0.15, 11: 0.12, 10: 0.25 },
  europatipset: { 13: 0.39, 12: 0.22, 11: 0.12, 10: 0.25 },
}
const GUARANTEED_SINGLE_13 = 10_000_000, DEFAULT_TURNOVER = 30_000_000

export type PoolJson = {
  turnover_est?: number | null; pool_13?: number | null; guaranteed_single?: number | null
  jackpot?: number | null; pool_source?: string | null; jackpot_is_guaranteed?: boolean
}
export type Pool = { game: Game; turnover: number; pool13: number; guaranteed: number }

export function poolFrom(d: PoolJson | null | undefined, game: Game): Pool {
  const turnover = Number(d?.turnover_est) || DEFAULT_TURNOVER
  return { game, turnover, pool13: Number(d?.pool_13) || PAYOUT_SHARE * TIER_SHARE[game][13] * turnover,
    guaranteed: d?.guaranteed_single ?? GUARANTEED_SINGLE_13 }
}

/** (predicted winners, actual / predicted): real crowds concentrate less than independence says. */
const CROWD: readonly (readonly [number, number])[] = [[20, 1], [40, 0.82], [200, 0.82], [800, 1]]
const CROWD_LOG = CROWD.map(([x, c]) => [Math.log(x), c] as const)

export function crowdAdjust(lam: number): number {
  if (lam <= 20 || lam >= 800) return lam
  const x = Math.log(lam)
  for (let k = 1; k < CROWD_LOG.length; k++) {
    const [x0, c0] = CROWD_LOG[k - 1], [x1, c1] = CROWD_LOG[k]
    if (x <= x1) return lam * (c0 + ((c1 - c0) * (x - x0)) / (x1 - x0))
  }
  return lam
}

/** Expected kr for one of our winning rows when `lam` others are expected to win (independence figure). */
export function expectedDividend(pool: number, lam: number, guarantee = 0): number {
  if (lam < 1e-9) return Math.max(pool, guarantee)
  lam = crowdAdjust(lam)
  const e = Math.exp(-lam), div = e * Math.max(pool, guarantee) + (pool * (1 - e - lam * e)) / lam
  return div >= 15 ? div : 0
}

/** What a row the crowd plays with share `q` pays. */
export const rowDividend = (pool: Pool, q: number) => expectedDividend(pool.pool13, pool.turnover * q, pool.guaranteed)

/** The largest crowd share that still projects `cut` kr. The projection falls as the share rises, so a row
 *  clears the cut exactly when its share is at most this. -1: no row does. */
export function shareAtCut(pool: Pool, cut: number): number {
  if (cut <= 0) return Infinity
  if (rowDividend(pool, 0) < cut) return -1
  if (rowDividend(pool, 1) >= cut) return Infinity
  let lo = 0, hi = 1
  for (;;) {
    const mid = (lo + hi) / 2
    if (mid <= lo || mid >= hi) return lo
    if (rowDividend(pool, mid) >= cut) lo = mid; else hi = mid
  }
}

/** The crowd's share as the projections use it. */
export const share = (m: MatchInput, o: string) => Math.max(m.folket[o as Sign], 1e-4)

/** The sign with the highest value; the first one on a tie. */
export function best(signs: Iterable<string>, value: (o: Sign) => number): Sign {
  let top: Sign | null = null, v = -Infinity
  for (const o of signs as Iterable<Sign>) { const x = value(o); if (top === null || x > v) { top = o; v = x } }
  return top!
}

export const combo = (...signs: string[]) => OUTCOMES.filter((o) => signs.includes(o)).join('')
