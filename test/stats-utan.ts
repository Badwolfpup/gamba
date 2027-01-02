// The match statistics when ESPN is silent or says no: the table and the league matches stay.  node stats-utan.mjs <folder with resultat/, without espn.json>
import { App } from '../core/app'
import { desktopHost } from '../desktop/host'
import { Refusal } from '../core/types'
const real = desktopHost(process.argv[2], 'none')
let bad = 0
const check = (what: string, ok: boolean, more: unknown = '') => { if (!ok) bad++; console.log(ok ? 'ok ' : 'FEL', what, more) }
for (const [what, answer] of [['svarar inte', 'Ingen kontakt med site.api.espn.com.'], ['säger nej', 'site.api.espn.com svarade 403.']]) {
  let asked = 0
  const files = { ...real.files, read: (p: string) => (p.endsWith('espn.json') ? Promise.resolve(null) : real.files.read(p)), write: async (p: string, t: string) => { if (!p.endsWith('espn.json')) await real.files.write(p, t) } }
  const app = new App({ ...real, files, get: (u) => { if (u.includes('espn')) { asked++; return Promise.reject(new Refusal(502, answer)) } return real.get(u) } })
  const s = await app.stats('ENG-Premier League', 'Bournemouth', 'Aston Villa'), n = asked
  check(`ESPN ${what}: tabell`, s.leagues[0].lines.length > 100 && !s.espn, `${s.leagues[0].lines.length} matcher`)
  check(`ESPN ${what}: lagens matcher`, s.teams.every((t) => t.matches.length >= 10 && t.matches.every((m) => !m.id)), s.teams.map((t) => t.matches.length))
  check(`ESPN ${what}: möten`, s.meetings.length === 5)
  const league = s.teams[0].matches.slice(0, 10)
  check(`ESPN ${what}: skott, hörnor och kort ändå`, league.every((m) => m.counted.length === 6), JSON.stringify(league[0].counted))
  await app.stats('ENG-Championship', 'Norwich', 'QPR')
  if (answer.includes('403')) check('ingen ny fråga efter ett nej', asked === n, `${asked} frågor`)
  const e = await app.espn.detail('eng.1', '1').then(() => null, (x) => x); check(`ESPN ${what}: en match ger ett begripligt fel`, e instanceof Refusal, e?.message)
}
const app = new App(real)
for (const [l, h, a] of [['INT-UEFA Nations League', 'Sverige', 'Norge'], ['ENG-Premier League', 'Påhittat', 'Okänt lag']]) { const e = await app.stats(l, h, a).then(() => null, (x) => x); check(`${h} – ${a}`, e instanceof Refusal && e.status === 404, e?.message) }
console.log(bad ? `${bad} FEL` : 'ALLT GODKÄNT'); real.stop()
