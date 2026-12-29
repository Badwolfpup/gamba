import { useEffect, useState } from 'react';
import { onChanged } from './device';
import type React from 'react';
import { T, HEAT, card, label, num, h1, h2, btn, chip, sek, kShortSv, dayMonth } from './theme';

type Game = 'stryktipset' | 'europatipset';
type Kind = 'normal' | 'special';

interface SysCoupon { coupon_date: string; name: string; best_hit: number; cost: number; winnings: number }
interface System {
  key: string; n_scored: number; cost: number; winnings: number; net: number;
  hits: Record<string, number>; coupons: SysCoupon[] | null;
}
interface Coupon {
  coupon_date: string; key: string; name: string; best_hit: number; cost: number; winnings: number;
  dividend_13: number | null;
}
interface Summary {
  totals: { cost: number; winnings: number; net: number; n_scored: number };
  weeks: { normal: number; special: number };
  special_min: number;
  systems: System[];
  coupons: Coupon[];
}

const GENERATED = ['m7h', 'u200', 'u500', 'u1000', 'p200', 'p500', 'p1000'];
const TIERS = ['13', '12', '11', '10'];
const SHOW_MY = 7;

// signed kronor with a real minus sign
const kr = (v: number) => (v < 0 ? `−${sek(-v)}` : sek(v));
const plain = (v: number) => (v < 0 ? '−' : '') + Math.round(Math.abs(v)).toLocaleString('sv-SE').replace(/ /g, ' ');
const dec1 = (v: number) => v.toFixed(1).replace('.', ',');
const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} och ${xs[xs.length - 1]}`);
const heatOf = (h: number | undefined) => (h == null ? HEAT.none : h >= 10 ? HEAT.paid : h <= 6 ? HEAT.low : HEAT[h]);
const winRows = (hits: Record<string, number>) =>
  TIERS.filter(t => (hits[t] ?? 0) > 0).map(t => `${hits[t]} × ${t}`).join(', ');

const tile = (title: string, value: string, sub: string, color?: string) => (
  <div style={{ ...card, borderRadius: 10, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 4 }}>
    <span style={label}>{title}</span>
    <span style={{ ...num, fontFamily: T.fontHead, fontSize: 28, fontWeight: 600, color: color ?? T.text }}>{value}</span>
    <span style={{ fontSize: 12, color: T.muted }}>{sub}</span>
  </div>
);

export default function Stats() {
  const [game, setGame] = useState<Game>('stryktipset');
  const [kind, setKind] = useState<Kind>('normal');
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [changed, setChanged] = useState(0);
  useEffect(() => onChanged(() => setChanged(n => n + 1)), []);

  useEffect(() => {
    let live = true;
    setError(null);
    fetch(`/api/stryktipset/summary?game=${game}&kind=${kind}`)
      .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(d => { if (live) setData(d); })
      .catch(() => { if (live) setError('Kunde inte hämta statistiken. Försök igen om en stund.'); });
    return () => { live = false; };
  }, [game, kind, changed]);
  useEffect(() => { setData(null); setShowAll(false); }, [game, kind]);

  const header = (
    <header style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-end', justifyContent: 'space-between' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={label}>Statistik</span>
        <h1 style={h1}>Hur nära kommer systemen?</h1>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {(['stryktipset', 'europatipset'] as Game[]).map(g => (
          <button key={g} aria-pressed={game === g} onClick={() => setGame(g)} style={chip(game === g)}>
            {g === 'stryktipset' ? 'Stryktipset' : 'Europatipset'}
          </button>
        ))}
        <span style={{ width: 12 }} />
        {(['normal', 'special'] as Kind[]).map(k => {
          const n = data?.weeks[k];
          const tip = `Specialomgång: ${data?.special_min ?? 3} eller fler cup- eller landskamper på kupongen.`;
          return (
            <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)} title={tip} style={chip(kind === k)}>
              {k === 'normal' ? 'Vanliga omgångar' : 'Specialomgångar'}{n != null ? ` · ${n}` : ''}
            </button>
          );
        })}
      </div>
    </header>
  );

  const shell = (body: React.ReactNode) => (
    <div className="g-page" style={{ maxWidth: 1304, margin: '0 auto', padding: '24px clamp(12px, 3vw, 28px) 48px', display: 'flex', flexDirection: 'column', gap: 20 }}>
      {header}
      {body}
    </div>
  );
  const note = (text: string, color: string = T.muted) => (
    <div style={{ ...card, padding: 18, color, fontSize: 14 }} role={color === T.bad ? 'alert' : undefined}>{text}</div>
  );

  if (error) return shell(note(error, T.bad));
  if (!data) return shell(note('Laddar…'));
  if (data.totals.n_scored === 0) return shell(note('Inga rättade omgångar än.'));

  const { totals, coupons } = data;
  const sys = (k: string) => data.systems.find(s => s.key === k);
  const rounds = [...new Set(coupons.map(c => c.coupon_date))].sort();

  // best row so far
  const bestHit = Math.max(...coupons.map(c => c.best_hit));
  const top = coupons.filter(c => c.best_hit === bestHit);
  const topDates = [...new Set(top.map(c => c.coupon_date))].sort();
  const topNames = [...new Set(top.map(c => (c.key === 'custom' ? c.name : c.key)))];
  const topSub = `${list(topNames.slice(0, 3))}${topNames.length > 3 ? ' m.fl.' : ''}, ${
    topDates.length === 1 ? dayMonth(topDates[0]) : `senast ${dayMonth(topDates[topDates.length - 1])}`}`;

  // winning rows per tier over all systems
  const hitsAll: Record<string, number> = {};
  for (const t of TIERS) hitsAll[t] = data.systems.reduce((a, s) => a + (s.hits[t] ?? 0), 0);
  const wonSub = TIERS.filter(t => hitsAll[t] > 0).map(t => `${hitsAll[t]} ${hitsAll[t] === 1 ? 'rad' : 'rader'} med ${t} rätt`);
  const nothingBig = !['13', '12', '11'].some(t => hitsAll[t] > 0);
  const bestTier = TIERS.find(t => hitsAll[t] > 0);
  const nettoSub = nothingBig ? 'ingen 13, 12 eller 11 än' : `bäst: ${hitsAll[bestTier!]} × ${bestTier} rätt`;

  // heat grid: generated systems, best average first
  const dividend = new Map<string, number | null>();
  for (const c of coupons) {
    if (!dividend.has(c.coupon_date) || (!dividend.get(c.coupon_date) && c.dividend_13)) dividend.set(c.coupon_date, c.dividend_13);
  }
  const heatRows = data.systems.filter(s => s.key !== 'custom').map(s => {
    const byDate = new Map<string, number>();
    for (const c of coupons) if (c.key === s.key) byDate.set(c.coupon_date, Math.max(byDate.get(c.coupon_date) ?? 0, c.best_hit));
    const vals = [...byDate.values()];
    return { key: s.key, byDate, avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : -1 };
  }).filter(x => x.avg >= 0).sort((a, b) => b.avg - a.avg);
  const grid: React.CSSProperties = {
    display: 'grid', gridTemplateColumns: `72px repeat(${rounds.length}, minmax(44px, 1fr)) 64px`, gap: 4, alignItems: 'center',
  };
  const cell = (h: number | undefined, title: string, k: string): React.ReactNode => {
    const hc = heatOf(h);
    const paid = h != null && h >= 10;
    return (
      <span key={k} title={title} style={{
        ...num, height: 38, borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 14, fontWeight: paid ? 700 : 600, background: hc.bg, color: hc.fg,
        ...(paid ? { outline: `2px solid ${T.text}`, outlineOffset: 1 } : {}),
      }}>{h ?? '–'}</span>
    );
  };
  const swatch = (h: number): React.ReactNode => (
    <span style={{ width: 26, height: 20, borderRadius: 6, background: heatOf(h).bg }} />
  );

  // money table
  const tr: React.CSSProperties = {
    display: 'grid', gridTemplateColumns: 'minmax(0,1.4fr) 70px 84px 70px 90px 84px 60px', gap: 12,
    alignItems: 'center', padding: '10px 16px', borderTop: `1px solid ${T.line}`, fontSize: 13,
  };
  const r: React.CSSProperties = { ...num, textAlign: 'right' };
  const moneyRows = [...GENERATED.filter(k => sys(k)), ...(sys('custom') ? ['custom'] : [])].map(k => {
    const s = sys(k)!;
    const own = coupons.filter(c => c.key === k);
    const isCustom = k === 'custom';
    return {
      k, s, isCustom, count: own.length,
      rounds: isCustom ? new Set(own.map(c => c.coupon_date)).size : s.n_scored,
      best: own.length ? Math.max(...own.map(c => c.best_hit)) : null,
    };
  });

  const mine = (sys('custom')?.coupons ?? []).slice().sort((a, b) => b.coupon_date.localeCompare(a.coupon_date));
  const my: React.CSSProperties = {
    display: 'grid', gridTemplateColumns: '64px minmax(0,1fr) 64px 48px', gap: 10, padding: '9px 16px',
    borderTop: `1px solid ${T.line}`, fontSize: 13,
  };
  const scroll: React.CSSProperties = { overflowX: 'auto' };

  return shell(<>
    <div className="g-tiles" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 45%), 1fr))', gap: 12 }}>
      {tile('Rättade omgångar', String(rounds.length), `${dayMonth(rounds[0])} – ${dayMonth(rounds[rounds.length - 1])}`)}
      {tile('Bästa rad hittills', `${bestHit} rätt`, topSub)}
      {tile('Insats på papper', sek(totals.cost), `${coupons.length} kuponger`)}
      {tile('Vunnet', sek(totals.winnings), wonSub.length ? wonSub.join(', ') : 'inga vinstrader')}
      {tile('Netto', kr(totals.net), nettoSub, totals.net < 0 ? T.bad : totals.net > 0 ? T.good : T.text)}
    </div>

    <section style={{ ...card, padding: '18px 18px 16px', display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'baseline', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h2 style={h2}>Bästa rad per system och omgång</h2>
          <span style={{ fontSize: 13, color: T.muted }}>Antal rätt på varje systems bästa rad. Starkare färg = närmare. Ram = utdelning (10 rätt eller fler).</span>
        </div>
        <div style={{ display: 'flex', gap: 4, alignItems: 'center', fontSize: 12, color: T.muted }}>
          <span>≤6</span>{swatch(6)}{swatch(7)}{swatch(8)}{swatch(9)}{swatch(10)}<span>10+</span>
        </div>
      </div>
      <div style={scroll}>
        <div style={{ minWidth: 72 + 64 + rounds.length * 48 + 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ ...grid, ...label }}>
            <span />
            {rounds.map(d => <span key={d} style={{ textAlign: 'center' }}>{dayMonth(d)}</span>)}
            <span style={{ textAlign: 'right' }}>Snitt</span>
          </div>
          {heatRows.map(row => (
            <div key={row.key} style={grid}>
              <b style={{ fontSize: 13 }}>{row.key}</b>
              {rounds.map(d => {
                const h = row.byDate.get(d);
                return cell(h, h == null ? `${row.key}, ${dayMonth(d)}: ingen kupong` : `${row.key}, ${dayMonth(d)}: bästa rad ${h} rätt`, d);
              })}
              <span style={{ ...num, textAlign: 'right', fontWeight: 600 }}>{dec1(row.avg)}</span>
            </div>
          ))}
          <div style={{ ...grid, marginTop: 8, paddingTop: 10, borderTop: `1px solid ${T.line}`, fontSize: 12, color: T.muted }}>
            <span style={label}>13 rätt gav</span>
            {rounds.map(d => {
              const v = dividend.get(d);
              return <span key={d} style={{ ...num, textAlign: 'center' }}>{v ? kShortSv(v) : 'ingen vinnare'}</span>;
            })}
            <span />
          </div>
        </div>
      </div>
      <p style={{ margin: 0, fontSize: 12, color: T.muted, lineHeight: 1.5 }}>
        Sorterat efter snitt. Nedersta raden visar hur svår omgången var: hög utdelning på 13 rätt betyder att få hade den. Ett streck betyder att systemet inte fanns den omgången.
      </p>
    </section>

    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start' }}>
      <section style={{ ...card, flex: '999 1 640px', minWidth: 0, overflow: 'hidden' }}>
        <h2 style={{ ...h2, padding: '16px 16px 10px' }}>Pengar per system</h2>
        <div style={scroll}>
          <div style={{ minWidth: 600 }}>
            <div style={{ ...tr, ...label, borderTop: 'none', paddingTop: 4, paddingBottom: 6 }}>
              <span>System</span><span style={r}>Omgångar</span><span style={r}>Insats</span><span style={r}>Vunnet</span>
              <span style={r}>Netto</span><span style={r}>Vinstrader</span><span style={r}>Bäst</span>
            </div>
            {moneyRows.map(({ k, s, isCustom, count, rounds: n, best }) => {
              const wr = winRows(s.hits);
              return (
                <div key={k} style={tr}>
                  <span>
                    <b>{isCustom ? 'Mina system' : k}</b>{' '}
                    <span style={{ color: T.muted }}>{isCustom ? `${count} kuponger` : k === 'm7h' ? '6 spikar + 7 halva' : ''}</span>
                  </span>
                  <span style={r}>{n}</span>
                  <span style={r}>{plain(s.cost)}</span>
                  <span style={{ ...r, color: s.winnings > 0 ? T.good : T.muted, fontWeight: s.winnings > 0 ? 600 : 400 }}>{plain(s.winnings)}</span>
                  <span style={r}>{plain(s.net)}</span>
                  <span style={{ ...r, color: wr ? T.text : T.muted }}>{wr || '0'}</span>
                  <span style={r}>{best ?? '–'}</span>
                </div>
              );
            })}
            <div style={{ ...tr, fontWeight: 700, borderTop: `2px solid ${T.lineStrong}` }}>
              <span>Alla</span>
              <span style={r}>{rounds.length}</span>
              <span style={r}>{plain(totals.cost)}</span>
              <span style={r}>{plain(totals.winnings)}</span>
              <span style={{ ...r, color: totals.net < 0 ? T.bad : totals.net > 0 ? T.good : T.text }}>{plain(totals.net)}</span>
              <span style={r}>{winRows(hitsAll) || '0'}</span>
              <span style={r}>{bestHit}</span>
            </div>
          </div>
        </div>
        <p style={{ margin: 0, padding: '12px 16px 14px', fontSize: 12, color: T.muted, borderTop: `1px solid ${T.line}`, lineHeight: 1.5 }}>
          Belopp i kronor. ROI visas inte: med få omgångar och ingen större vinst säger den ingenting.
        </p>
      </section>

      {mine.length > 0 && (
        <section style={{ ...card, flex: '1 1 360px', minWidth: 0, overflow: 'hidden' }}>
          <h2 style={{ ...h2, padding: '16px 16px 10px' }}>Mina system</h2>
          <div style={scroll}>
            <div style={{ minWidth: 300 }}>
              <div style={{ ...my, ...label, borderTop: 'none', paddingTop: 4, paddingBottom: 6 }}>
                <span>Omgång</span><span>System</span><span style={{ textAlign: 'right' }}>Insats</span><span style={{ textAlign: 'right' }}>Bäst</span>
              </div>
              {(showAll ? mine : mine.slice(0, SHOW_MY)).map((c, i) => (
                <div key={`${c.coupon_date}-${c.name}-${i}`} style={my}>
                  <span style={{ ...num, color: T.muted }}>{dayMonth(c.coupon_date)}</span>
                  <span>
                    <b>{c.name}</b>
                    {c.winnings > 0 && <span style={{ ...num, color: T.good, fontWeight: 600 }}> +{plain(c.winnings)} kr</span>}
                  </span>
                  <span style={r}>{plain(c.cost)}</span>
                  <span style={r}>{c.best_hit}</span>
                </div>
              ))}
            </div>
          </div>
          {mine.length > SHOW_MY && (
            <div style={{ padding: '12px 16px 14px', borderTop: `1px solid ${T.line}` }}>
              <button style={btn} aria-expanded={showAll} onClick={() => setShowAll(v => !v)}>
                {showAll ? 'Visa färre' : `Visa alla ${mine.length}`}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  </>);
}
