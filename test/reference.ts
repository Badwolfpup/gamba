// The engine against the answers of the earlier Python version, for every round it had stored (referens/facit, not in the repository).
//   npm run test:engine
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { evaluateCustom, guaranteeOf, MAX_GROUP, spikes, type Frame } from '../engine/frame'
import { frameStats, generateM7h } from '../engine/m7h'
import { optimiseCustom } from '../engine/optimise'
import { poolFrom, SystemError, type Game, type MatchInput, type PoolJson } from '../engine/payout'
import { evaluatePayout, generateP, optimisePayout, P_OVER } from '../engine/psystem'
import { scoreFrame, scoreRows, winnings } from '../engine/score'
import { generateU } from '../engine/usystem'
type Case = { id: string; game: Game; pool: PoolJson | null; matches: MatchInput[]; fixed: Frame; math: number[]; pick: Record<string, any>; result: string | null
  dividends: any; coupons: any[]; systems: Record<string, any>; m7h: any; custom?: any[]; payout?: any[] }

const dir = process.argv[2] ?? 'referens/facit'
/** Part k of n: node dist-test/reference.mjs <folder> 1/7 */
const [part, parts] = (process.argv[3] ?? '1/1').split('/').map(Number)
const cases = readdirSync(dir).filter((f) => f.endsWith('.json')).sort().filter((_, i) => i % parts === part - 1).map((f): Case => JSON.parse(readFileSync(join(dir, f), 'utf8')))
let fails = 0
const fail = (where: string, what: string) => { if (++fails <= 40) console.log('FEL', where, what) }
const near = (a: number, b: number, rel = 1e-9) => Math.abs(a - b) <= rel * Math.max(1e-12, Math.abs(a), Math.abs(b))
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const sorted = (f: Frame) => Object.keys(f).map(Number).sort((a, b) => a - b).map((i) => f[i]).join(' ')

// 1. scoring, exactly
let scored = 0
for (const c of cases) if (c.result) for (const k of c.coupons) {
  const h = k.rows.length || k.total === 0 ? scoreRows(k.rows, c.result) : scoreFrame(k.picks, c.result), w = winnings(h, c.dividends)
  if (w !== k.winnings || h.correct_count !== k.best || !same([h.hits_13, h.hits_12, h.hits_11, h.hits_10], k.hits)) fail(c.id, `${k.system}: ${w} kr / ${h.correct_count}, ska vara ${k.winnings} / ${k.best}`)
  scored++
}
console.log(`rättning: ${scored} system`)

// 2. m7h, exactly
for (const c of cases) {
  const pool = poolFrom(c.pool, c.game), p = generateM7h(c.matches, pool), st = frameStats(p, c.matches, pool)
  if (sorted(Object.fromEntries(p.map((x) => [x.match_idx, x.outcomes]))) !== sorted(c.m7h.frame) || p.some((x) => x.tier !== c.m7h.tiers[x.match_idx])) fail(c.id, 'm7h: andra tecken')
  if (!near(st.p13, c.m7h.p13) || !near(st.worst_dividend, c.m7h.worst_dividend)) fail(c.id, 'm7h: andra siffror')
}
console.log(`m7h: ${cases.length} omgångar`)

