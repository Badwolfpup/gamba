// The heavy work, as plain messages in and out, so it can run in a worker on the computer and on the phone.
import { ceilingCut, floorCut, FLOOR_MARGIN, frameSize, type Frame, type Group, type GroupInput, type Rules } from './frame'
import { generateM7h, type Pick } from './m7h'
import { fit, predict, type Matches } from './model'
import { optimiseCustom } from './optimise'
import { poolFrom, SystemError, type Game, type MatchInput, type PoolJson, type Probs } from './payout'
import { evaluatePayout, generateP, optimisePayout, PCAPS, type POptions } from './psystem'
import { CAPS, generateU, type UOptions } from './usystem'

type Round = { game: Game; pool: PoolJson; matches: MatchInput[] }
export type SystemJob = Round & { kind: 'system'; system: string; options?: UOptions & POptions }
export type OptimiseJob = Round & { kind: 'optimise'; fixed: Frame; groups: GroupInput[]; cap: number; floor: number | null; ceiling: number | null; undecided: number[]; minGuarantee: number | null; rules: Rules }
export type OptimisePayoutJob = Round & { kind: 'optimise-payout'; fixed: Frame; cap: number; floor: number; margin: number; minSpikes: number | null; maxSpikes: number | null }
export type FitJob = { kind: 'fit'; matches: Matches; games: { home: string; away: string; league: string }[] }
export type Job = SystemJob | OptimiseJob | OptimisePayoutJob | FitJob

export type Built = { system: string; picks: Pick[]; rows: string[] | null; cost: number; reduction: Record<string, unknown> | null }
type Plain<T> = Omit<T, 'rows'>
export type Answer<J extends Job> = J extends SystemJob ? Built : J extends FitJob ? (Probs | null)[]
  : J extends OptimisePayoutJob ? ReturnType<typeof payoutAnswer> : J extends OptimiseJob ? ReturnType<typeof optimiseAnswer> : never

const plain = <T extends { rows: () => string[] }>({ rows: _, ...x }: T): Plain<T> => x
const optimiseAnswer = (o: ReturnType<typeof optimiseCustom>) => (o.fits ? { ...o, stats: plain(o.stats) } : o)
const payoutAnswer = ({ frames: _, options: __, ...o }: ReturnType<typeof optimisePayout>) => ({ ...o, stats: plain(o.stats) })

function reduction(x: ReturnType<typeof generateU> | ReturnType<typeof generateP>): Record<string, unknown> {
  const s = x.stats, common = { kind: x.kind, cap: x.cap, frame_rows: s.frame_rows, kept: s.kept, dropped_floor: s.dropped_floor, dropped_tail: s.dropped_group,
    p13: s.p13, p13_frame: s.p13_frame, ev13_per_kr: s.ev13_per_kr, min_dividend: s.min_dividend, median_dividend: s.median_dividend, max_dividend: s.max_dividend,
    floor: x.floor || null, yellow: s.yellow, min_spikes: x.min_spikes, max_spikes: x.max_spikes }
  return x.kind === 'payout'
    ? { ...common, cut: x.stats.cut, floor_margin: x.margin, groups: [], guarantee: null, ceiling: null, ceiling_cut: x.stats.ceiling_cut, ceiling_x: 0 }
    : { ...common, cut: x.floor ? floorCut(x.floor) : null, floor_margin: FLOOR_MARGIN, groups: x.groups as Group[], guarantee: x.stats.guarantee, min_guarantee: x.min_guarantee,
      guarantee_met: x.guarantee_met, floor_target: x.floor_target, ceiling: x.ceiling, ceiling_cut: x.ceiling ? ceilingCut(x.ceiling) : null,
      ceiling_x: x.ceiling && x.floor ? x.ceiling / x.floor : 0 }
}

function build(job: SystemJob): Built {
  const { system, matches } = job, pool = poolFrom(job.pool, job.game)
  if (system === 'm7h') {
    const picks = generateM7h(matches.map(({ pick: _, half: __, ...m }) => m), pool)
    return { system, picks, rows: null, cost: frameSize(Object.fromEntries(picks.map((p) => [p.match_idx, p.outcomes]))), reduction: null }
  }
  if (!(system in CAPS) && !(system in PCAPS)) throw new SystemError(`Okänt system: ${system}`)
  const x = system in CAPS ? generateU(matches, system, pool, job.options) : generateP(matches, system, pool, job.options)
  return { system, picks: x.picks, rows: x.stats.rows(), cost: x.stats.kept, reduction: reduction(x) }
}

export function runJob<J extends Job>(job: J): Answer<J>
export function runJob(job: Job): unknown {
  switch (job.kind) {
    case 'system': return build(job)
    case 'optimise': return optimiseAnswer(optimiseCustom(job.matches, poolFrom(job.pool, job.game), job.fixed, job.groups, job.cap, job))
    case 'optimise-payout': return payoutAnswer(optimisePayout(job.matches, poolFrom(job.pool, job.game), job.fixed, job.cap, job.floor, job))
    case 'fit': {
      const m = job.matches, model = fit(m), latest = new Map<string, [number, string]>()
      // a cup tie has the home advantage of the league the home side plays in
      m.d.forEach((d, i) => { for (const t of [m.teams[m.h[i]], m.teams[m.a[i]]]) if (d >= (latest.get(t)?.[0] ?? -1)) latest.set(t, [d, m.leagues[m.l[i]]]) })
      return job.games.map((g) => { const p = predict(model, g.home, g.away, model.leagues.has(g.league) ? g.league : latest.get(g.home)?.[1] ?? ''); return p && { 1: p[0], X: p[1], 2: p[2] } })
    }
  }
}
export { evaluatePayout }

/** What a worker answers: the result, or an error and whether it is one for the user. */
export type Reply = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string; expected: boolean }
export function answer(id: number, job: Job): Reply {
  try { return { id, ok: true, result: runJob(job) } } catch (e) { return { id, ok: false, error: (e as Error).message, expected: e instanceof SystemError } }
}
