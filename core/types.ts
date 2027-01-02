// A round as it is kept: one file per round, with everything about it.
import type { Game, PoolJson, Probs, Sign } from '../engine/payout'
import type { Group } from '../engine/frame'
import type { Dividends, Hits } from '../engine/score'
export type { Game }
export const GAMES: Game[] = ['stryktipset', 'europatipset']
export const FORMAT = 1

export type Odds = Record<Sign, number | null>
export type Live = { state: string; description: string | null; detail: string | null; home_score: number | null; away_score: number | null; updated_at: string }
export type RoundMatch = {
  match_idx: number; home: string; away: string; league: string; kickoff_utc: string | null
  folket: Probs; odds: Odds
  /** The probabilities the systems are built on. `prob_source`: 'odds' (Svenska Spel's), or 'model' where there are none yet.
   *  Before 1.1.7 the model came first, and 'ss_odds' with `unpriced` was a match it lacked a team for. */
  model: Probs; unpriced: boolean; prob_source: string
  /** What the model says; null where it lacks a team. Never shown: test/jamfor.ts builds the systems on it afterwards, to compare. */
  own?: Probs | null
  live: Live | null
}
export type Pool = PoolJson & {
  turnover_rule?: string; prev_draw_turnover?: number | null; turnover_so_far?: number | null; jackpot_text?: string | null
}
export type StoredPick = { match_idx: number; reason: string; pick_type: string; outcomes: string; alt_value: number | null }
/** The system's settings and figures, as the page reads them. */
export type Reduction = { kind: 'reduced' | 'payout'; floor: number | null; kept: number; groups: Group[] } & Record<string, unknown>
export type Coupon = {
  id: string
  /** m7h, u200 …, or an own system's name. */
  system: string
  is_custom: boolean; kind: string | null
  /** Played for real: nothing rebuilds it. `locked_at`: when that was last changed. */
  locked: boolean; locked_at: string | null
  created_at: string; changed_at: string
  picks: StoredPick[]
  /** The rows played; null: every combination of the signs. */
  rows: string[] | null
  cost: number
  reduction: Reduction | null
  score: (Hits & { winnings: number }) | null
}
export type Draft = { id: string; kind: string; name: string; state: Record<string, unknown>; updated_at: string }
export type Round = {
  format: number; game: Game; date: string; draw: number | null; closes: string | null
  /** When folket, odds, pool, model and the round's own signs were last written. */
  updated_at: string
  folket_at: string | null; modelled_at: string | null
  /** When the generated systems were last built; the unlocked ones move as one set. */
  generated_at: string | null
  matches: RoundMatch[]; pool: Pool
  fixed_signs: Record<string, string>; fixed_math: number[]
  /** Guards that must lie in a group of the U-systems (since 1.2.0), and the U-sign chosen for them. */
  fixed_group?: number[]; pick_signs: Record<string, Sign>
  result: { row: string; dividends: Dividends; at: string } | null
  turnover: number | null
  coupons: Coupon[]; drafts: Draft[]
  /** Own systems and drafts removed: id and when, so that a sync does not bring them back. */
  gone: Record<string, string>
  /** Generated systems the round's settings made impossible, and why. */
  notes: string[]
}

export type Files = {
  read(path: string): Promise<string | null>
  /** Whole or not at all. */
  write(path: string, text: string): Promise<void>
  remove(path: string): Promise<void>
  /** The names in a folder; empty when it is missing. */
  list(folder: string): Promise<string[]>
}
export type Host = {
  files: Files
  /** The text behind an address; throws when the answer is not OK. */
  get(url: string): Promise<string>
  /** Runs a job of engine/jobs.ts beside the page. A newer job with the same `tag` stops the older, which then fails. */
  run<J extends import('../engine/jobs').Job>(job: J, tag?: string): Promise<import('../engine/jobs').Answer<J>>
  /** Something the page shows has changed. */
  changed?(): void
}
/** An error with an answer code, shown to the user as it is written. */
export class Refusal extends Error { constructor(readonly status: number, message: string) { super(message) } }
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('')
export const nowIso = () => new Date().toISOString()
export const isGame = (x: unknown): x is Game => GAMES.includes(x as Game)
export const firstKickoff = (r: { matches: { kickoff_utc: string | null }[] }): number =>
  Math.min(...r.matches.map((m) => (m.kickoff_utc ? Date.parse(m.kickoff_utc) : Infinity)))
export const lastKickoff = (r: Round): number => Math.max(...r.matches.map((m) => (m.kickoff_utc ? Date.parse(m.kickoff_utc) : -Infinity)))
export const started = (r: { matches: { kickoff_utc: string | null }[] }) => firstKickoff(r) <= Date.now()
