// Odds or model: what the seven systems would have given on each, on the rounds that are scored. The app builds on the
// odds and only keeps what the model said (`own`); here both are built again from what each round has stored, by the same
// engine, so nothing has to be built or kept twice.  node jamfor.mjs <data folder> [from date]   (only reads the folder)
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fromOdds } from '../core/app'
import { couponOf, fixedOf, GENERATED, inputs, LABELS, scoreCoupon } from '../core/systems'
import type { Round } from '../core/types'
import { desktopHost } from '../desktop/host'
import type { Probs, Sign } from '../engine/payout'

const [, , data, from = ''] = process.argv, temp = mkdtempSync(join(tmpdir(), 'gamba-jamfor-'))
// two sets of six workers; thirty rounds take a few minutes on twenty cores, so give a from date when a part will do
let turn = 0
const hosts = [0, 1].map(() => desktopHost(temp, new URL('./worker.mjs', import.meta.url).pathname.slice(1)))
const read = (g: string) => { const dir = join(data, 'omgangar', g); try { return readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Round) } catch { return [] } }
const rounds = ['stryktipset', 'europatipset'].flatMap(read).filter((r) => r.result && r.date >= from).sort((a, b) => a.date.localeCompare(b.date))
type Side = 'odds' | 'modell'
const SIDES: Side[] = ['odds', 'modell'], sum = (x: number[]) => x.reduce((a, b) => a + b, 0), kr = (x: number) => Math.round(x).toLocaleString('sv-SE').padStart(10)

type M = Round['matches'][number]
const odds = (m: M): Probs | null => (m.prob_source === 'model' ? fromOdds(m.odds) : m.model), model = (m: M): Probs | null => m.own ?? (m.prob_source === 'model' ? m.model : null)
/** The round as it would have been priced; null if a match has nothing to go on. A match the model lacks is taken from the odds, as the app did. */
function priced(r: Round, side: Side): Round | null {
  const matches = r.matches.map((m) => { const p = side === 'odds' ? odds(m) ?? model(m) : model(m) ?? odds(m); return p && { ...m, model: p, unpriced: side === 'modell' && !model(m) } })
  return matches.every((m) => m) ? { ...r, matches: matches as M[] } : null
}

type Row = { cost: number; won: number; hits: number[] }
async function play(r: Round, system: string, host = hosts[turn++ % 2]): Promise<Row | null> {
  try {
    const c = couponOf(await host.run({ kind: 'system', system, game: r.game, pool: r.pool, matches: inputs(r, true), options: { fixed: fixedOf(r), fixedMath: r.fixed_math, fixedGroup: r.fixed_group ?? [] } }))
    scoreCoupon(r, c)
    const s = c.score!
    return { cost: c.cost, won: s.winnings, hits: [s.hits_13, s.hits_12, s.hits_11, s.hits_10] }
  } catch { return null }
}

const tally: Record<Side, Record<string, Row[]>> = { odds: {}, modell: {} }, loss: number[] = [], used: Round[] = []
let failed = 0
// all rounds at once: the workers take them in turn
await Promise.all(rounds.map(async (r) => {
  const a = priced(r, 'odds'), b = priced(r, 'modell')
  // a round the model had no say in tells nothing
  if (!a || !b || !r.matches.some(model)) return
  used.push(r)
  for (const [k, m] of r.matches.entries()) { const o = odds(m), p = model(m), t = r.result!.row[k] as Sign; if (o && p) loss.push(Math.log(o[t]) - Math.log(p[t])) }
  await Promise.all(GENERATED.map(async (system) => {
    const [x, y] = await Promise.all([play(a, system), play(b, system)])
    // one side without a system: neither counts
    if (!x || !y) { failed++; return }
    (tally.odds[system] ??= []).push(x); (tally.modell[system] ??= []).push(y)
  }))
}))
for (const h of hosts) h.stop()
rmSync(temp, { recursive: true, force: true })
console.log(`${used.length} rättade omgångar${used.length ? ` (${used[0].date} till ${used.at(-1)!.date})` : ''}, ${rounds.length - used.length} utan modell eller odds, ${failed} system som inte gick att bygga på båda`)
if (!used.length) process.exit(0)
const mean = sum(loss) / loss.length, se = Math.sqrt(sum(loss.map((x) => (x - mean) ** 2)) / (loss.length - 1) / loss.length)
console.log(`Matcherna: oddsen ${mean >= 0 ? 'bättre' : 'sämre'} med ${Math.abs(mean).toFixed(4)} per match (osäkerhet ${(1.96 * se).toFixed(4)}, ${loss.length} matcher)\n`)
console.log('System'.padEnd(26), SIDES.map((s) => `${s}: insats   vunnet   13/12/11/10`.padStart(44)).join(''))
const line = (name: string, of: (s: Side) => Row[]) => console.log(name.padEnd(26), SIDES.map((s) => { const x = of(s); return `${kr(sum(x.map((c) => c.cost)))} ${kr(sum(x.map((c) => c.won)))}   ${[0, 1, 2, 3].map((n) => sum(x.map((c) => c.hits[n]))).join('/')}`.padStart(44) }).join(''))
for (const g of GENERATED) line(LABELS[g], (s) => tally[s][g] ?? [])
line('Alla', (s) => Object.values(tally[s]).flat())
