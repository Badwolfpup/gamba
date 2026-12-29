// The phone app: the same page, with the core running inside it. What the page asks of /api/ is answered here.
import { App as Native } from '@capacitor/app'
import { CapacitorHttp, registerPlugin, SystemBars, SystemBarsStyle } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { FileTransfer } from '@capacitor/file-transfer'
import { Share } from '@capacitor/share'
import { App } from '../core/app'
import { handle } from '../core/api'
import { WorkerPool } from '../core/pool'
import { syncWith } from '../core/sync'
import { Refusal, type Files, type Host } from '../core/types'
import { goBack, type LinkState, type Update } from '../src/device'
import { show } from '../src/show'
import { ask, connect, hostPort, reach, useLink, type Link } from './link'

const RELEASES = 'https://github.com/Badwolfpup/gamba/releases/latest/download'
const DIR = { directory: Directory.Data }, UTF8 = { encoding: Encoding.UTF8 }
const Installer = registerPlugin<{ install(o: { path: string }): Promise<{ needsPermission: boolean }> }>('AppInstaller')
const Screen = registerPlugin<{ keepOn(o: { on: boolean }): Promise<void>; }>('Screen')
/** Whole or not at all: written beside the old file and moved over it (FilesPlugin.java). */
const Atomic = registerPlugin<{ write(o: { path: string; text: string }): Promise<void> }>('Files', {
  // in a browser, where the app is tried out (scripts/trial-phone.cjs)
  web: { write: ({ path, text }: { path: string; text: string }) => Filesystem.writeFile({ path, data: text, recursive: true, ...DIR, ...UTF8 }) },
})

const files: Files = {
  read: (path) => Filesystem.readFile({ path, ...DIR, ...UTF8 }).then((r) => r.data as string, async (e) => { if (await Filesystem.stat({ path, ...DIR }).then(() => true, () => false)) throw e; return null }),
  list: (path) => Filesystem.readdir({ path, ...DIR }).then((r) => r.files.map((f) => f.name), () => []),
  remove: (path) => Filesystem.deleteFile({ path, ...DIR }).catch(() => {}),
  write: (path, text) => Atomic.write({ path, text }),
}
async function get(url: string): Promise<string> {
  const from = new URL(url).hostname
  const r = await CapacitorHttp.get({ url, responseType: 'text', headers: { 'User-Agent': 'Mozilla/5.0' }, connectTimeout: 15_000, readTimeout: 30_000 }).catch(() => { throw new Refusal(503, `Ingen kontakt med ${from}.`) })
  if (r.status !== 200) throw new Refusal(502, `${from} svarade ${r.status}.`)
  return typeof r.data === 'string' ? r.data : JSON.stringify(r.data)
}

const heard = new Set<() => void>()
let told = 0
const tell = () => { window.clearTimeout(told); told = window.setTimeout(() => heard.forEach((f) => f()), 100) }
const pool = new WorkerPool(Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 2)), (say, broke) => {
  const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  w.onmessage = (e) => say(e.data)
  w.onerror = (e) => broke(new Error(e.message || 'Beräkningen avbröts.'))
  return { post: (m) => w.postMessage(m), stop: () => w.terminate() }
})
const host: Host = { files, get, run: (job, tag) => pool.run(job, tag), changed: () => { tell(); later() } }
const core = new App(host)

const real = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const address = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (!address.startsWith('/api/')) return real(input, init)
  const u = new URL(address, 'http://x'), r = await handle(core, { method: init?.method ?? 'GET', path: u.pathname, query: u.searchParams, body: init?.body ? JSON.parse(init.body as string) : null })
  if (init?.signal?.aborted) throw new DOMException('Avbruten', 'AbortError')
  return new Response(r.text ?? JSON.stringify(r.body), { status: r.status, headers: r.file ? { 'Content-Disposition': `attachment; filename="${r.file.replace(/[^\x20-\x7e]/g, '_')}"` } : {} })
}

