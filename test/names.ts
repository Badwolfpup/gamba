// Unknown team names: the suggestions, the shared list and a round with teams the results lack.  node names.mjs <folder with resultat/>
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { handle } from '../core/api'
import { App } from '../core/app'
import { likeness, LIST, suggest, teamName } from '../core/names'
import { desktopHost } from '../desktop/host'
import list from '../lagnamn.json'
import namn from '../core/namn.json'
const folder = mkdtempSync(join(tmpdir(), 'gamba-namn-'))
cpSync(join(process.argv[2], 'resultat'), join(folder, 'resultat'), { recursive: true })
let bad = 0, shared = JSON.stringify({ alias: { 'Påhittat IF': 'Everton', trasig: 7 } }), asked = 0
const check = (what: string, ok: boolean, more: unknown = '') => { if (!ok) bad++; console.log(ok ? 'ok ' : 'FEL', what, more) }
// the first three have no odds, so the model has to know the teams; the sixth has only its opening odds
const PRICE = { one: '2,10', x: '3,40', two: '3,50' }
const eventsOf = (opening: boolean) => Array.from({ length: 13 }, (_, k) => ({ eventNumber: k + 1, svenskaFolket: { one: '45', x: '27', two: '28' }, ...(k < 3 || k === 5 ? { odds: null } : { odds: PRICE }), ...((k === 2 && opening) || k === 5 ? { startOdds: PRICE } : {}),
  match: { participants: [{ type: 'home', name: k === 0 ? 'Påhittat IF' : k === 1 ? 'Tottenhm' : k === 2 ? 'Hudiksvalls FF' : k === 3 ? 'Okända BK' : 'Arsenal' }, { type: 'away', name: 'Chelsea' }], league: { name: 'Premier League', country: { isoCode: 'ENG' } }, matchStart: new Date(Date.now() + 2e8).toISOString() } }))
const draw = { drawNumber: 9999, regCloseTime: new Date(Date.now() + 2e8).toISOString(), currentNetSale: '1000000', drawEvents: eventsOf(false) }
const real = desktopHost(folder, new URL('./worker.mjs', import.meta.url).pathname.slice(1))
const host = { ...real, get: async (url: string) => { if (url === LIST) { asked++; return shared } if (url.includes('/draws')) return JSON.stringify(url.endsWith('9999') ? { draw } : { draws: [draw] }); if (url.includes('football-data')) throw new Error('inget nät i provet'); return '' } }
const app = new App(host)
const ask = async (method: string, path: string, body?: unknown) => { const u = new URL(`/api/stryktipset/${path}`, 'http://x'), r = await handle(app, { method, path: u.pathname, query: u.searchParams, body }); return { status: r.status, ...(r.body as any) } }

const teams = await app.results.teams(), leagues = Object.keys(teams)
let n = 0, first = 0, five = 0; const later: string[] = []
for (const [from, to] of [...Object.entries(list.alias), ...Object.entries(namn.other)]) {
  const league = leagues.find((l) => teams[l].includes(to)); if (!league) continue
  const all = [...new Set(leagues.filter((l) => l.split('-')[0] === league.split('-')[0]).flatMap((l) => teams[l]))], place = suggest(from, all, all.length).indexOf(to)
  n++; if (!place) first++; if (place < 5) five++; else later.push(`${from} -> ${to}: ${place + 1}`)
}
check('kända stavningar: rätt lag bland fem förslag', five / n >= 0.97, `${first} först, ${five} bland fem, av ${n} ${later}`)
check('likhet är 1 för samma namn', likeness('Köln', 'koln') === 1)

let p = await ask('GET', 'next?game=stryktipset')
const of = (feed: string) => p.names.find((x: any) => x.feed === feed)
check('listan på GitHub används', teamName('Påhittat IF', {}) === 'Everton' && !of('Påhittat IF') && p.matches[0].home === 'Everton'); check('en trasig rad i listan hoppas över', teamName('trasig', {}) === 'trasig')
check('okända namn med förslag', of('Tottenhm')?.suggest[0] === 'Tottenham' && of('Hudiksvalls FF')?.team === null, of('Tottenhm')?.suggest.join(', '))
const signs = { draw: 9999, exception: false }
check('bara ett likt namn pekas ut', of('Tottenhm').likely && !of('Hudiksvalls FF').likely)
check('går inte att skapa förrän namnen är besvarade', (await ask('POST', 'next/seed?game=stryktipset', signs)).status === 400)
await ask('PUT', 'names?game=stryktipset', { name: 'Tottenhm', team: 'Sunderland' }); p = await ask('GET', 'next?game=stryktipset'); check('fel val syns och går att ändra', of('Tottenhm')?.team === 'Sunderland' && of('Tottenhm').suggest.includes('Tottenham'))
await ask('PUT', 'names?game=stryktipset', { name: 'Tottenhm', team: 'Tottenham' }); p = await ask('GET', 'next?game=stryktipset'); check('ändrat', p.matches[1].home === 'Tottenham')
check('ett okänt lag i en match med odds frågas det inte om', !of('Okända BK') && p.matches[3].no_odds === false)
check('ett lag kvar stoppar', (await ask('POST', 'next/seed?game=stryktipset', signs)).status === 400)
const build = async (x: object) => { let j = await ask('POST', 'next/seed?game=stryktipset', { ...signs, ...x }); while (j.state === 'running') { await new Promise((r) => setTimeout(r, 100)); j = await ask('GET', 'next/status?game=stryktipset') } return j }
let j = await build({ absent: ['Hudiksvalls FF'] })
check('varken odds eller lag: begripligt nej', j.state === 'failed' && /varken odds eller modell/.test(j.error), j.error)
p = await ask('GET', 'next?game=stryktipset'); check('svaret "finns inte här" sparas inte', of('Hudiksvalls FF')?.team === null && !('Hudiksvalls FF' in (await app.names.get()).names))
draw.drawEvents = eventsOf(true); j = await build({})
const r = (await app.store.list()).find((x) => x.draw === 9999)
const from = r?.matches.map((m) => m.prob_source).join()
check('när oddsen kommit: omgången byggs, modellen bara där odds saknas', j.state === 'done' && from === ['model', 'model', ...Array(11).fill('odds')].join() && r!.matches[2].own === null && !!r!.matches[4].own && r!.coupons.length === 7, j.error ?? from)
check('listan hämtas en gång', asked === 1, asked)

real.stop(); rmSync(folder, { recursive: true, force: true }); console.log(bad ? `${bad} FEL` : 'ALLT GODKÄNT'); process.exit(bad ? 1 : 0)
