// The statistics behind a match, over the whole window: the league table, both teams' recent matches and their meetings.
// Opened by pressing the teams of a match, in the round, the Live view, the editor and the next round's dialog.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Detail } from '../core/espn'
import type { MatchStats as Stats, Recent, TeamStats } from '../core/matchstats'
import { isoOf, outcome, tableOf, type Outcome, type Where } from '../core/table'
import { useBack, useNarrow } from './device'
import { T, btn, card, dayMonth, h2, num } from './theme'

export type Chosen = { match_idx: number; home: string; away: string; league: string | null; kickoff_utc: string | null }
const API = '/api/stryktipset/stats', CUPS_KEY = 'gamba-cupmatcher', LAST = 10, FEW = 5, MEETINGS = 5
const SIGN: Record<Outcome, [string, string]> = { V: ['✓', 'vinst'], O: ['–', 'oavgjort'], F: ['✕', 'förlust'] }
const clock = new Intl.DateTimeFormat('sv-SE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Stockholm' })
const today = Math.floor((Date.now() - Date.UTC(2020, 0, 1)) / 86_400_000)
/** "30 dec", with the year when it was long ago. */
const when = (day: number, year = today - day > 200) => { const iso = isoOf(day); return dayMonth(iso) + (year ? ` ${iso.slice(0, 4)}` : '') }
const score = (m: { hg: number; ag: number }) => `${m.hg}–${m.ag}`
const ask = async <X,>(url: string): Promise<X> => { const r = await fetch(url), b = await r.json(); if (!r.ok) throw new Error(b.detail ?? String(r.status)); return b as X }

/** The teams of a match as the way in to its statistics. */
export function MatchLink({ onOpen, children }: { onOpen: () => void; children: React.ReactNode }) {
  return <button className="g-match" title="Visa tabell, form och senaste matcher" onClick={(e) => { e.stopPropagation(); onOpen() }}>{children}</button>
}

function Mark({ o, tip }: { o: Outcome; tip?: string }) {
  return <span className={`g-mark g-${o}`} title={tip} role="img" aria-label={tip ? `${SIGN[o][1]}, ${tip}` : SIGN[o][1]}>{SIGN[o][0]}</span>
}
function Choice({ value, onChange, of }: { value: Where; onChange: (w: Where) => void; of: string }) {
  return (
    <div className="g-seg" role="group" aria-label={`${of}: vilka matcher`}>
      {(['alla', 'hemma', 'borta'] as const).map((w) => <button key={w} aria-pressed={value === w} onClick={() => onChange(w)}>{w[0].toUpperCase() + w.slice(1)}</button>)}
    </div>
  )
}
const RedCard = ({ tip }: { tip?: string }) => <span className="g-redcard" title={tip} role="img" aria-label="rött kort" />

function LeagueTable({ stats, teams }: { stats: Stats; teams: string[] }) {
  const [where, setWhere] = useState<Where>('alla'), [at, setAt] = useState(0), l = stats.leagues[Math.min(at, stats.leagues.length - 1)]
  const rows = tableOf(l.lines, where, l.deducted), docked = rows.filter((r) => r.deducted)
  return (
    <section className="g-box g-table" style={card}>
      <div className="g-boxhead">
        <h2 style={h2}>{l.league.replace(/^[A-Z]+-/, '')} <span style={{ color: T.muted, fontSize: 13, fontWeight: 500 }}>{l.season}</span></h2>
        {stats.leagues.length > 1 && stats.leagues.map((x, i) => <button key={x.league} className="g-tab" aria-current={i === at ? 'page' : undefined} onClick={() => setAt(i)}>{x.league.replace(/^[A-Z]+-/, '')}</button>)}
        <Choice value={where} onChange={setWhere} of="Tabellen" />
      </div>
      <table style={num}>
        <thead><tr><th>#</th><th>Lag</th><th title="Spelade">S</th><th title="Vunna">V</th><th title="Oavgjorda">O</th><th title="Förlorade">F</th><th title="Gjorda mål">GM</th><th title="Insläppta mål">IM</th><th className="g-wide" title="Målskillnad">+/−</th><th title="Poäng">P</th><th>Senaste</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.team} className={teams.includes(r.team) ? 'g-mine' : undefined}>
              <td style={{ color: T.muted }}>{i + 1}</td><td title={r.team}>{r.team}</td><td>{r.played}</td><td>{r.V}</td><td>{r.O}</td><td>{r.F}</td><td>{r.scored}</td><td>{r.conceded}</td>
              <td className="g-wide">{r.scored > r.conceded ? '+' : ''}{r.scored - r.conceded}</td>
              <td title={r.deducted ? `${r.deducted} poängs avdrag` : undefined}><b>{r.points}</b>{r.deducted ? '*' : ''}</td>
              <td><span className="g-marks">{r.last.slice(0, LAST).map(({ line: [d, h, a, x, y], outcome: o }) => <Mark key={`${d}${h}`} o={o} tip={`${when(d)}: ${h} – ${a} ${x}–${y}`} />)}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
      {docked.length > 0 && <p className="g-note">* {docked.map((r) => `${r.team} har ${r.deducted} poängs avdrag`).join(', ')}.</p>}
      {l.split && <p className="g-note">Ligan är uppdelad i grupper inför de sista omgångarna. Här räknas alla matcher ihop, så placeringarna kan skilja sig från den officiella tabellen.</p>}
    </section>
  )
}

