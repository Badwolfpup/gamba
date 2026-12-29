import { useEffect, useState } from 'react'
import Stryktipset from './Stryktipset'
import Stats from './Stats'
import Rules from './Rules'
import Settings from './Settings'
import { device, onChanged, useBack, useNarrow, type Update } from './device'
import { T, btnPrimary, num, dayMonth, loadTheme, applyTheme, type Theme } from './theme'

type Page = 'stryktipset' | 'europatipset' | 'stats' | 'rules' | 'settings'
const PAGES: { id: Page; name: string; short: string }[] = [
  { id: 'stryktipset', name: 'Stryktipset', short: 'Stryktips' }, { id: 'europatipset', name: 'Europatipset', short: 'Europatips' },
  { id: 'stats', name: 'Statistik', short: 'Statistik' }, { id: 'rules', name: 'Så fungerar det', short: '' }, { id: 'settings', name: 'Inställningar', short: 'Mer' },
]
export type DataStatus = { max_date: string | null; age_days: number | null; refreshing: boolean }

export default function App() {
  const narrow = useNarrow(), [page, setPage] = useState<Page>('stryktipset'), [theme, setTheme] = useState<Theme>(loadTheme), [update, setUpdate] = useState<Update | null>(null)
  const [updating, setUpdating] = useState(false), [said, setSaid] = useState<string | null>(null), [data, setData] = useState<DataStatus | null>(null)
  const go = (p: Page) => { setPage(p); window.scrollTo({ top: 0 }) }
  useBack(page !== 'stryktipset', () => go(page === 'rules' && narrow ? 'settings' : 'stryktipset'))
  useEffect(() => { applyTheme(theme); device().setTheme(theme === 'dark') }, [theme])
  useEffect(() => device().onUpdate(setUpdate), [])
  useEffect(() => {
    const load = () => void fetch('/api/data_status').then((r) => r.json()).then(setData).catch(() => {})
    load()
    return onChanged(load)
  }, [page])

  const age = data?.age_days ?? null
  const stamp = data?.max_date && <span title={`Modellen har resultat till och med ${data.max_date}`} style={{ ...num, fontSize: 12, color: age! > 10 ? T.bad : age! > 4 ? T.amber : T.muted }}>Resultat till och med {dayMonth(data.max_date)}</span>
  const install = async () => { setUpdating(true); try { setSaid(await update!.go()) } catch (e) { setSaid(`Det gick inte: ${(e as Error).message}`) } finally { setUpdating(false) } }

  return (
    <div style={{ background: T.bg, color: T.text, fontFamily: T.fontBody, minHeight: '100vh' }}>
      {!narrow && (
        <nav className="g-top" aria-label="Sidor">
          <span style={{ fontFamily: T.fontHead, fontWeight: 700, fontSize: 16, marginRight: 14 }}>{device().name}</span>
          {PAGES.map((p) => <button key={p.id} className="g-tab" aria-current={page === p.id ? 'page' : undefined} onClick={() => go(p.id)}>{p.name}</button>)}
          <span className="g-drag" />
          {stamp}
        </nav>
      )}
      {update && (
        <div role="status" className="g-update">
          <span style={{ flex: '1 1 200px' }}>{said ?? update.label}</span>
          <button style={{ ...btnPrimary, opacity: updating ? 0.5 : 1 }} disabled={updating} onClick={install}>{updating ? 'Hämtar…' : update.button}</button>
        </div>
      )}
      <main className="g-main">
        {page === 'stryktipset' && <Stryktipset key="s" />}
        {page === 'europatipset' && <Stryktipset key="e" game="europatipset" />}
        {page === 'stats' && <Stats />}
        {page === 'rules' && <Rules />}
        {page === 'settings' && <Settings theme={theme} setTheme={setTheme} data={data} showRules={() => go('rules')} />}
      </main>
      {narrow && (
        <nav className="g-bottom" aria-label="Sidor">
          {PAGES.filter((p) => p.short).map((p) => <button key={p.id} aria-current={page === p.id || (p.id === 'settings' && page === 'rules') ? 'page' : undefined} onClick={() => go(p.id)}>{p.short}</button>)}
        </nav>
      )}
    </div>
  )
}
