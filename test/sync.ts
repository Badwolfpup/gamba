// The phone and the computer, each with a folder of its own, over the real port on this computer alone.
//   node dist-test/sync.mjs <folder with rounds> <empty folder>
import { cpSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { handle } from '../core/api'
import { App } from '../core/app'
import { digest } from '../core/merge'
import { readCode, seal } from '../core/sealed'
import { syncWith } from '../core/sync'
import type { Host } from '../core/types'
import { filesIn } from '../desktop/host'
import { Phones } from '../desktop/phones'
import { ask, connect, useLink } from '../phone/link'

const [from, work] = process.argv.slice(2), port = 8391
let bad = 0
const check = (what: string, ok: unknown, note: unknown = '') => { if (!ok) bad++; console.log(ok ? 'ok ' : 'FEL', what, note) }
const make = (name: string) => { const root = join(work, name); mkdirSync(root, { recursive: true }); const host: Host = { files: filesIn(root), get: () => Promise.reject(new Error('inget nät')), run: () => Promise.reject(new Error('ingen motor')), changed() {} }; return new App(host) }
mkdirSync(join(work, 'dator'), { recursive: true })
cpSync(join(from, 'omgangar'), join(work, 'dator/omgangar'), { recursive: true })
const computer = make('dator'), phone = make('telefon'), phones = new Phones(computer, join(work, 'telefoner.json'), port, true, null)
const all = async (a: App) => (await a.store.list()).map((r) => `${r.game} ${r.date} ${digest(r)}`).sort().join('\n')
const say = async <T,>(path: string, body?: unknown) => { const a = await ask('POST', path, body); if (a.status !== 200) throw new Error(JSON.stringify(a.data)); return a.data as T }
const call = async (a: App, method: string, address: string, body: unknown = null) => { const u = new URL(address, 'http://x'); return (await handle(a, { method, path: u.pathname, query: u.searchParams, body })) }

check('inget lyssnar utan telefon', phones.list().listening === 'off')
const text = phones.newCode(), code = readCode(text)!
check('koden går att läsa', code.port === port)
for (let i = 0; i < 40 && phones.list().listening !== 'open'; i++) await new Promise((r) => setTimeout(r, 50))
const wrong = { ...code, key: code.key.replace(/^./, (c) => (c === 'A' ? 'B' : 'A')) }
check('fel nyckel nekas', (await fetch(`http://127.0.0.1:${port}/synk/${code.id}`, { method: 'POST', body: await seal(wrong, 'fraga', { time: Date.now(), method: 'POST', path: 'lage' }) })).status === 403)
check('okänd telefon nekas', (await fetch(`http://127.0.0.1:${port}/synk/abcdefghijkl`, { method: 'POST', body: 'x' })).status === 403)
check('inget annat är öppet', (await fetch(`http://127.0.0.1:${port}/api/stryktipset/weeks`)).status === 403)
const link = await connect(text); useLink(link, () => {})
check('kopplad', phones.list().phones.length === 1)
const old = await seal(code, 'fraga', { time: Date.now(), method: 'POST', path: 'hej' }), send = () => fetch(`http://127.0.0.1:${port}/synk/${code.id}`, { method: 'POST', body: old }).then((r) => r.status)
check('samma fråga två gånger svaras en gång', (await send()) === 200 && (await send()) === 403)

let t = performance.now()
check('alla omgångar till telefonen', (await syncWith(phone, say)) === (await computer.store.list()).length && (await all(phone)) === (await all(computer)), `${Math.round(performance.now() - t)} ms`)
t = performance.now()
check('inget nytt, inget skickas', (await syncWith(phone, say)) === 0, `${Math.round(performance.now() - t)} ms`)

const open = (await computer.store.list()).filter((r) => !r.result).sort((a, b) => b.date.localeCompare(a.date))[0], w = `/api/stryktipset/week/${open.date}`, q = `?game=${open.game}`
const made = await call(phone, 'POST', `${w}/custom${q}`, { kind: 'mathematical', name: 'T-telefon', picks: Object.fromEntries(open.matches.map((m, i) => [m.match_idx, i < 2 ? '1X' : '1'])) })
check('eget system på telefonen', made.status === 200, JSON.stringify(made.body).slice(0, 160))
const gen = open.coupons.filter((c) => !c.is_custom && !c.locked)[0]
check('spelad på datorn', (await call(computer, 'PUT', `/api/stryktipset/coupon/${gen.id}/lock`, { locked: true })).status === 200)
await call(phone, 'PUT', '/api/stryktipset/names', { name: 'Prov FC', team: 'Arsenal' })
check('båda ändringarna möts', (await syncWith(phone, say)) === 1 && (await all(phone)) === (await all(computer)))
const now = (await computer.store.list()).find((r) => r.game === open.game && r.date === open.date)!, mine = now.coupons.find((c) => c.system === 'T-telefon')
check('telefonens system på datorn, datorns val på telefonen', mine && (await phone.store.list()).find((r) => r.date === open.date && r.game === open.game)!.coupons.find((c) => c.id === gen.id)?.locked)
const file = await call(computer, 'GET', `/api/stryktipset/coupon/${mine?.id}/rows?format=svs`)
check('datorn gör filen av telefonens system', file.status === 200 && file.text!.split('\r\n').filter((l) => l.startsWith('E,')).length === 4, file.file)
check('lagnamnet följde med', (await computer.names.get()).names['Prov FC'] === 'Arsenal')
await call(computer, 'DELETE', `/api/stryktipset/custom/${mine?.id}`)
await syncWith(phone, say)
check('borttaget försvinner på telefonen också', (await all(phone)) === (await all(computer)) && !(await phone.store.list()).some((r) => r.coupons.some((c) => c.id === mine?.id)))

phones.remove(code.id)
check('borttagen telefon nekas', await say('lage').then(() => false, (e: { why?: string }) => e.why === 'removed'))
check('fel kod säger det', await connect('hej').then(() => false, (e: Error) => /inte koden/.test(e.message)))
console.log(bad ? `${bad} FEL` : 'ALLT GODKÄNT')
process.exit(bad ? 1 : 0)
