import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import qrcode from 'qrcode-generator'
import type { PhoneList } from '../desktop/phones'
import type { DataStatus } from './App'
import { device, onChanged, useNarrow } from './device'
import ScanCode from './ScanCode'
import { Dialog } from './Stryktipset'
import { T, btn, btnPrimary, card, chip, dayMonth, h1, h2, type Theme } from './theme'

const time = (iso: string) => { const d = new Date(iso); return `${dayMonth(d.toLocaleDateString('sv-SE'))} ${d.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' })}` }
const text: CSSProperties = { margin: 0, fontSize: 14, lineHeight: 1.55, maxWidth: '65ch' }
const quiet: CSSProperties = { ...text, fontSize: 13, color: T.muted }
const row: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section style={{ ...card, padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}><h2 style={h2}>{title}</h2>{children}</section>
)
function Qr({ value, label }: { value: string; label: string }) {
  const q = qrcode(0, 'M')
  q.addData(value); q.make()
  const n = q.getModuleCount()
  let d = ''
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 3} ${y + 3}h1v1h-1z`
  return <svg role="img" aria-label={label} viewBox={`0 0 ${n + 6} ${n + 6}`} style={{ width: 'min(300px, 100%)', background: '#fff', borderRadius: 8, alignSelf: 'center' }} shapeRendering="crispEdges"><path d={d} fill="#000" /></svg>
}

/** On the computer: the phones that sync with it. */
function Phones() {
  const c = device().computer!, [list, setList] = useState<PhoneList | null>(null), [code, setCode] = useState<{ value: string; app: boolean; before: number } | null>(null), [problem, setProblem] = useState<string | null>(null)
  const load = useCallback(() => void c.phones().then(setList).catch(() => {}), [c])
  useEffect(() => { load(); const t = setInterval(load, code ? 1000 : 10_000); return () => clearInterval(t) }, [load, code])
  // the phone has scanned it: there is one more on the list
  useEffect(() => { if (code && !code.app && list && list.phones.length > code.before) setCode(null) }, [list, code])
  const show = (get: () => Promise<string>, app: boolean) => async () => { setProblem(null); try { setCode({ value: await get(), app, before: list?.phones.length ?? 0 }) } catch (e) { setProblem((e as Error).message.replace(/^.*Error: /, '')) } }
  return (
    <Part title="Telefonen">
      <p style={text}>Koppla telefonen, så har båda samma omgångar, system och utkast. De synkar själva när de är på samma wifi och programmet är öppet här.</p>
      {list?.phones.map((p) => (
        <div key={p.id} style={{ ...row, justifyContent: 'space-between', borderTop: `1px solid ${T.line}`, paddingTop: 10 }}>
          <span style={{ fontSize: 14 }}><b>{p.name}</b> <span style={{ color: T.muted }}>senast här {time(p.seen)}</span></span>
          <button style={btn} onClick={() => { if (window.confirm(`Koppla från ${p.name}?`)) void c.removePhone(p.id).then(load) }}>Koppla från</button>
        </div>
      ))}
      <div style={row}>
        <button style={btnPrimary} onClick={show(c.phoneCode, false)}>Koppla en telefon</button>
        {list?.app !== null && <button style={btn} onClick={show(c.phoneApp, true)}>Hämta appen till telefonen</button>}
      </div>
      {list?.listening === 'busy' && <p style={{ ...quiet, color: T.amber }}>Något annat program använder porten som telefonen behöver. Gamba försöker igen.</p>}
      {problem && <p role="alert" style={{ ...quiet, color: T.bad }}>{problem}</p>}
      {code && (
        <Dialog title={code.app ? 'Hämta appen till telefonen' : 'Koppla en telefon'} width={440} onBack={() => setCode(null)}>
          <p style={text}>{code.app ? 'Rikta telefonens vanliga kamera mot koden och öppna länken. Telefonen frågar om den får installera appar från webbläsaren.' : 'Öppna Gamba på telefonen, gå till Mer och tryck på Koppla till datorn. Koden gäller i tio minuter.'}</p>
          <Qr value={code.value} label={code.app ? 'Kod med länken till appen' : 'Kod som kopplar telefonen'} />
          <p style={quiet}>Frågar Windows om nätverket: tillåt Gamba på privata nätverk.</p>
          <div style={{ ...row, justifyContent: 'flex-end' }}><button style={btn} onClick={() => setCode(null)}>Stäng</button></div>
        </Dialog>
      )}
    </Part>
  )
}

/** On the phone: the computer it syncs with. */
function Computer() {
  const p = device().phone!, [s, setS] = useState(p.state), [scan, setScan] = useState(false)
  useEffect(() => p.listen(() => setS(p.state())), [p])
  return (
    <Part title="Datorn">
      <p style={text}>{s.linked ? 'Telefonen är kopplad. Den synkar själv när den är på samma wifi och Gamba är öppet på datorn.' : 'Har du Gamba på datorn också? Koppla dem, så har båda samma omgångar, system och utkast. Radfilen till Svenska Spel gör du sedan på datorn.'}</p>
      {s.last && <p style={quiet}>Senast synkad {time(s.last)}</p>}
      {s.problem && <p role="status" style={{ ...quiet, color: T.amber }}>{s.problem}</p>}
      <div style={row}>
        {s.linked && <button style={{ ...btnPrimary, opacity: s.working ? 0.5 : 1 }} disabled={s.working} onClick={() => void p.sync()}>{s.working ? 'Synkar…' : 'Synka nu'}</button>}
        <button style={s.linked ? btn : btnPrimary} onClick={() => setScan(true)}>{s.linked ? 'Koppla till en annan dator' : 'Koppla till datorn'}</button>
        {s.linked && <button style={btn} onClick={() => { if (window.confirm('Koppla från datorn? Omgångarna finns kvar på båda.')) void p.forget() }}>Koppla från</button>}
      </div>
      {scan && <ScanCode onClose={() => setScan(false)} onCode={async (t) => { await p.connect(t); setScan(false) }} />}
    </Part>
  )
}

export default function Settings({ theme, setTheme, data, showRules }: { theme: Theme; setTheme: (t: Theme) => void; data: DataStatus | null; showRules: () => void }) {
  const narrow = useNarrow(), d = device(), [version, setVersion] = useState(''), [names, setNames] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false)
  useEffect(() => { void d.version().then(setVersion) }, [d])
  const load = useCallback(() => void fetch('/api/stryktipset/names').then((r) => r.json()).then(setNames).catch(() => {}), [])
  useEffect(() => { load(); return onChanged(load) }, [load])
  const [status, setStatus] = useState<DataStatus | null>(null), now = status ?? data
  const fetchResults = async () => { setBusy(true); try { setStatus(await (await fetch('/api/data_status', { method: 'POST' })).json()) } finally { setBusy(false) } }
  return (
    <div className="g-page" style={{ maxWidth: 820, margin: '0 auto', padding: '24px clamp(12px, 3vw, 28px) 48px', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <h1 style={h1}>{narrow ? 'Mer' : 'Inställningar'}</h1>
      {narrow && <button style={{ ...btn, height: 48, fontSize: 14 }} onClick={showRules}>Så fungerar det</button>}
      {d.computer ? <Phones /> : <Computer />}
      <Part title="Utseende">
        <div style={row} role="group" aria-label="Utseende">
          {(['dark', 'light'] as const).map((t) => <button key={t} style={chip(theme === t)} aria-pressed={theme === t} onClick={() => setTheme(t)}>{t === 'dark' ? 'Mörkt' : 'Ljust'}</button>)}
        </div>
      </Part>
      <Part title="Resultaten">
        <p style={text}>{now?.max_date ? `Hämtade till och med ${dayMonth(now.max_date)}.` : 'Inga hämtade än.'} Appen hämtar de senaste själv när en omgång skapas eller uppdateras.</p>
        <div style={row}><button style={{ ...btn, opacity: busy ? 0.5 : 1 }} disabled={busy} onClick={fetchResults}>{busy ? 'Hämtar…' : 'Hämta nu'}</button></div>
      </Part>
      {Object.keys(names).length > 0 && (
        <Part title="Lagnamn du har valt">
          {Object.entries(names).map(([feed, team]) => (
            <div key={feed} style={{ ...row, justifyContent: 'space-between' }}>
              <span style={{ fontSize: 14 }}>{feed} = <b>{team}</b></span>
              <button style={btn} aria-label={`Ta bort ${feed}`} onClick={() => void fetch('/api/stryktipset/names', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: feed, team: null }) }).then(load)}>Ta bort</button>
            </div>
          ))}
        </Part>
      )}
      <Part title="Om appen">
        <p style={text}>{d.name}, version {version}. {d.computer ? 'Omgångarna ligger i mappen Gamba bland dina dokument.' : 'Omgångarna ligger i appen, och på datorn om den är kopplad.'}</p>
        {d.computer && <div style={row}><button style={btn} onClick={d.computer.openFolder}>Öppna mappen</button></div>}
        <p style={quiet}>Appen kommer inte från Svenska Spel och lämnar inte in några spel. Den räknar på chanser och utdelningar; det är uppskattningar, och de allra flesta omgångar förlorar man på. Matcher, folket och resultat kommer från Svenska Spel, äldre resultat från football-data.co.uk. Cupmatcher, mål, kort och matchstatistik kommer från ESPN.</p>
        <p style={quiet}>Åldersgräns 18 år. Känns spelandet inte bra: Stödlinjen, 020-819 100, stodlinjen.se.</p>
      </Part>
    </div>
  )
}
