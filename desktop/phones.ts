/**
 * The phones that may sync with this computer, and the ear on the home network that hears them. Each phone has a key
 * of its own, handed over in a QR code on the screen (core/sealed.ts), and can be taken off the list; the file with
 * the keys lies in Windows' own folder for the program, not among the rounds. A connected phone may ask three things:
 * "is that you", what the computer has, and to exchange rounds. Open to anyone is only the phone app itself.
 */
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import { dirname, join } from 'node:path'
import type { App } from '../core/app'
import { answerTo, markOf, QUESTION, randomText, seal, unseal, writeCode, WRONG_TIME, type Answer, type Key, type Question } from '../core/sealed'
import { answerExchange, stateOf, type Exchange } from '../core/sync'

type Phone = Key & { name: string; added: string; seen: string }
const WAIT = 10 * 60_000, WINDOW = 5 * 60_000, MOST = 30 * 1024 * 1024

export type PhoneList = { listening: 'off' | 'open' | 'busy'; app: string | null; phones: Omit<Phone, 'key'>[] }

export class Phones {
  private phones: Phone[]
  private state: PhoneList['listening'] = 'off'
  private waiting: (Key & { until: number }) | null = null
  private answered = new Map<string, number>()
  /** `hidden`: a trial, heard by this computer alone. `apk`: the folder with the phone app this computer hands out. */
  constructor(private app: App, private file: string, readonly port: number, private hidden: boolean, private apk: string | null) {
    this.phones = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Phone[]) : []
    // Without a phone the program keeps off the network, and Windows has nothing to ask about.
    if (this.phones.length) this.listen()
  }

  list(): PhoneList { return { listening: this.state, app: this.apkVersion() ? `http://${this.addresses()[0]}:${this.port}/app.apk` : null, phones: this.phones.map(({ key: _, ...p }) => p) } }
  newCode(): string {
    const addresses = this.addresses()
    this.listen()
    this.waiting = { id: randomText(9), key: randomText(32), until: Date.now() + WAIT }
    return writeCode({ ...this.waiting, port: this.port, addresses })
  }
  /** The address of the phone app, for a phone that does not have it yet. */
  appAddress(): string { this.listen(); return `http://${this.addresses()[0]}:${this.port}/app.apk` }
  remove(id: string): void { this.save(this.phones.filter((p) => p.id !== id)) }

  private save(phones: Phone[]) {
    this.phones = phones
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(`${this.file}.tmp`, JSON.stringify(phones)); renameSync(`${this.file}.tmp`, this.file)
  }
  /** This computer's addresses at home, the likeliest first: 172.… is most often a virtual one of its own. */
  private addresses(): string[] {
    if (this.hidden) return ['127.0.0.1']
    const rank = (a: string) => (a.startsWith('192.168.') ? 0 : a.startsWith('10.') ? 1 : 2)
    const all = Object.values(networkInterfaces()).flatMap((x) => x ?? []).filter((a) => a.family === 'IPv4' && !a.internal && /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(a.address)).map((a) => a.address)
    if (!all.length) throw new Error('Datorn är inte ansluten till något hemnätverk.')
    return all.sort((a, b) => rank(a) - rank(b)).slice(0, 4)
  }
  private apkVersion(): string | null { const f = this.apk && join(this.apk, 'version.json'); return f && existsSync(f) ? readFileSync(f, 'utf8') : null }
  private keyFor(id: string): Key | null { return this.phones.find((p) => p.id === id) ?? (this.waiting?.id === id && this.waiting.until > Date.now() ? this.waiting : null) }
  private noteSeen(id: string, name?: string) {
    const now = new Date().toISOString(), phone = this.phones.find((p) => p.id === id)
    if (phone) { if (Date.parse(now) - Date.parse(phone.seen) > 60_000) this.save(this.phones.map((p) => (p === phone ? { ...p, seen: now } : p))); return }
    if (this.waiting?.id !== id) return
    this.save([...this.phones, { id, key: this.waiting.key, name: name?.trim().slice(0, 40) || 'Telefon', added: now, seen: now }])
    this.waiting = null
  }

  private async run({ path, body }: Question): Promise<{ status: number; body: string }> {
    const ok = (x: unknown) => ({ status: 200, body: JSON.stringify(x) })
    if (path === 'hej') return ok({ app: this.apkVersion() ? JSON.parse(this.apkVersion()!) : null })
    if (path === 'lage') return ok(await stateOf(this.app))
    if (path === 'byt' && body) return ok(await answerExchange(this.app, JSON.parse(body) as Exchange))
    return { status: 404, body: '{}' }
  }
  /** Null when it is not from a phone of ours: nothing is said about why. */
  private async answer(id: string, sealed: string): Promise<string | null> {
    const key = this.keyFor(id)
    if (!key) return null
    let q: Question
    try { q = await unseal<Question>(key, QUESTION, sealed) } catch { return null }
    const time = Date.now(), reply = (status: number, body: string) => seal(key, answerTo(sealed), { status, body, time } satisfies Answer)
    if (Math.abs(q.time - time) > WINDOW) return reply(WRONG_TIME, '{}')
    for (const [mark, at] of this.answered) if (time - at > 2 * WINDOW) this.answered.delete(mark)
    if (this.answered.has(markOf(sealed))) return null
    this.answered.set(markOf(sealed), time)
    this.noteSeen(id, q.name)
    const { status, body } = await this.run(q).catch((e: Error) => ({ status: 500, body: JSON.stringify({ detail: e.message }) }))
    return reply(status, body)
  }
  private async hear(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const say = (status: number, text: string) => void res.writeHead(status, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end(text), path = new URL(req.url ?? '/', 'http://x').pathname
    if (req.method === 'GET' && path === '/app.apk' && this.apkVersion()) {
      const file = join(this.apk!, 'Gamba.apk')
      res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': statSync(file).size, 'Content-Disposition': 'attachment; filename="Gamba.apk"', 'Cache-Control': 'no-store' })
      createReadStream(file).pipe(res)
      return
    }
    const id = /^\/synk\/([\w-]{8,32})$/.exec(path)?.[1]
    if (!id || req.method !== 'POST' || !this.keyFor(id)) return say(403, '')
    const parts: Buffer[] = []
    let size = 0
    for await (const p of req) { size += (p as Buffer).length; if (size > MOST) return say(413, ''); parts.push(p as Buffer) }
    const out = await this.answer(id, Buffer.concat(parts).toString('utf8'))
    say(out === null ? 403 : 200, out ?? '')
  }
  private listen(): void {
    if (this.state !== 'off') return
    this.state = 'busy'
    const server = createServer((req, res) => { this.hear(req, res).catch((e: Error) => { console.warn('Telefonen:', e.message); if (!res.headersSent) res.writeHead(500); res.end() }) })
    const start = () => server.listen(this.port, this.hidden ? '127.0.0.1' : '0.0.0.0')
    server.on('listening', () => (this.state = 'open'))
    // something else has the port, as an older copy of the program closing: asked for again until it is free
    server.on('error', (e: NodeJS.ErrnoException) => { this.state = 'busy'; if (e.code === 'EADDRINUSE') setTimeout(start, 2000).unref(); else console.warn('Telefonens port:', e.message) })
    start()
  }
}
