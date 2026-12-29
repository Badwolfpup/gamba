/**
 * The first thing the program runs: Velopack's own start (it may install, update or remove the program and exit), then
 * which folder and which versions this copy works with, and a copy of the user's rounds before a new version touches them.
 * The GAMBA_ variables are for trying the program on a copy, unseen: a trial never shows anything on the user's screen.
 */
import { app, dialog } from 'electron'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { VelopackApp } from 'velopack'

export const hidden = Boolean(process.env.GAMBA_DOLD)
if (hidden) {
  dialog.showErrorBox = (title, text) => console.error(`error: ${title}: ${text}`)
  process.on('uncaughtException', (e) => { console.error('error:', e.stack); app.exit(3) })
}
if (app.isPackaged) VelopackApp.build().run()

/** Written beside the program when it is packed (scripts/desktop.ts). `apk`: where the phone app it hands out lies. */
type Channel = { name: string; updates: string; apk: string | null }
const packed = JSON.parse(readFileSync(join(__dirname, 'kanal.json'), 'utf8')) as Channel
export const channel: Channel = { ...packed, updates: process.env.GAMBA_UPPDATERINGAR ?? packed.updates }
if (process.env.GAMBA_PROFIL) app.setPath('userData', process.env.GAMBA_PROFIL)
/** The rounds: Gamba in Documents, whichever version of the program. */
export const folder = process.env.GAMBA_MAPP ?? join(app.getPath('documents'), 'Gamba')
export const port = Number(process.env.GAMBA_PORT ?? 8275)

const KEEP = 5
function copyBeforeNewVersion(): void {
  const seen = join(app.getPath('userData'), 'senaste-version.txt'), version = app.getVersion(), last = existsSync(seen) ? readFileSync(seen, 'utf8').trim() : null
  if (last === version) return
  if (existsSync(join(folder, 'omgangar'))) {
    const copies = join(folder, 'kopior'), name = `${new Date().toISOString().slice(0, 16).replaceAll(':', '.')} före ${version}`
    for (const f of ['omgangar', 'lagnamn-egna.json']) if (existsSync(join(folder, f))) cpSync(join(folder, f), join(copies, name, f), { recursive: true })
    for (const old of readdirSync(copies).filter((n) => / före /.test(n)).sort().slice(0, -KEEP)) rmSync(join(copies, old), { recursive: true, force: true })
  }
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(seen, version)
}

// Two copies of the program would write the same files: only the first may, and main.ts shows its window.
export const first = app.requestSingleInstanceLock()
if (first) {
  try { mkdirSync(folder, { recursive: true }); copyBeforeNewVersion() } catch (e) {
    dialog.showErrorBox('Gamba kan inte starta', `Den nya versionen startar inte utan en kopia av dina omgångar i ${folder}, och den gick inte att spara.\n\n${(e as Error).message}`)
    app.exit(1)
  }
}
