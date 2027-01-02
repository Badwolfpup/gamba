// A round from start to finish on an empty folder, with the real open draw.  node flow.mjs <empty folder>
import { App } from '../core/app'
import { handle } from '../core/api'
import { digest, mergeRounds } from '../core/merge'
import { filesIn, desktopHost } from '../desktop/host'
import { newId } from '../core/types'
const folder = process.argv[2], host = desktopHost(folder, new URL('./worker.mjs', import.meta.url).pathname.slice(1)), app = new App(host)
let bad = 0
const check = (what: string, ok: boolean, more: unknown = '') => { if (!ok) bad++; console.log(ok ? 'ok ' : 'FEL', what, more) }
const ask = async (method: string, path: string, body?: unknown) => { const u = new URL(`/api/stryktipset/${path}`, 'http://x'), r = await handle(app, { method, path: u.pathname, query: u.searchParams, body }); return { status: r.status, ...(r.text ? { text: r.text, file: r.file } : (r.body as any)) } }
const T = performance.now(), secs = () => `${((performance.now() - T) / 1000).toFixed(1)} s`
const game = process.argv[3] ?? 'stryktipset', G = `game=${game}`
const p = await ask('GET', `next?${G}`)
check('nästa omgång läses', p.open, `${p.coupon_date}, utan odds ${p.matches?.filter((m: any) => m.no_odds).length}, flaggade ${p.flagged}, okända ${p.matches?.filter((m: any) => m.unpriced === 'alias').flatMap((m: any) => m.missing)} ${secs()}`)
const s0 = await app.results.status(); check('resultat', !!s0.max_date, s0.max_date)
const signs = { fixed_signs: { 3: '1X', 5: '12' }, fixed_math: [3], fixed_group: [5], pick_signs: { 5: '2' } }, seed = (x: object) => ask('POST', `next/seed?${G}`, { draw: p.draw, exception: p.flagged > 0, ...signs, ...x })
for (const [what, x] of Object.entries({ 'både M och U': { fixed_group: [3, 5] }, 'U på en spik': { fixed_group: [4, 5], fixed_signs: { ...signs.fixed_signs, 4: '1' } }, 'U-tecken utanför tecknen': { pick_signs: { 5: 'X' } }, 'U-tecken utan U': { pick_signs: { 3: '1', 5: '2' } } })) { const e = await seed(x); check(`${what} går inte`, e.status === 400, e.detail) }
const j = await seed({})
check('bygget börjar', j.state === 'running', j.detail)
check('bara ett bygge åt gången', (await ask('POST', `next/seed?${G}`, { draw: p.draw, exception: true })).status === 409)
let st = j; const steps = new Set<string>()
while (st.state === 'running') { await new Promise((r) => setTimeout(r, 100)); st = await ask('GET', `next/status?${G}`); if (st.step) steps.add(st.step) }
check('omgången byggd', st.state === 'done', `${st.error ?? ''} ${secs()} ${[...steps].at(-1)}`)
const W = `week/${p.coupon_date}`, week = () => ask('GET', `${W}?${G}`)
let w = await week()
const seeded = await app.store.get(game as 'stryktipset', p.coupon_date), noOdds = p.matches.filter((m: any) => m.no_odds).length
check('chanserna kommer från oddsen, modellens sparas bredvid', seeded.matches.filter((m) => m.prob_source === 'odds' && !m.unpriced).length === 13 - noOdds && seeded.matches.some((m) => m.own && m.own[1] !== m.model[1]), `${seeded.matches.filter((m) => m.own).length} matcher med modell`)
check('modellens siffror lämnar inte omgången', w.matches.every((m: any) => !('own' in m)))
check('sju system', w.coupons.length === 7, w.coupons.map((c: any) => `${c.system_type} ${c.total_rows} rader ${c.reduction ? `${Math.round(c.reduction.min_dividend / 1000)}k ${(c.reduction.p13 * 100).toFixed(3)} % g ${c.reduction.guarantee?.toFixed(2) ?? '-'}` : ''}`).join(' | '))
check('omgångens tecken finns i alla U och P', w.coupons.filter((c: any) => c.reduction).every((c: any) => c.picks[2].outcomes.includes('1X') || c.picks[2].outcomes === '1X2'))
const inGroup = (c: any, i: number) => c.reduction.groups.find((g: any) => g.n > 1 && g.matches.includes(i))
check('U ligger i en grupp med sitt U-tecken, M i ingen', w.coupons.filter((c: any) => c.reduction?.kind === 'reduced').every((c: any) => inGroup(c, 5)?.base[5] === '2' && !inGroup(c, 3)))
const u500 = w.coupons.find((c: any) => c.system_type === 'u500'), u200 = w.coupons.find((c: any) => c.system_type === 'u200')
check('spelad', (await ask('PUT', `coupon/${u500.id}/lock`, { locked: true })).locked)
check('spelad går inte att bygga om', (await ask('POST', `${W}/reduce/apply?${G}`, { system: 'u500', floor: 20000 })).status === 400)
// a newer preview replaces the older one
const [a1, a2] = await Promise.all([ask('GET', `${W}/reduce?${G}&system=u1000&floor=60000&min_guarantee=0.9&min_spikes=3&ceiling_x=0&max_spikes=4`), new Promise((r) => setTimeout(r, 150)).then(() => ask('GET', `${W}/reduce?${G}&system=u200&floor=10000&min_guarantee=0.9&min_spikes=3&ceiling_x=0&max_spikes=6`))])
check('äldre förhandsvisning avbryts', a1.status === 409, a1.detail); check('nyare förhandsvisning kommer', a2.reduction?.floor === 10000, `${a2.total_rows} rader ${secs()}`)
const ap = await ask('POST', `${W}/reduce/apply?${G}`, { system: 'u200', floor: 10000, min_guarantee: 0.9, min_spikes: 3, ceiling_x: 0, max_spikes: 6 })
check('reglagen sparas', ap.ok, `${ap.rows} rader`)
check('omöjligt val ger ett begripligt fel', (await ask('GET', `${W}/reduce?${G}&system=u200&floor=20000&min_guarantee=0.9&max_spikes=2`)).status === 400, (await ask('GET', `${W}/reduce?${G}&system=u200&floor=20000&min_guarantee=0.9&max_spikes=2`)).detail)
// what a live round can hold changes with its odds: ask for less until it fits, and a no must say how near it came
let opt: any, floor = 0; const tried: string[] = []
for (floor of [30000, 20000, 10000, 5000]) {
  opt = await ask('POST', `${W}/custom/optimise?${G}`, { picks: { 1: ['1'], 4: ['1', 'X'] }, groups: [], cap: 300, floor, undecided: [4], min_guarantee: 0.9, min_spikes: 3, max_spikes: null, ceiling: null })
  if (opt.fits) break
  tried.push(`${floor}: ${opt.reason} ${opt.best_guarantee?.toFixed(3)}`)
}
check('ett nej säger hur nära det var', tried.every((x) => /guarantee 0\.[1-8]/.test(x)), tried.join(', '))
check('Optimera i editorn', opt.fits === true && opt.stats.guarantee >= 0.9, opt.fits ? `${floor} kr, ${opt.stats.kept} rader, ${(opt.stats.p13 * 100).toFixed(3)} %` : opt.reason ?? opt.detail)
const own = { name: 'U-prov', kind: 'reduced', picks: opt.frame, groups: opt.groups, floor, min_guarantee: 0.9 }
const pv = await ask('POST', `${W}/custom/preview?${G}`, own); check('förhandsvisning stämmer med optimeringen', pv.kept === opt.stats?.kept)
const c1 = await ask('POST', `${W}/custom?${G}`, own); check('eget system sparas', c1.ok && c1.total_rows === pv.kept, c1.detail)
check('samma namn går inte', (await ask('POST', `${W}/custom?${G}`, own)).status === 400)
const half = Object.fromEntries(Array.from({ length: 13 }, (_, k) => [k + 1, k < 7 ? ['1', 'X'] : ['1']]))
const r7 = await ask('POST', `${W}/custom?${G}`, { name: 'R0-7-16', kind: 'R0-7-16', picks: half }); check('R-system', r7.total_rows === 16, r7.detail)
const file = await ask('GET', `coupon/${c1.coupon_id}/rows?format=svs`); check('radfil', file.text.split('\r\n').length === pv.kept + 2 && /^(Stryk|Europa)tipset\r\nE,/.test(file.text), file.file)
const d = await ask('POST', `${W}/drafts?${G}`, { kind: 'reduced', name: 'mitt utkast', state: { cap: '300' } }); check('utkast', !!d.id && (await handle(app, { method: 'GET', path: `/api/stryktipset/${W}/drafts`, query: new URLSearchParams(G), body: null })).body instanceof Array)
const rows = u500.total_rows, re = await ask('POST', `${W}/refresh?${G}`)
check('uppdatering', re.status === 200 && !re.refreshed.includes('u500') && re.refreshed.length === 6, `${re.detail ?? ''} ändrade ${re.folket_changes}, ${secs()}`)
w = await week(); check('spelat och eget är kvar', w.coupons.some((c: any) => c.id === u500.id && c.total_rows === rows) && w.coupons.some((c: any) => c.id === c1.coupon_id) && w.coupons.length === 9)
check('reglagens u200 byggdes om till standard', w.coupons.find((c: any) => c.system_type === 'u200').reduction.floor !== 10000 || u200.reduction.floor === 10000)