// --- The computer ---------------------------------------------------------------------------------------------------
type Saved = { link: Link | null; last: string | null }
const LINK = 'koppling.json', watchers = new Set<() => void>()
let saved: Saved = { link: null, last: null }, state: LinkState = { linked: false, working: false, last: null, problem: null }, timer = 0, running: Promise<void> | null = null
const set = (s: Partial<LinkState>) => { state = { ...state, ...s }; watchers.forEach((f) => f()) }
const keep = (s: Partial<Saved>) => { saved = { ...saved, ...s }; void files.write(LINK, JSON.stringify(saved)) }
const use = (link: Link | null) => useLink(link, (l) => keep({ link: l }))
/** A little after the last change, so that a round being built is sent once. */
const later = () => { window.clearTimeout(timer); if (saved.link) timer = window.setTimeout(() => void sync(false), 4000) }
const question = async <T,>(path: string, body?: unknown): Promise<T> => {
  const a = await ask('POST', path, body)
  if (a.status !== 200) throw new Error((a.data as { detail?: string }).detail ?? `Datorn svarade ${a.status}`)
  return a.data as T
}
/** `aloud`: the user asked, so a computer that is not there is worth telling about. */
function sync(aloud: boolean): Promise<void> {
  if (!saved.link) return Promise.resolve()
  return (running ??= (async () => {
    if (aloud) set({ working: true, problem: null })
    try {
      await reach(aloud)   // asked for: also look for a computer that has got another address
      await syncWith(core, question)
      const last = new Date().toISOString()
      keep({ last }); set({ last, problem: null })
      void offer()
    } catch (e) {
      const away = (e as { why?: string }).why === 'away'
      if (aloud || !away) set({ problem: (e as Error).message })
    } finally { set({ working: false }); running = null }
  })())
}

// --- Updates --------------------------------------------------------------------------------------------------------
type Version = { versionCode: number }
let offered = 0, onUpdate: (u: Update) => void = () => {}
const installed = () => Native.getInfo().then((i) => Number(i.build), () => 0)
async function fetchApp(url: string): Promise<string | null> {
  const { uri } = await Filesystem.getUri({ path: 'Gamba.apk', directory: Directory.Cache })
  await FileTransfer.downloadFile({ url, path: uri })
  const { needsPermission } = await Installer.install({ path: uri })
  return needsPermission ? 'Tillåt Gamba att installera appar, gå tillbaka hit och tryck en gång till.' : null
}
/** A newer app: on the connected computer, or on GitHub. */
async function offer(): Promise<void> {
  const own = await installed(), near = saved.link ? await question<{ app: Version | null }>('hej').then((h) => h.app, () => null) : null, at = hostPort()
  const far = await get(`${RELEASES}/version.json`).then((t) => JSON.parse(t) as Version, () => null)
  const best = [near && at ? { v: near.versionCode, url: `http://${at}/app.apk` } : null, far ? { v: far.versionCode, url: `${RELEASES}/Gamba.apk` } : null].filter((x) => !!x).sort((a, b) => b.v - a.v)[0]
  if (!best || !own || best.v <= Math.max(own, offered)) return
  offered = best.v
  onUpdate({ label: 'Det finns en ny version av appen.', button: 'Installera', go: () => fetchApp(best.url) })
}

// --- Start ----------------------------------------------------------------------------------------------------------
const awake = new Set<symbol>()
void Native.addListener('backButton', () => { if (!goBack()) void Native.exitApp() })
void Native.addListener('resume', () => { void core.tick(); void sync(false) })
setInterval(() => { if (document.visibilityState === 'visible') void core.tick() }, 60_000)
setInterval(() => { if (document.visibilityState === 'visible') void sync(false) }, 120_000)

void files.read(LINK).catch(() => null).then((t) => {
  if (t) { saved = JSON.parse(t) as Saved; use(saved.link); set({ linked: !!saved.link, last: saved.last }) }
  show({
    kind: 'telefon', name: 'Gamba', version: () => Native.getInfo().then((i) => `${i.version} (${i.build})`, () => ''),
    setTheme: (dark) => void SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {}),
    async saveFile(name, text) {
      const { uri } = await Filesystem.writeFile({ path: name, directory: Directory.Cache, data: text, ...UTF8 })
      await Share.share({ title: name, files: [uri] }).catch(() => {})   // the user changed their mind
      return null
    },
    keepAwake() { const me = Symbol(); awake.add(me); void Screen.keepOn({ on: true }).catch(() => {}); return () => { awake.delete(me); if (!awake.size) void Screen.keepOn({ on: false }).catch(() => {}) } },
    onChanged(f) { heard.add(f); return () => void heard.delete(f) },
    onUpdate(f) { onUpdate = f; return () => { onUpdate = () => {} } },
    phone: {
      state: () => state, listen: (f) => { watchers.add(f); return () => void watchers.delete(f) },
      async connect(scanned) { const link = await connect(scanned); use(link); keep({ link, last: null }); set({ linked: true, last: null, problem: null }); void sync(true) },
      sync: () => sync(true),
      async forget() { use(null); keep({ link: null, last: null }); set({ linked: false, last: null, problem: null }) },
    },
  })
  void core.tick()
  void sync(false).then(() => (saved.link ? undefined : offer()))
})