const sv = (n: number) => String(n).replace('.', ',')
function What({ m, d, error }: { m: Recent; d?: Detail; error?: string }) {
  const stats = [...(m.xg ? [{ name: 'xG', home: m.xg[0], away: m.xg[1] }] : []), ...(d?.stats.length ? d.stats : m.counted)], red = d?.events.some((e) => e.kind === 'red')
  return (
    <div className="g-what">
      <div className="g-events">
        <b>{m.home}</b><span /><b>{m.away}</b>
        {d?.events.map((e, i) => {
          const text = <span>{e.kind === 'red' ? <RedCard /> : <span aria-hidden="true" className="g-ball" />}{e.who || (e.kind === 'red' ? 'Okänd' : 'Mål')}{{ goal: '', own: ' (självmål)', penalty: ' (straff)', red: ', rött kort' }[e.kind]}</span>
          return [e.side === 'h' ? text : <span key={`h${i}`} />, <span key={`m${i}`}>{e.minute}{e.minute && '’'}</span>, e.side === 'a' ? text : <span key={`a${i}`} />].map((x, k) => <div key={`${i}-${k}`}>{x}</div>)
        })}
      </div>
      {d && !d.events.length && <p className="g-note">{m.hg + m.ag ? 'Målen finns inte med för den här matchen.' : 'Inga mål och inga röda kort.'}</p>}
      {d && !red && !!m.reds && <p className="g-note">Källorna är oense: football-data har rött kort i matchen, ESPN inte.</p>}
      {!d && <p className="g-note">{error ?? (m.id ? 'Hämtar…' : 'Målskyttar och minuter finns inte för den här matchen.')}</p>}
      {stats.map((s) => {
        const all = s.home + s.away || 1
        return (
          <div key={s.name} className="g-stat">
            <b>{sv(s.home)}</b><span>{s.name}</span><b>{sv(s.away)}</b>
            <i style={{ gridTemplateColumns: s.home + s.away ? `${s.home / all}fr ${s.away / all}fr` : '1fr 1fr' }}><i className={s.home > s.away ? 'g-more' : ''} /><i className={s.away > s.home ? 'g-more' : ''} /></i>
          </div>
        )
      })}
      {(d || !m.id) && !stats.length && <p className="g-note">Ingen statistik finns för den här matchen.</p>}
    </div>
  )
}

/** What happened in the matches of the list, fetched once each. */
function useDetails(list: Recent[]) {
  const [got, setGot] = useState<Record<string, Detail | string>>({}), asked = useRef(new Set<string>())
  const want = list.filter((m) => m.id).map((m) => `${m.slug}&id=${m.id}`).join(' ')
  useEffect(() => {
    const queue = want.split(' ').filter((k) => k && !asked.current.has(k))
    queue.forEach((k) => asked.current.add(k))
    const next = async () => { for (let k = queue.shift(); k; k = queue.shift()) { const key = k; await ask<Detail>(`${API}/match?slug=${key}`).then((d) => setGot((g) => ({ ...g, [key]: d })), (e: Error) => { asked.current.delete(key); setGot((g) => ({ ...g, [key]: e.message })) }) } }
    for (let i = 0; i < 4; i++) void next()
  }, [want])
  return (m: Recent): { d?: Detail; error?: string } => { const x = m.id ? got[`${m.slug}&id=${m.id}`] : undefined; return typeof x === 'string' ? { error: x } : { d: x } }
}

