// Design tokens and shared styles of the 2026-11 redesign (the mock-up: "Gamba – ny design").
// Dark ground, one blue accent, amber for "played / attention"; green and red only for
// won / lost and hit / miss, always next to a word or number so colour is never the only signal.
// UI text is Swedish (user decision 2026-11-23); code and comments stay English.
import type React from 'react';

// The colours are CSS variables (index.css: dark on :root, light on :root[data-theme="light"];
// the nav's Mörkt / Ljust button switches, 2026-11-23), so never append an alpha suffix to a
// token or parse one as a hex colour: use the *Tint tokens.
export const T = {
  bg: 'var(--g-bg)',                  // page ground
  surface: 'var(--g-surface)',        // cards, panels
  inset: 'var(--g-inset)',            // a box inside a card
  line: 'var(--g-line)',              // hairlines between rows
  lineStrong: 'var(--g-line-strong)', // button outlines, totals
  text: 'var(--g-text)',
  muted: 'var(--g-muted)',            // secondary text (4.5:1 on bg and surface)
  faint: 'var(--g-faint)',            // an unset sign, a missing value: never for text that must be read
  accent: 'var(--g-accent)',          // selection, primary button, links
  accentBg: 'var(--g-accent-bg)',     // the selected tab, a notice
  row: 'var(--g-row)',                // the marked row of a table or list; its element has the class g-picked or g-mine
  onAccent: 'var(--g-on-accent)',     // text on an accent / amber fill
  sign: 'var(--g-sign)',              // a covered sign chip
  signOff: 'var(--g-sign-off)',       // an uncovered sign chip
  uBar: 'var(--g-u-bar)',             // the bar under a U-sign: white on dark, dark on light
  amber: 'var(--g-amber)',            // played / locked / attention
  amberTint: 'var(--g-amber-tint)',   // a flagged row
  good: 'var(--g-good)',
  bad: 'var(--g-bad)',
  badTint: 'var(--g-bad-tint)',       // a lost match
  ink: '#0e1116',                     // dark text on a light group colour: the same in both themes
  radius: 12,
  fontBody: "'Inter Variable', system-ui, 'Segoe UI', sans-serif",
  fontHead: "'Space Grotesk Variable', 'Inter Variable', system-ui, sans-serif",
} as const;

// best-row heat scale (Stats): lighter = closer; 10+ = paid
// (dark theme: lighter = closer; light theme: darker = closer; "stronger colour" in both)
const heat = (k: string) => ({ bg: `var(--g-heat-${k})`, fg: `var(--g-heat-${k}-fg)` });
export const HEAT: Record<string, { bg: string; fg: string }> = {
  none: { bg: 'transparent', fg: T.faint },
  low: heat('low'),       // 6 or fewer
  7: heat('7'),
  8: heat('8'),
  9: heat('9'),
  paid: heat('paid'),     // 10 or more
};

// the user's theme choice (remembered in this browser; dark unless chosen otherwise)
export type Theme = 'dark' | 'light';
export const loadTheme = (): Theme => {
  try { return localStorage.getItem('gamba-theme') === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
};
export const applyTheme = (t: Theme) => {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('gamba-theme', t); } catch { /* private window: the choice lasts until reload */ }
};

export const card: React.CSSProperties = { background: T.surface, borderRadius: T.radius };

// small upper-case label above a value / a column head
export const label: React.CSSProperties = {
  fontSize: 11, letterSpacing: '.06em', textTransform: 'uppercase', color: T.muted, fontWeight: 600,
};

export const num: React.CSSProperties = { fontVariantNumeric: 'tabular-nums' };

export const h1: React.CSSProperties = { margin: 0, fontFamily: T.fontHead, fontSize: 32, fontWeight: 700 };
export const h2: React.CSSProperties = { margin: 0, fontFamily: T.fontHead, fontSize: 18, fontWeight: 600 };

// outline button (secondary), filled button (the one primary action), tab / chip (selectable)
export const btn: React.CSSProperties = {
  height: 36, padding: '0 12px', borderRadius: 7, border: `1px solid ${T.lineStrong}`, background: 'transparent',
  color: T.text, font: `600 12px ${T.fontBody}`, cursor: 'pointer', whiteSpace: 'nowrap',
};
export const btnPrimary: React.CSSProperties = { ...btn, border: 'none', background: T.accent, color: T.onAccent, fontWeight: 700 };
export const chip = (on: boolean): React.CSSProperties => ({
  height: 40, padding: '0 14px', borderRadius: 8, border: `1px solid ${on ? T.accent : T.line}`,
  background: on ? T.accentBg : T.surface, color: on ? T.text : T.muted, font: `600 13px ${T.fontBody}`, cursor: 'pointer',
  whiteSpace: 'nowrap',
});

// Swedish number formats: "33 608 kr", "0,31 %"
export const sek = (v: number | null | undefined, dash = '–'): string =>
  v == null ? dash : `${Math.round(v).toLocaleString('sv-SE').replace(/ /g, ' ')} kr`;
export const pctSv = (v: number | null | undefined, digits = 0): string =>
  v == null ? '–' : `${(v * 100).toFixed(digits).replace('.', ',')} %`;
// short money for tight columns: 12k, 1,4 M
export const kShortSv = (v: number | null | undefined): string => {
  if (v == null) return '–';
  if (v >= 1e6) return `${(v / 1e6).toFixed(1).replace('.', ',')} M`;
  if (v >= 1000) return `${Math.round(v / 1000)}k`;
  return String(Math.round(v));
};
// "21 nov" from an ISO date
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
export const dayMonth = (iso: string): string => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
