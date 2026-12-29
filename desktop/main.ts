/**
 * The desktop program: the page in a window of its own with the core inside. The page is served from gamba://app/, which
 * only this program answers: files from web/, and /api/… from the core. Nothing listens on the network but the phone's ear.
 */
import { channel, first, folder, hidden, port } from './start'
import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, screen, session, shell, type Rectangle } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, normalize, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { App, takeImport } from '../core/app'
import { handle } from '../core/api'
import { desktopHost } from './host'
import { Phones } from './phones'
import { lookForUpdates, readyVersion, restartIntoUpdate } from './updates'

const WEB = join(__dirname, 'web'), HOME = 'gamba://app/', TITLE_BAR = 42
app.commandLine.appendSwitch('lang', 'sv')
protocol.registerSchemesAsPrivileged([{ scheme: 'gamba', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])

let main: BrowserWindow | null = null
let told: NodeJS.Timeout | null = null
/** The rounds changed: the page is told, once for many changes in a row. */
const changed = () => { told ??= setTimeout(() => { told = null; main?.webContents.send('andrat') }, 150) }

/** Nothing but the program's own files runs; the one inline script (the theme, before the page draws) by its hash. */
function contentPolicy(): string {
  const inline = [...readFileSync(join(WEB, 'index.html'), 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, code]) => `'sha256-${createHash('sha256').update(code!.replaceAll('\r\n', '\n')).digest('base64')}'`)
  return ["default-src 'self'", `script-src 'self' ${inline.join(' ')}`, "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "object-src 'none'", "frame-src 'none'", "base-uri 'none'"].join('; ')
}
function servePage(core: App): void {
  const policy = contentPolicy()
  protocol.handle('gamba', async (request) => {
    const url = new URL(request.url)
    if (url.host !== 'app') return new Response('', { status: 404 })
    if (url.pathname.startsWith('/api/')) {
      const text = request.body ? await request.text() : '', r = await handle(core, { method: request.method, path: url.pathname, query: url.searchParams, body: text ? JSON.parse(text) : null })
      return new Response(r.text ?? JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': r.text === undefined ? 'application/json' : 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...(r.file ? { 'Content-Disposition': `attachment; filename="${r.file.replace(/[^\x20-\x7e]/g, '_')}"` } : {}) } })
    }
    const file = normalize(join(WEB, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)))
    if (!file.startsWith(WEB + sep) || !existsSync(file)) return new Response('', { status: 404 })
    const answer = await net.fetch(pathToFileURL(file).href), headers = new Headers(answer.headers)
    headers.set('Content-Security-Policy', policy)
    return new Response(answer.body, { status: answer.status, headers })
  })
}

// --- The window -------------------------------------------------------------------------------------------------
type Place = Partial<Rectangle> & { maximized?: boolean }
const placeFile = () => join(app.getPath('userData'), 'fonster.json')
function lastPlace(): Place {
  try {
    const p = JSON.parse(readFileSync(placeFile(), 'utf8')) as Rectangle & { maximized: boolean }
    return screen.getAllDisplays().some(({ workArea: a }) => p.x < a.x + a.width - 100 && p.x + p.width > a.x + 100 && p.y >= a.y - 10 && p.y < a.y + a.height - 100) ? p : {}
  } catch { return {} }
}
/** --g-bg and --g-muted in src/index.css. */
const buttons = (dark: boolean) => ({ color: dark ? '#0e1116' : '#f3f5f8', symbolColor: dark ? '#9aa4b2' : '#556072', height: TITLE_BAR })
const outside = (address: string) => { if (/^https:\/\//.test(address)) void shell.openExternal(address) }

function openWindow(): void {
  const { maximized, ...place } = lastPlace()
  const window = (main = new BrowserWindow({
    width: 1480, height: 940, ...place, minWidth: 420, minHeight: 520, title: channel.name, show: false, backgroundColor: '#0e1116', titleBarStyle: 'hidden', titleBarOverlay: buttons(true),
    webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, spellcheck: false, offscreen: hidden },
  }))
  if (!hidden) window.once('ready-to-show', () => { if (maximized) window.maximize(); window.show() })
  window.on('close', () => { try { writeFileSync(placeFile(), JSON.stringify({ ...window.getNormalBounds(), maximized: window.isMaximized() })) } catch { /* its first size next time, then */ } })
  window.on('closed', () => (main = null))
  // links to the web open in the user's own browser; the window never leaves the program
  window.webContents.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' } })
  window.webContents.on('will-navigate', (event, url) => { if (!url.startsWith(HOME)) { event.preventDefault(); outside(url) } })
  window.webContents.on('context-menu', (_, { isEditable, selectionText, editFlags }) => {
    const items: Electron.MenuItemConstructorOptions[] = []
    if (isEditable) items.push({ role: 'cut', label: 'Klipp ut', enabled: editFlags.canCut })
    if (isEditable || selectionText.trim()) items.push({ role: 'copy', label: 'Kopiera', enabled: editFlags.canCopy })
    if (isEditable) items.push({ role: 'paste', label: 'Klistra in', enabled: editFlags.canPaste })
    if (items.length) Menu.buildFromTemplate(items).popup({ window })
  })
  void window.loadURL(HOME)
}
const menu = () => Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'Visa', submenu: [{ role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomIn', accelerator: 'CommandOrControl+=' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }] }]))

ipcMain.on('om', (event) => (event.returnValue = { name: channel.name, version: app.getVersion() }))
ipcMain.on('tema', (_, dark: boolean) => { main?.setTitleBarOverlay(buttons(dark)); main?.setBackgroundColor(buttons(dark).color) })
ipcMain.handle('uppdatering-klar', () => readyVersion())
ipcMain.on('starta-om', () => restartIntoUpdate())
ipcMain.on('oppna-mapp', () => void shell.openPath(folder))
ipcMain.handle('spara-fil', async (_, name: string, text: string) => {
  const start = join(app.getPath(hidden ? 'userData' : 'downloads'), String(name).replace(/[\\/:*?"<>|]/g, '_'))
  const to = hidden ? start : (await dialog.showSaveDialog(main!, { title: 'Spara raderna', defaultPath: start, filters: [{ name: 'Textfil', extensions: ['txt'] }] })).filePath
  if (!to) return null
  writeFileSync(to, String(text))
  return `Sparad: ${to}`
})

if (!first) app.quit()
else {
  app.on('second-instance', () => { if (main?.isMinimized()) main.restore(); main?.focus() })
  app.on('window-all-closed', () => app.quit())
  void app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_, permission, answer) => answer(permission === 'clipboard-sanitized-write'))
    const host = desktopHost(folder, join(__dirname, 'worker.cjs'), changed), core = new App(host), phones = new Phones(core, join(app.getPath('userData'), 'telefoner.json'), port, hidden, channel.apk)
    ipcMain.handle('telefoner', () => phones.list())
    ipcMain.handle('telefon-kod', () => phones.newCode())
    ipcMain.handle('telefon-app', () => phones.appAddress())
    ipcMain.handle('telefon-bort', (_, id: string) => phones.remove(id))
    try { await takeImport(core) } catch (e) { console.warn('Import:', (e as Error).message) }
    servePage(core)
    menu()
    openWindow()
    lookForUpdates(() => main?.webContents.send('uppdatering'))
    void core.tick()
    setInterval(() => void core.tick(), 60_000)
    app.on('will-quit', () => host.stop())
  })
}
