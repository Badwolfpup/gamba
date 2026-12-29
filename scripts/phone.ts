/**
 * Builds the phone app: npm run phone. The APK and a version.json beside it land in versioner/telefon/, where a connected
 * phone finds it through the computer's program. Signed with the app's own key in ~/.gamba-nyckel, made once: without it no
 * phone accepts an update, so it is backed up and never made again.
 */
import { execSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const JAVA_HOME = process.env.JAVA_HOME ?? 'C:\\Program Files\\Android\\openjdk\\jdk-21.0.8', AAPT2 = process.env.AAPT2 ?? 'C:\\Program Files (x86)\\Android\\android-sdk\\build-tools\\36.0.0\\aapt2.exe'
const KEY = process.env.GAMBA_NYCKEL ?? join(homedir(), '.gamba-nyckel'), OUT = join('versioner', 'telefon'), APK = join(OUT, 'Gamba.apk'), BUILT = 'phone/android/app/build/outputs/apk/release/app-release.apk'
if (!existsSync(join(KEY, 'signing.properties'))) throw new Error(`Ingen signeringsnyckel i ${KEY}: återställ den från säkerhetskopian`)
const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }

execSync('npx vite build --mode phone --logLevel error', { stdio: 'inherit' })
for (const font of ['inter', 'space-grotesk']) cpSync(join('node_modules/@fontsource-variable', font, 'LICENSE'), join('dist-phone', `${font}-LICENSE.txt`))
execSync('npx cap sync android', { stdio: 'inherit' })
execSync('.\\gradlew.bat assembleRelease --console=plain --quiet', { cwd: 'phone/android', stdio: 'inherit', env: { ...process.env, JAVA_HOME, GAMBA_NYCKEL: KEY, GAMBA_VERSION: version } })
const versionCode = Number(/versionCode='(\d+)'/.exec(execSync(`"${AAPT2}" dump badging "${BUILT}"`, { encoding: 'utf8' }))?.[1])
if (!versionCode) throw new Error('Hittade ingen versionCode i appen')
// whole before version.json names it, so the phone never fetches half a file
mkdirSync(OUT, { recursive: true })
copyFileSync(BUILT, `${APK}.tmp`); renameSync(`${APK}.tmp`, APK)
writeFileSync(join(OUT, 'version.json'), JSON.stringify({ versionCode, size: statSync(APK).size, builtAt: new Date().toISOString() }))
console.log(`${APK} (${versionCode}, ${(statSync(APK).size / 1e6).toFixed(1)} MB)`)
