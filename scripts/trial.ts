/**
 * Tries the built program (npm run desktop) unseen, on a copy: its own profile, folder and port, nothing on the user's screen.
 *   npx tsx scripts/trial.ts <folder with the rounds> <folder for pictures> <file with steps.js>
 * The steps file exports (page) => Promise; page has js(code), size(w, h), shot(name) and wait(code).
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [folder, out, steps] = process.argv.slice(2).map((p) => resolve(p)), PORT = 9341
mkdirSync(out!, { recursive: true })
const program = spawn('dist-desktop/Gamba-win32-x64/Gamba.exe', [`--remote-debugging-port=${PORT}`], { env: { ...process.env, GAMBA_DOLD: '1', GAMBA_MAPP: folder!, GAMBA_PROFIL: join(out!, 'profil'), GAMBA_PORT: '8375' } })
program.stdout.on('data', (d) => process.stdout.write(`[program] ${d}`)); program.stderr.on('data', (d) => { const t = String(d); if (!/DevTools|^\s*$/.test(t)) process.stdout.write(`[program] ${t}`) })
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
try {
  let address = ''
  for (let i = 0; i < 60 && !address; i++) { await pause(250); address = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).then((l: { url: string; webSocketDebuggerUrl: string }[]) => l.find((t) => t.url.startsWith('gamba:'))?.webSocketDebuggerUrl ?? '', () => '') }
  if (!address) throw new Error('Programmet startade inte')
  const socket = new WebSocket(address), waiting = new Map<number, (x: any) => void>()
  let n = 0
  await new Promise((r) => (socket.onopen = r))
  socket.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.id) waiting.get(m.id)?.(m); else if (m.method === 'Runtime.exceptionThrown') console.log('SIDFEL', m.params.exceptionDetails.exception?.description); else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') console.log('SIDFEL', m.params.args.map((a: any) => a.value ?? a.description).join(' ').slice(0, 600)) }
  const send = (method: string, params = {}) => new Promise<any>((done) => { const id = ++n; waiting.set(id, done); socket.send(JSON.stringify({ id, method, params })) })
  await send('Runtime.enable'); await send('Page.enable')
  const js = async (code: string) => { const r = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true }); if (r.error) throw new Error(r.error.message); if (r.result.exceptionDetails) throw new Error(`${code}: ${r.result.exceptionDetails.exception?.description}`); return r.result.result.value }
  const page = {
    js, pause,
    size: (width: number, height: number) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }),
    async shot(name: string, whole = false) { await pause(250); const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: whole }); if (r.error) throw new Error(r.error.message); writeFileSync(join(out!, `${name}.png`), Buffer.from(r.result.data, 'base64')) },
    async wait(code: string, ms = 30_000) { for (const end = Date.now() + ms; Date.now() < end; await pause(150)) if (await js(`!!(${code})`).catch(() => false)) return; throw new Error(`Kom aldrig: ${code}`) },
    /** Presses the button that says this. */
    press: (text: string, nth = 0) => js(`(() => { const b = [...document.querySelectorAll('button,[role=button],summary')].filter((x) => x.offsetParent && (x.innerText.trim() === ${JSON.stringify(text)} || x.innerText.trim().startsWith(${JSON.stringify(text)})))[${nth}]; if (!b) throw new Error('ingen knapp: ' + ${JSON.stringify(text)}); b.click() })()`),
  }
  await ((await import(pathToFileURL(steps!).href)) as { default: (p: typeof page) => Promise<void> }).default(page)
} catch (e) { console.log('FEL', (e as Error).message); process.exitCode = 1 } finally { program.kill() }