function Row({ m, team, o, detail, open, onOpen, year }: { m: Recent; team: string | null; o: Outcome | null; detail: { d?: Detail; error?: string }; open: boolean; onOpen: () => void; year?: boolean }) {
  const red = detail.d ? detail.d.events.some((e) => e.kind === 'red') : !!m.reds, name = (t: string, won: boolean) => ((team ? t === team : won) ? <b>{t}</b> : t)
  return (
    <div className="g-recent">
      <button aria-expanded={open} onClick={onOpen}>
        <span style={{ ...num, color: T.muted }} className={year ? 'g-year' : undefined}>{when(m.day, year)}</span>
        {o && <Mark o={o} />}
        <span className="g-teams">{name(m.home, m.hg > m.ag)} – {name(m.away, m.ag > m.hg)}{red && <RedCard tip="Rött kort i matchen" />}{m.cup && <small>{m.cup}</small>}</span>
        <span style={num}><b>{score(m)}</b>{m.after && <small> {m.after}</small>}</span>
        <span aria-hidden="true" style={{ color: T.muted }}>{open ? '▴' : '▾'}</span>
      </button>
      {open && <What m={m} {...detail} />}
    </div>
  )
}

function Team({ t, cups }: { t: TeamStats; cups: boolean }) {
  const [where, setWhere] = useState<Where>('alla'), [more, setMore] = useState(false), [open, setOpen] = useState<string[]>([])
  const list = t.matches.filter((m) => (cups || !m.cup) && (where === 'alla' || m.at === where)).slice(0, LAST), shown = list.slice(0, more ? LAST : FEW), key = (m: Recent) => `${m.day}${m.home}`
  // the opened ones, and the cup matches in sight: nothing else tells of their red cards
  const detail = useDetails(shown.filter((m) => open.includes(key(m)) || (m.cup && m.reds === null)))
  const of = (m: TeamStats['matches'][number]) => (m.at === 'hemma' ? outcome(m.hg, m.ag) : outcome(m.ag, m.hg))
  return (
    <section className="g-box" style={card}>
      <div className="g-boxhead"><h2 style={h2}>{t.name}</h2><Choice value={where} onChange={setWhere} of={t.name} /></div>
      {!t.found ? <p className="g-note">Laget finns inte i de ligor appen har statistik för.</p> : !list.length ? <p className="g-note">Inga matcher att visa.</p> : (
        <>
          <div className="g-strip"><span className="g-marks">{list.map((m) => <Mark key={key(m)} o={of(m)} tip={`${when(m.day)}: ${m.home} – ${m.away} ${score(m)}${m.cup ? ` (${m.cup})` : ''}`} />)}</span><span>senaste till vänster</span></div>
          {shown.map((m) => <Row key={key(m)} m={m} team={m.at === 'hemma' ? m.home : m.away} o={of(m)} detail={detail(m)} open={open.includes(key(m))} onOpen={() => setOpen((x) => (x.includes(key(m)) ? x.filter((k) => k !== key(m)) : [...x, key(m)]))} />)}
          {list.length > FEW && <button style={{ ...btn, width: '100%', marginTop: 10 }} onClick={() => setMore(!more)}>{more ? `Visa bara ${FEW}` : `Visa ${list.length} matcher`}</button>}
        </>
      )}
    </section>
  )
}

