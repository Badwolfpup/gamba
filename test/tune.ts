// How long the search has to look: hit chance against Python's for some budgets.  node tune.mjs <u|p> <runs> <moves>
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { poolFrom } from '../engine/payout'
import { generateP } from '../engine/psystem'
import { generateU, SEARCH } from '../engine/usystem'
const [kind, runs, moves, seed = '20261011'] = process.argv.slice(2), dir = '../gamba/research/app_reference'
SEARCH.runs = SEARCH.pRuns = +runs; SEARCH.moves = +moves; SEARCH.pMoves = +moves; SEARCH.seed = +seed
const rel: number[] = [], ms: number[] = []
for (const f of readdirSync(dir)) {
  const c = JSON.parse(readFileSync(join(dir, f), 'utf8'))
  for (const s of kind === 'u' ? ['u200', 'u500', 'u1000'] : ['p200', 'p500', 'p1000']) {
    const ref = c.systems[`${s}+search`]
    if (!ref || ref.error || !ref.p13) continue
    const m = c.matches.map((x: { match_idx: number; pick: string }) => ({ ...x, pick: c.pick[x.match_idx] ?? x.pick })), pool = poolFrom(c.pool, c.game), t = performance.now()
    const x = kind === 'u' ? generateU(m, s, pool, { fixed: c.fixed, fixedMath: c.math }) : generateP(m, s, pool, { fixed: c.fixed })
    ms.push(performance.now() - t); rel.push(x.floor < (ref.floor ?? 0) ? -1 : x.stats.p13 / ref.p13 - 1)
  }
}
const show = [...rel].sort((a, b) => a - b).map((x) => (100 * x).toFixed(1))
console.log(`${kind} ${runs}x${moves} seed ${seed}: under -1 %: ${rel.filter((x) => x < -0.01).length}/${rel.length}, snitt ${(100 * rel.reduce((a, b) => a + b, 0) / rel.length).toFixed(2)} %, sämst ${show.slice(0, 4).join(' ')}, tid snitt ${Math.round(ms.reduce((a, b) => a + b, 0) / ms.length)} längst ${Math.round(Math.max(...ms))} ms`)