// two devices: the same round changed on both
const base = await app.store.get(game as 'stryktipset', p.coupon_date), A = structuredClone(base), B = structuredClone(base), t = (n: number) => new Date(Date.now() + n * 1000).toISOString()
const uA = A.coupons.find((c) => c.system === 'u200')!; uA.locked = true; uA.locked_at = t(1)
const uB = B.coupons.find((c) => c.system === 'u200')!; B.generated_at = t(5)
B.coupons = B.coupons.map((c) => (c.is_custom || c.locked ? c : { ...c, id: newId(), created_at: t(5), changed_at: t(5) })); const newB = B.coupons.find((c) => c.system === 'p200')!
B.coupons = B.coupons.filter((c) => c.id !== c1.coupon_id); B.gone[c1.coupon_id] = t(6)
const m1 = mergeRounds(A, B), m2 = mergeRounds(B, A)
check('ordningen spelar ingen roll', digest(m1) === digest(m2)); check('en gång till ändrar inget', digest(mergeRounds(m1, B)) === digest(m1) && digest(mergeRounds(A, m1)) === digest(m1))
check('det spelade u200 vinner, resten är den nyaste uppsättningen', m1.coupons.find((c) => c.system === 'u200')!.id === uA.id && m1.coupons.find((c) => c.system === 'p200')!.id === newB.id && m1.coupons.filter((c) => c.system === 'u200').length === 1)
check('borttaget kommer inte tillbaka', !m1.coupons.some((c) => c.id === c1.coupon_id))
const l2 = B.coupons.find((c) => c.system === 'u200')!; l2.locked = true; l2.locked_at = t(2); void uB
const m3 = mergeRounds(A, B); check('två olika spelade blir kvar båda', m3.coupons.some((c) => c.id === uA.id) && m3.coupons.some((c) => c.id === l2.id) && digest(m3) === digest(mergeRounds(B, A)) && digest(mergeRounds(m3, A)) === digest(m3), m3.coupons.filter((c) => c.is_custom).map((c) => c.system).join(', '))
// it is all on disk
const again = new App({ ...host, files: filesIn(folder) }); check('kvar efter omstart', digest(await again.store.get(game as 'stryktipset', p.coupon_date)) === digest(base))
console.log(bad ? `${bad} FEL` : 'ALLT GODKÄNT', secs()); host.stop(); process.exitCode = bad ? 1 : 0