function Meetings({ list, cups }: { list: Recent[]; cups: boolean }) {
  const [open, setOpen] = useState<string | null>(null), shown = list.filter((m) => cups || !m.cup).slice(0, MEETINGS), detail = useDetails(shown.filter((m) => `${m.day}` === open))
  return (
    <section className="g-box g-meetings" style={card}>
      <div className="g-boxhead"><h2 style={h2}>Senaste inbördes möten</h2></div>
      {shown.map((m) => <Row key={m.day} m={m} team={null} o={null} year detail={detail(m)} open={open === `${m.day}`} onOpen={() => setOpen(open === `${m.day}` ? null : `${m.day}`)} />)}
      {!shown.length && <p className="g-note">Lagen har inte mötts de senaste säsongerna.</p>}
    </section>
  )
}

export function MatchStats({ matches, at, onMove, onClose }: { matches: Chosen[]; at: number; onMove: (match_idx: number) => void; onClose: () => void }) {
  const k = matches.findIndex((x) => x.match_idx === at), m = matches[k], narrow = useNarrow()
  const [got, setGot] = useState<{ key: string; stats?: Stats; error?: string } | null>(null), [again, setAgain] = useState(0), box = useRef<HTMLDivElement>(null)
  const [cups, setCups] = useState(() => { try { return localStorage.getItem(CUPS_KEY) !== 'nej' } catch { return true } })
  const url = `${API}?${new URLSearchParams({ league: m.league ?? '', home: m.home, away: m.away })}`, key = `${url}#${again}`, now = got?.key === key ? got : null
  useBack(true, onClose)
  useEffect(() => {
    let here = true
    ask<Stats>(url).then((stats) => { if (here) setGot({ key, stats }) }, (e: Error) => { if (here) setGot({ key, error: e.message }) })
    return () => { here = false }
  }, [url, key])
  // the keyboard is the page's own while it is open, and goes back to where it was
  useEffect(() => { const before = document.activeElement as HTMLElement | null; box.current?.focus(); return () => before?.focus?.() }, [])
  useEffect(() => { box.current?.scrollTo({ top: 0 }) }, [at])
  const move = (by: number) => { const to = matches[k + by]; if (to) onMove(to.match_idx) }
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose() }
    if (e.key === 'ArrowLeft') move(-1)
    if (e.key === 'ArrowRight') move(1)
  }
  const s = now?.stats
  return createPortal(
    <div ref={box} className="g-over" role="dialog" aria-modal="true" aria-label={`Statistik: ${m.home} – ${m.away}`} tabIndex={-1} onKeyDown={keys}>
      <div className="g-overhead">
        <button onClick={onClose} style={btn} aria-label="Tillbaka">←{narrow ? '' : ' Tillbaka'}</button>
        <div className="g-overtitle">
          <h1>{m.home} – {m.away}</h1>
          <span>Match {m.match_idx}{m.league ? ` · ${m.league.replace(/^[A-Z]+-/, '')}` : ''}{m.kickoff_utc ? ` · ${clock.format(new Date(m.kickoff_utc))}` : ''}</span>
        </div>
        <label><input type="checkbox" checked={cups} onChange={(e) => { setCups(e.target.checked); try { localStorage.setItem(CUPS_KEY, e.target.checked ? 'ja' : 'nej') } catch { /* this time only */ } }} />Visa cupmatcher</label>
        <span className="g-step">
          <button onClick={() => move(-1)} disabled={k <= 0} style={btn} aria-label="Förra matchen">‹{narrow ? '' : ' Förra'}</button>
          <button onClick={() => move(1)} disabled={k >= matches.length - 1} style={btn} aria-label="Nästa match">{narrow ? '' : 'Nästa '}›</button>
        </span>
      </div>
      {!now && <p role="status" className="g-note">Hämtar statistiken…</p>}
      {now?.error && <p role="alert" className="g-note">{now.error} <button style={{ ...btn, marginLeft: 8 }} onClick={() => setAgain(again + 1)}>Försök igen</button></p>}
      {s && (
        <>
          {!s.espn && <p role="status" className="g-note">ESPN svarar inte just nu. Cupmatcher, händelser och de senaste dagarnas resultat kan saknas.</p>}
          <div className="g-grid" key={key}>
            <LeagueTable stats={s} teams={s.teams.map((t) => t.name)} />
            <Team t={s.teams[0]} cups={cups} />
            <Team t={s.teams[1]} cups={cups} />
            <Meetings list={s.meetings} cups={cups} />
          </div>
        </>
      )}
    </div>, document.body)
}