// 3. the generated systems
type Line = { id: string; s: string; p: number; ref: number; ms: number; pyS: number; floor: number; refFloor: number }
const lines: Record<'girig' | 'sökt', Line[]> = { girig: [], sökt: [] }
let sameRows = 0
for (const c of cases) for (const [name, ref] of Object.entries(c.systems)) {
  const [s, searched] = name.split('+'), ms = c.matches.map((m) => ({ ...m, pick: c.pick[m.match_idx] ?? m.pick })), pool = poolFrom(c.pool, c.game), t = performance.now()
  const where = `${c.id} ${name}`
  try {
    const x = s[0] === 'u' ? generateU(ms, s, pool, { fixed: c.fixed, fixedMath: c.math, search: !!searched }) : generateP(ms, s, pool, { fixed: c.fixed, search: !!searched })
    const took = performance.now() - t, rows = x.stats.rows()
    if (ref.error) { fail(where, 'Python säger omöjligt'); continue }
    lines[searched ? 'sökt' : 'girig'].push({ id: c.id, s, p: x.stats.p13, ref: ref.p13, ms: took, pyS: ref.secs, floor: x.floor, refFloor: ref.floor ?? 0 })
    if (same(rows, ref.rows)) sameRows++
    // what the system promises, whatever Python chose
    const sp = spikes(x.frame)
    if (new Set(rows).size !== x.stats.kept) fail(where, 'dubbla rader')
    if (sp < x.min_spikes || sp > x.max_spikes!) fail(where, `${sp} spikar`)
    for (const [i, v] of Object.entries(c.fixed)) if (x.frame[+i] !== v && !(v.length === 2 && x.frame[+i] === '1X2')) fail(where, `match ${i} ska ha ${v}`)
    if (x.kind === 'reduced') {
      if (x.stats.kept > x.cap || !x.stats.kept) fail(where, `${x.stats.kept} rader`)
      if (x.stats.frame_rows > 5 * x.cap) fail(where, 'för stor ram')
      if (!x.guarantee_met || (x.stats.guarantee ?? 0) < 0.9 - 1e-9) fail(where, `garanti ${x.stats.guarantee}`)
      if (x.stats.min_dividend < x.floor * 0.6 - 1e-6) fail(where, 'för låg utdelning')
      for (const g of x.groups) if (g.n < 2 || g.n > MAX_GROUP || g.min_correct < 1 || g.max_correct - g.min_correct + 1 < Math.max(2, Math.ceil(g.n / 2)) || g.matches.some((i) => c.math.includes(i))) fail(where, `grupp ${JSON.stringify(g)}`)
      const again = guaranteeOf(x.frame, x.groups, rows, Object.fromEntries(ms.map((m) => [m.match_idx, m.model])))
      if (!again || !near(again.guarantee!, x.stats.guarantee!)) fail(where, 'garantin räknas olika')
    } else if (x.stats.kept > Math.trunc(P_OVER * x.cap) || (x.stats.kept && x.stats.min_dividend < x.floor * 0.95 - 1e-6)) fail(where, `${x.stats.kept} rader från ${x.stats.min_dividend}`)
  } catch (e) { if (!(e instanceof SystemError)) throw e; if (!ref.error) fail(where, e.message) }
}
for (const [kind, all] of Object.entries(lines)) for (const s of ['u', 'p']) {
  const L = all.filter((x) => x.s[0] === s), rel = L.map((x) => (x.ref ? x.p / x.ref - 1 : 0)).sort((a, b) => a - b)
  if (!L.length) continue
  const lower = L.filter((x) => x.floor < x.refFloor), worse = L.filter((x) => x.floor <= x.refFloor && x.p < x.ref * 0.99)
  console.log(`${kind} ${s.toUpperCase()}: ${L.length} system, träffchans mot Python: sämst ${(100 * rel[0]).toFixed(1)} %, median ${(100 * rel[rel.length >> 1]).toFixed(1)} %, bäst ${(100 * rel[rel.length - 1]).toFixed(1)} %; lägre golv ${lower.length}, högre golv ${L.filter((x) => x.floor > x.refFloor).length}; tid median ${Math.round(L.map((x) => x.ms).sort((a, b) => a - b)[L.length >> 1])} ms, längst ${Math.round(Math.max(...L.map((x) => x.ms)))} ms (Python längst ${Math.max(...L.map((x) => x.pyS))} s)`)
  for (const x of lower) fail(`${x.id} ${x.s} ${kind}`, `golv ${x.floor}, Python ${x.refFloor}`)
  for (const x of worse) fail(`${x.id} ${x.s} ${kind}`, `P(13) ${(100 * x.p).toFixed(4)} %, Python ${(100 * x.ref).toFixed(4)} %`)
}
console.log(`samma rader som Python: ${sameRows} system`)

// 4. the editor's optimisers
let nCustom = 0, nPay = 0
for (const c of cases) {
  const pool = poolFrom(c.pool, c.game)
  c.custom?.forEach((x, k) => {
    const where = `${c.id} optimera ${k}`, a = x.answer
    const o = optimiseCustom(c.matches, pool, x.fixed, x.groups, x.cap, { floor: x.floor, ceiling: x.ceiling, minGuarantee: x.min_guarantee, undecided: x.undecided, rules: x.rules })
    nCustom++
    if (o.fits !== a.fits || (!o.fits && o.reason !== a.reason)) return fail(where, `${o.fits ? 'går' : o.reason}, Python ${a.fits ? 'går' : a.reason}`)
    if (o.fits) {
      if (!near(o.stats.p13, a.p13) || o.stats.kept !== a.kept) fail(where, `${o.stats.kept} rader ${o.stats.p13}, Python ${a.kept} ${a.p13}`)
      const again = evaluateCustom(c.matches, pool, a.frame, a.groups, x.floor)
      if (again.kept !== a.kept || !near(again.guarantee!, a.guarantee) || !near(again.min_dividend, a.min_dividend)) fail(where, 'evaluateCustom skiljer')
    } else if (o.reason === 'cap' ? o.min_rows !== a.min_rows : o.reason === 'guarantee' && !near(o.best_guarantee, a.best_guarantee, 1e-7)) fail(where, 'andra gränser')
  })
  c.payout?.forEach((x, k) => {
    const where = `${c.id} P ${k}`, o = optimisePayout(c.matches, pool, x.fixed, x.cap, x.floor, { margin: x.margin })
    nPay++
    if (sorted(o.frame) !== sorted(x.frame) && !near(o.stats.p13, x.stats.p13)) fail(where, `${o.stats.kept} rader ${o.stats.p13}, Python ${x.stats.kept} ${x.stats.p13}`)
    const w = evaluatePayout(c.matches, pool, x.frame, x.floor, { margin: x.margin, cap: Math.max(1, x.cap >> 1), skipLow: 10 })
    if (!same(w.rows(), x.window.rows)) fail(where, 'fönstret har andra rader')
    for (const key of ['cut', 'p13', 'min_dividend', 'median_dividend', 'max_dividend', 'ev13_per_kr', 'skip_max', 'above_cut', 'trimmed'] as const) if (!near(w[key], x.window[key])) fail(where, `${key} ${w[key]}, Python ${x.window[key]}`)
  })
}
console.log(`editorn: ${nCustom} U-optimeringar, ${nPay} P-optimeringar`)
console.log(fails ? `${fails} FEL` : 'ALLT GODKÄNT')
process.exitCode = fails ? 1 : 0
