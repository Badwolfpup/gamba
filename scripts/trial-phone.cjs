// Tries the phone's page unseen, in a window of its own on this computer: npx electron scripts/trial-phone.cjs <pictures> <steps.cjs>
// The camera sees whatever QR code page.camera(text) shows it. Only the page is tried, not Android's own parts.
const { app, BrowserWindow } = require('electron'), { createServer } = require('node:http'), { readFileSync, existsSync, writeFileSync, mkdirSync } = require('node:fs'), { join, extname, resolve } = require('node:path')
const [out, steps] = process.argv.slice(-2).map((p) => resolve(p)), WEB = resolve('dist-phone'), TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' }
app.setPath('userData', join(out, 'profil-telefon'))
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const server = createServer((q, a) => { const f = join(WEB, q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!existsSync(f)) return a.writeHead(404).end(); a.writeHead(200, { 'Content-Type': TYPES[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f)) })
server.listen(8392, '127.0.0.1')
app.whenReady().then(async () => {
  mkdirSync(out, { recursive: true })
  const w = new BrowserWindow({ width: 390, height: 844, useContentSize: true, show: false, webPreferences: { offscreen: true, webSecurity: false } })
  w.webContents.on('console-message', (e) => { if (e.level === 'error') console.log('SIDFEL', e.message.slice(0, 500)) })
  const js = (code) => w.webContents.executeJavaScript(code)
  const page = {
    js, pause,
    open: () => w.loadURL('http://localhost:8392/'),
    async wait(code, ms = 30_000) { for (const end = Date.now() + ms; Date.now() < end; await pause(150)) if (await js(`!!(${code})`).catch(() => false)) return; throw new Error(`Kom aldrig: ${code}`) },
    press: (text) => js(`(() => { const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent && x.innerText.trim().startsWith(${JSON.stringify(text)}))[0]; if (!b) throw new Error('ingen knapp: ' + ${JSON.stringify(text)}); b.click() })()`),
    async shot(name) { await pause(300); writeFileSync(join(out, `${name}.png`), (await w.webContents.capturePage()).toPNG()) },
    camera(text) {
      const q = require('qrcode-generator')(0, 'M'); q.addData(text); q.make()
      const n = q.getModuleCount(), dark = []
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) dark.push([x, y])
      return js(`(() => { const c = document.createElement('canvas'), n = ${n}, s = 10; c.width = c.height = (n + 8) * s; const g = c.getContext('2d'); const draw = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000'; for (const [x, y] of ${JSON.stringify(dark)}) g.fillRect((x + 4) * s, (y + 4) * s, s, s) }; draw(); setInterval(draw, 100); Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => c.captureStream(10) } }) })()`)
    },
  }
  try { await require(steps)(page) } catch (e) { console.log('FEL', e.message); process.exitCode = 1 }
  app.exit(process.exitCode ?? 0)
})
