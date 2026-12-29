// The mathematical system m7h: 6 spikes and 7 half guards (gamba: stryktipset_generator.py).
import { best, combo, OUTCOMES, rowDividend, share, type MatchInput, type Pool, type Sign } from './payout'

export type Pick = { match_idx: number; tier: string; pick_type: 'spike' | 'half' | 'full'; outcomes: string; alt_value?: number | null }

const HALVES = 7, DRAW_EXCEPTION_PX = 0.22, VALUE_TILT = 0.5, PROTECT_FAVOURITE = 0.8
export const MIN_13_DIVIDEND = 10_000

/** P(13) of the frame, and what its most popular row pays. */
export function frameStats(picks: { match_idx: number; outcomes: string }[], matches: MatchInput[], pool: Pool) {
  const by = new Map(matches.map((m) => [m.match_idx, m]))
  let p13 = 1, q = 1
  for (const p of picks) {
    const m = by.get(p.match_idx)!
    p13 *= [...p.outcomes].reduce((s, o) => s + m.model[o as Sign], 0)
    q *= share(m, best(p.outcomes, (o) => m.folket[o]))
  }
  return { p13, worst_share: q, worst_dividend: rowDividend(pool, q) }
}

function alternative(m: MatchInput, base: Sign): [Sign, number] {
  const value = (o: Sign) => m.model[o] * (m.model[o] / share(m, o)) ** VALUE_TILT
  const alt = base !== 'X' && m.model.X >= DRAW_EXCEPTION_PX ? 'X' : best(OUTCOMES.filter((o) => o !== base), value)
  return [alt, m.model[alt] / share(m, alt)]
}

/** Raise the most popular row's payout to the target by covering against crowd favourites; all undone when
 *  the target cannot be reached. The shape (6 spikes, 7 halves) is kept. */
function applyTarget(picks: Map<number, Pick>, matches: MatchInput[], pool: Pool, log: string[]) {
  const by = new Map(matches.map((m) => [m.match_idx, m])), original = new Map(picks)
  const fav = (m: MatchInput) => best(OUTCOMES, (o) => m.folket[o]), base = (m: MatchInput) => best(OUTCOMES, (o) => m.model[o])
  const psum = (m: MatchInput, s: string) => [...s].reduce((t, o) => t + m.model[o as Sign], 0)
  const fmax = (m: MatchInput, s: string) => Math.max(...[...s].map((o) => m.folket[o as Sign]))
  const anti = (m: MatchInput, f: Sign): Pick => {
    const outcomes = combo(...OUTCOMES.filter((o) => o !== f))
    return { match_idx: m.match_idx, tier: 'anti', pick_type: 'half', outcomes, alt_value: psum(m, outcomes) / Math.max(1 - m.folket[f], 1e-4) }
  }
  type Move = { gain: number; cost: number; set: Pick[]; text: string }
  for (;;) {
    const st = frameStats([...picks.values()], matches, pool)
    if (st.worst_dividend >= MIN_13_DIVIDEND) return
    const moves: Move[] = []
    const payers = [...picks.values()].filter((q) => q.pick_type === 'half' && q.tier === 'cover' && !by.get(q.match_idx)!.unpriced)
    const uncover = (q: Pick) => { const m = by.get(q.match_idx)!; return Math.log(psum(m, q.outcomes) / m.model[base(m)]) }
    for (const p of picks.values()) {
      const m = by.get(p.match_idx)!, f = fav(m)
      if (p.tier === 'anti' || p.pick_type === 'full' || !p.outcomes.includes(f) || m.folket[f] >= PROTECT_FAVOURITE) continue
      const a = anti(m, f), gain = Math.log(fmax(m, p.outcomes) / fmax(m, a.outcomes)), cost = Math.log(psum(m, p.outcomes) / psum(m, a.outcomes))
      if (p.pick_type === 'half') {
        moves.push({ gain, cost: Math.max(cost, 1e-6), set: [a], text: `match ${m.match_idx}: ${p.outcomes} → ${a.outcomes}` })
      } else if (payers.length) {
        const q = payers.reduce((x, y) => (uncover(y) < uncover(x) ? y : x)), mj = by.get(q.match_idx)!, bj = base(mj)
        moves.push({ gain: Math.max(gain + Math.log(fmax(mj, q.outcomes) / mj.folket[bj]), 1e-9), cost: Math.max(cost + uncover(q), 1e-6),
          set: [a, { match_idx: q.match_idx, tier: 'spike', pick_type: 'spike', outcomes: bj }],
          text: `match ${m.match_idx}: ${p.outcomes} → ${a.outcomes}, match ${q.match_idx} blir spik` })
      }
    }
    if (!moves.length) {
      picks.clear(); for (const [i, p] of original) picks.set(i, p)
      log.push(`Målet ${MIN_13_DIVIDEND} kr går inte att nå`)
      return
    }
    const enough = moves.filter((c) => rowDividend(pool, st.worst_share / Math.exp(c.gain)) >= MIN_13_DIVIDEND)
    const move = enough.length ? enough.reduce((x, y) => (y.cost < x.cost ? y : x)) : moves.reduce((x, y) => (y.gain / y.cost > x.gain / x.cost ? y : x))
    for (const p of move.set) picks.set(p.match_idx, p)
    log.push(move.text)
  }
}

export function generateM7h(matches: MatchInput[], pool: Pool, log: string[] = []): Pick[] {
  const base = (m: MatchInput) => best(OUTCOMES, (o) => m.model[o])
  // unpriced first, then the most uncertain; on a tie the earlier match
  const order = [...matches].sort((a, b) => Number(!!b.unpriced) - Number(!!a.unpriced) || (1 - b.model[base(b)]) - (1 - a.model[base(a)]))
  const halves = new Set(order.slice(0, HALVES).map((m) => m.match_idx)), picks = new Map<number, Pick>()
  for (const m of matches) {
    const b = base(m)
    if (halves.has(m.match_idx)) {
      const [alt, alt_value] = alternative(m, b)
      picks.set(m.match_idx, { match_idx: m.match_idx, tier: 'cover', pick_type: 'half', outcomes: combo(b, alt), alt_value })
    } else picks.set(m.match_idx, { match_idx: m.match_idx, tier: 'spike', pick_type: 'spike', outcomes: b })
  }
  applyTarget(picks, matches, pool, log)
  return [...picks.values()].sort((a, b) => a.match_idx - b.match_idx)
}
