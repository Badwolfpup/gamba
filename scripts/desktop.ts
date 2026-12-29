/**
 * Builds the computer's program.
 *   npm run desktop          only the program, in dist-desktop/, to try on a copy
 *   npm run desktop -- test  raises the version, packs an installer into versioner/dator/, where the installed program finds
 *                            newer ones within a minute. The first time: run versioner/dator/Gamba-win-Setup.exe.
 *   npm run desktop -- publik  the same program looking for updates on GitHub, in publikversion/. Nothing is uploaded: it goes
 *                            out only when the user says so. An installed test version moves over by running its installer once.
 */
import { execSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build, type BuildOptions } from 'esbuild'
import { packager } from '@electron/packager'

const ROOT = resolve('.'), OUT = join(ROOT, 'dist-desktop'), APP = join(OUT, 'app'), PACKAGE = join(ROOT, 'package.json')
const kind = process.argv[2] as 'test' | 'publik' | undefined, to = join(ROOT, kind === 'publik' ? 'publikversion' : 'versioner/dator')
const run = (command: string) => execSync(command, { cwd: ROOT, stdio: 'inherit' })
const own = (JSON.parse(readFileSync(PACKAGE, 'utf8')) as { version: string }).version, [major, minor, patch] = own.split('.').map(Number)
const version = kind === 'test' ? `${major}.${minor}.${patch! + 1}` : own
const electronVersion = (JSON.parse(readFileSync(join(ROOT, 'node_modules/electron/package.json'), 'utf8')) as { version: string }).version

rmSync(OUT, { recursive: true, force: true })
mkdirSync(APP, { recursive: true })
run('npx vite build --logLevel error')
const shared = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron', 'velopack'], logLevel: 'warning' } satisfies BuildOptions
await Promise.all(['main', 'preload', 'worker'].map((f) => build({ ...shared, entryPoints: [join(ROOT, `desktop/${f}.ts`)], outfile: join(APP, `${f}.cjs`) })))
for (const font of ['inter', 'space-grotesk']) cpSync(join(ROOT, 'node_modules/@fontsource-variable', font, 'LICENSE'), join(APP, 'web', `${font}-LICENSE.txt`))
// Velopack cannot be bundled: it has a Windows part of its own, found by its loader
for (const library of ['velopack', '@neon-rs/load']) cpSync(join(ROOT, 'node_modules', library), join(APP, 'node_modules', library), { recursive: true, filter: (p) => !p.endsWith('.node') || p.endsWith('win_x64_msvc.node') })
writeFileSync(join(APP, 'package.json'), JSON.stringify({ name: 'gamba', productName: 'Gamba', version, main: 'main.cjs' }))
writeFileSync(join(APP, 'kanal.json'), JSON.stringify(kind === 'publik' ? { name: 'Gamba', updates: 'https://github.com/Badwolfpup/gamba/releases/latest/download', apk: null } : { name: 'Gamba', updates: join(ROOT, 'versioner/dator'), apk: join(ROOT, 'versioner/telefon') }))

const [folder] = await packager({
  dir: APP, out: OUT, name: 'Gamba', platform: 'win32', arch: 'x64', electronVersion, appVersion: version, icon: join(ROOT, 'desktop/ikon.ico'),
  win32metadata: { CompanyName: 'Gamba', FileDescription: 'Gamba' }, asar: { unpack: '**/*.node' }, prune: false, quiet: true,
})
// Chromium's own words in 50 languages; Swedish is needed, and English to fall back on
for (const f of readdirSync(join(folder!, 'locales'))) if (!['sv.pak', 'en-US.pak'].includes(f)) rmSync(join(folder!, 'locales', f))
console.log(`Programmet: ${folder}`)

if (kind) {
  if (kind === 'publik') rmSync(to, { recursive: true, force: true })
  mkdirSync(to, { recursive: true })
  run('dotnet tool restore')
  run(`dotnet vpk pack --packId Gamba --packVersion ${version} --runtime win-x64 --packDir "${folder}" --mainExe Gamba.exe --packTitle Gamba --packAuthors Gamba --icon desktop/ikon.ico --outputDir "${to}" --shortcuts Desktop,StartMenuRoot`)
  writeFileSync(PACKAGE, readFileSync(PACKAGE, 'utf8').replace(`"version":"${own}"`, `"version":"${version}"`).replace(`"version": "${own}"`, `"version": "${version}"`))
  // whole packages are large, and only two are of use: the newest, and the one the next difference is made from
  const index = join(to, 'releases.win.json'), feed = JSON.parse(readFileSync(index, 'utf8')) as { Assets: { FileName: string; Version: string }[] }
  const number = (v: string) => v.split('.').reduce((n, x) => n * 10_000 + Number(x), 0), keep = [...new Set(feed.Assets.map((a) => a.Version))].sort((a, b) => number(b) - number(a)).slice(0, 2)
  for (const { FileName, Version } of feed.Assets) if (!keep.includes(Version) && existsSync(join(to, FileName))) rmSync(join(to, FileName))
  writeFileSync(index, JSON.stringify({ Assets: feed.Assets.filter((a) => keep.includes(a.Version)) }))
  for (const f of readdirSync(to)) console.log(`  ${f}  ${(statSync(join(to, f)).size / 1e6).toFixed(1)} MB`)
  console.log(`Version ${version} ligger i ${to}`)
}
