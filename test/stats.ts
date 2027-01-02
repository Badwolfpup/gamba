// The match statistics against the real feeds.  node stats.mjs <folder with resultat/> [part/parts]
// Every league: each team's page, the table against ESPN's own, and the events of a few matches against their score.
import { App } from '../core/app'
import { handle } from '../core/api'
import { ESPN } from '../core/names'
import { pair } from '../core/matchstats'
import { tableOf } from '../core/table'
import { desktopHost } from '../desktop/host'
const real = desktopHost(process.argv[2], 'none')
// gently: one question to ESPN at a time, four a second, and the test ends at the first no
let asked = 0, turn: Promise<unknown> = Promise.resolve()
const calm = (u: string) => { const mine = turn.then(async () => { asked++; await new Promise((r) => setTimeout(r, 250)); return real.get(u) }); turn = mine.catch((e) => { if (/svarade (403|429)/.test(e.message)) { console.log(`ESPN sa nej efter ${asked} frågor: ${u}`); process.exit(1) } }); return mine }
const host = { ...real, get: (u: string) => (u.includes('espn') ? calm(u) : real.get(u)) }, app = new App(host), [part, parts] = (process.argv[3] ?? '1/1').split('/').map(Number)
let bad = 0
const check = (what: string, ok: boolean, more: unknown = '') => { if (!ok) bad++; if (!ok || more) console.log(ok ? 'ok ' : 'FEL', what, more) }
const ask = async (path: string) => { const u = new URL(`/api/stryktipset/${path}`, 'http://x'), r = await handle(app, { method: 'GET', path: u.pathname, query: u.searchParams, body: null }); return { status: r.status, ...(r.body as any) } }
const E = encodeURIComponent
await app.results.refresh()
for (const league of Object.keys(ESPN).filter((_, i) => i % parts === part - 1)) {
  const lines = (await app.results.seasonsOf(league))[0].lines, teams = [...new Set(lines.flatMap((l) => [l[1], l[2]]))].sort(), T = performance.now(), slow: number[] = []
  const pages = []
  for (let i = 0; i < teams.length; i += 2) { const t = performance.now(); pages.push(await ask(`stats?league=${E(league)}&home=${E(teams[i])}&away=${E(teams[i + 1] ?? teams[0])}`)); slow.push(performance.now() - t) }
  check(`${league}: alla sidor`, pages.every((p) => p.status === 200 && p.espn), pages.find((p) => p.status !== 200)?.detail)
  const all = pages.flatMap((p) => p.teams), without = all.filter((t: any) => !t.found || !t.matches.some((m: any) => m.id))
  check(`${league}: alla lag har matcher från ESPN`, !without.length, without.map((t: any) => t.name).join(', '))
  const torn = all.filter((t: any) => t.matches.slice(0, 15).some((m: any) => !m.id)); check(`${league}: inga ligamatcher utan händelser bland de senaste`, !torn.length, torn.map((t: any) => `${t.name} ${JSON.stringify(t.matches.slice(0, 15).find((m: any) => !m.id))}`).join(' | '))
  const twice = all.filter((t: any) => t.matches.some((m: any, i: number) => t.matches.slice(i + 1).some((n: any) => Math.abs(n.day - m.day) < 1 && m.home === n.home))); check(`${league}: ingen match två gånger`, !twice.length, twice.map((t: any) => t.name).join(', '))
  // the table as ESPN has it: games, goals, points
  const L = pages[0].leagues[0], mine = tableOf(L.lines, 'alla', L.deducted), raw = JSON.parse(await host.get(`https://site.api.espn.com/apis/v2/sports/soccer/${ESPN[league]}/standings`)).children.flatMap((c: any) => c.standings.entries).map((e: any) => ({ name: e.team.displayName, v: ['gamesPlayed', 'pointsFor', 'pointsAgainst', 'points'].map((k) => e.stats.find((s: any) => s.name === k)?.value) })), P = pair(teams, raw.map((r: any) => r.name))
  const off = raw.some((r: any) => r.v[0] > 0) ? mine.filter((r) => { const v = raw.find((x: any) => x.name === P.get(r.team))?.v; return !v || v.join() !== [r.played, r.scored, r.conceded, r.points].join() }) : []
  check(`${league}: tabellen som ESPN:s`, !off.length, off.map((r) => `${r.team}=${P.get(r.team)} ${[r.played, r.scored, r.conceded, r.points]} / ${raw.find((x: any) => x.name === P.get(r.team))?.v}`).join(' | '))
  const H = tableOf(L.lines, 'hemma'), B = tableOf(L.lines, 'borta'); check(`${league}: hemma + borta = alla`, mine.every((r) => H.find((x) => x.team === r.team)!.points + B.find((x) => x.team === r.team)!.points === r.points + r.deducted))
  const some = all.flatMap((t: any) => t.matches.filter((m: any) => m.id).slice(0, 10)).filter((_: any, i: number) => i % 23 === 3)
  const found = await Promise.all(some.map(async (m: any) => ({ m, d: await ask(`stats/match?slug=${m.slug}&id=${m.id}`) })))
  const wrong = found.filter(({ m, d }) => d.status !== 200 || (!m.cup && (!d.stats.length || d.events.filter((e: any) => e.kind !== 'red' && e.side === 'h').length !== m.hg || d.events.filter((e: any) => e.kind !== 'red' && e.side === 'a').length !== m.ag)))
  check(`${league}: mål som resultatet`, !wrong.length, wrong.map(({ m, d }: any) => `${m.home}-${m.away} ${m.hg}-${m.ag} ${m.slug} ${m.id} ${d.status} ${d.events?.length}`).join(' | '))
  const cups = [...new Set(all.flatMap((t: any) => t.matches.map((m: any) => m.cup)).filter(Boolean))], reds = found.filter(({ m, d }) => m.reds !== null && d.stats?.length && (m.reds > 0) !== d.events.some((e: any) => e.kind === 'red'))
  if (reds.length) console.log(`   ${league}: källorna oense om rött kort i ${reds.map(({ m }) => `${m.home}-${m.away}`).join(', ')}`)
  console.log(`   ${league}: ${teams.length} lag, ${some.length} matcher, ${Math.round(Math.max(...slow))} ms som längst, avdrag ${JSON.stringify(L.deducted)}, delad ${L.split}, möten ${pages.map((p) => p.meetings.length).join('')}, cuper: ${cups.join(', ')}, ${asked} frågor hittills, ${((performance.now() - T) / 1000).toFixed(0)} s`)
}
console.log(bad ? `${bad} FEL` : 'ALLT GODKÄNT')
await app.espn.saved(); host.stop()
