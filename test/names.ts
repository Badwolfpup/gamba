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
const events = Array.from({ length: 13 }, (_, k) => ({ eventNumber: k + 1, svenskaFolket: { one: '45', x: '27', two: '28' }, odds: { one: '2,10', x: '3,40', two: '3,50' },
  match: { participants: [{ type: 'home', name: k === 0 ? 'Påhittat IF' : k === 1 ? 'Tottenhm' : k === 2 ? 'Hudiksvalls FF' : 'Arsenal' }, { type: 'away', name: 'Chelsea' }], league: { name: 'Premier League', country: { isoCode: 'ENG' } }, matchStart: new Date(Date.now() + 2e8).toISOString() } }))
const draw = { drawNumber: 9999, regCloseTime: new Date(Date.now() + 2e8).toISOString(), currentNetSale: '1000000', drawEvents: events }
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
check('ett lag kvar stoppar', (await ask('POST', 'next/seed?game=stryktipset', signs)).status === 400)
let j = await ask('POST', 'next/seed?game=stryktipset', { ...signs, absent: ['Hudiksvalls FF'] })
while (j.state === 'running') { await new Promise((r) => setTimeout(r, 100)); j = await ask('GET', 'next/status?game=stryktipset') }
const r = (await app.store.list()).find((x) => x.draw === 9999)
check('"finns inte här": omgången byggs, matchen från oddsen', j.state === 'done' && r?.matches[2].unpriced === true && r.matches[1].unpriced === false && r.coupons.length === 7, j.error ?? `${r?.coupons.length} system`)
p = await ask('GET', 'next?game=stryktipset'); check('svaret "finns inte här" sparas inte', of('Hudiksvalls FF')?.team === null && !('Hudiksvalls FF' in (await app.names.get()).names))
check('listan hämtas en gång', asked === 1, asked)

real.stop(); rmSync(folder, { recursive: true, force: true }); console.log(bad ? `${bad} FEL` : 'ALLT GODKÄNT'); process.exit(bad ? 1 : 0)
