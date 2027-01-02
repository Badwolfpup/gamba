import { useEffect, useLayoutEffect, useMemo, useState, useCallback, useRef, useId } from 'react';
import { device, onChanged, useBack, useNarrow } from './device';
import { MatchLink, MatchStats } from './MatchStats';
import { T, card, label as lblStyle, num as tnum, h1, h2, btn, btnPrimary, chip, sek, pctSv, kShortSv, dayMonth } from './theme';
import { movePlace } from './move';

// Both games' rounds: round chips, the week's facts, a list of every system and the selected one's detail, the Live
// view and the editor. The same page on the computer and on the phone; under 720 px (index.css, useNarrow) the list and
// the system take turns, tables become cards and dialogs fill the screen. Statistics have their own page (Stats.tsx).

interface WeekRow {
  coupon_date: string;
  status: string;
  result_row: string | null;
  best_hit: number | null;
  cost: number;
  winnings: number | null;
}

interface WeeksResponse {
  weeks: WeekRow[];
  broken?: string[];
}

interface Probs { [k: string]: number | null }

// GET /week/{date}/live_value — "if it ended now", from Svenska Spel's live forecast
interface LiveTier { value: number; winners: number }
interface LiveValue {
  live: boolean;
  reason?: string;
  row?: string;
  updated?: string | null;
  tiers?: Record<string, LiveTier>;
  coupons?: Record<string, {
    tiers: Record<string, { rows: number; winnings: number | null }>;   // null: we hold it, nobody else does
    winnings: number; cost: number; net: number; unknown: boolean; best: number;
  }>;
}

interface LiveScore {
  state: 'pre' | 'in' | 'post' | string;
  description: string | null;   // "Second Half", "Halftime", "Full Time"...
  detail: string | null;        // short clock, e.g. "56'", "HT"
  home_score: number | null;
  away_score: number | null;
  updated_at: string | null;
}

interface StrykMatch {
  match_idx: number;
  home: string;
  away: string;
  league: string | null;
  kickoff_utc: string | null;
  folket: Probs;
  odds: Probs;
  blend: Probs | null;                // what the systems are built on, see prob_source
  final_result: string | null;
  unpriced: boolean;
  prob_source: string | null;
  live: LiveScore | null;
}

interface Pick {
  match_idx: number;
  reason: string;      // spike | cover | three_way | anti (50k payout floor) | tactical (pre-2026-09-05)
  pick_type: string;   // spike | half | full
  outcomes: string;
  alt_value: number | null;
}

interface Coupon {
  id: string;
  created_at?: string | null;   // UTC ISO; restamped when the coupon's rows are rewritten
  system_type: string;
  system_label: string;
  // User-authored coupon (toggle-grid picker) vs one the model/reducer generated.
  is_custom: boolean;
  custom_kind: string | null;
  // Played for real: the folket refresh and the floor slider leave it alone.
  locked: boolean;
  // a mathematical system's projected 13-rätt payout over its rows (the API computes it; U / P keep theirs in reduction)
  payout_est?: { min: number; median: number; max: number };
  total_rows: number;
  total_cost: number;
  correct_count: number | null;
  winnings: number | null;
  hits_13: number | null;
  hits_12: number | null;
  hits_11: number | null;
  hits_10: number | null;
  // Reduced (U) coupons only: how the explicit rows were chosen from the frame
  reduction: {
    kind?: 'reduced' | 'payout';     // 'payout' = a P-system: every row inside the signs above the cut, no groups
    floor_margin?: number;           // share of the floor where rows are cut (P-systems: 0.95 generated, 1 own)
    skip_low?: number; asked_cut?: number;   // own P-system reduced to its max rows: lowest-paying rows removed first
    cap: number; frame_rows: number; kept: number;
    dropped_floor: number; dropped_tail: number;
    p13: number; p13_frame: number; min_dividend: number;
    floor: number | null;            // null on a user-built U-system (no payout floor)
    cut?: number;                    // rows projecting under this are dropped (floor x FLOOR_MARGIN)
    median_dividend?: number; max_dividend?: number;
    dropped_group?: number;
    min_guarantee?: number | null;   // the guarantee asked for (generator default 0.9, or the editor's field)
    guarantee?: number | null; guarantee_met?: boolean;
    min_spikes?: number | null;        // the spike minimum the system was built under (default 3)
    max_spikes?: number | null;        // ...and the maximum (generated systems: 6 / 5 / 4 by max rows)
    floor_target?: number | null;      // the standard floor, when the floor was lowered to hold the guarantee
    // payout ceiling: rows projecting above ceiling_cut are not played; ceiling_x = ceiling / floor (0 = none)
    ceiling?: number | null; ceiling_cut?: number | null; ceiling_x?: number | null;
    groups?: { colour: string; tier: string; matches: number[]; base: Record<string, string>; n: number; min_correct: number; max_correct: number }[];
    yellow?: number[];
  } | null;
  picks: Pick[];
  // What the played rows rely on (U-system view): base row, covered matches,
  // rows kept vs frame by number of fallen base signs, per-match fall share.
  conditions: {
    base_row: string;
    covered: number[];
    rows: number; frame_rows: number;
    // U-systems: when the group conditions hold, how often a played row is the 13
    // (model-weighted); under 1 exactly when the payout floor cuts rows the conditions allow
    guarantee?: number | null;
  } | null;
}

interface WeekDetail {
  week: {
    coupon_date: string;
    status: string;
    result_row: string | null;
    notes: string[];
    draw: number | null;
    folket_refreshed_at?: string | null;   // last pre-close folket refresh (UTC), null = Friday's seed snapshot
    dividends: { [k: string]: number | null };
    turnover: number | null;
    // the 13 signs as they stand (official result, else live once every match has a score)
    // and what that row projected to pay — what a U-system's payout cut was applied to
    row_now?: string | null;
    row_projection?: number | null;
    turnover_est?: number | null;      // our estimate of the final turnover, from the week file
    turnover_rule?: string | null;     // "model" (slate + jackpot fit) | "previous draw" (older weeks, summer)
  };
  matches: StrykMatch[];
  coupons: Coupon[];
}

const API = '/api/stryktipset';
const OUTCOMES = ['1', 'X', '2'] as const;

type Game = 'stryktipset' | 'europatipset';
const GAME_INFO: Record<Game, { title: string; scoreNight: string }> = {
  stryktipset: { title: 'Stryktipset', scoreNight: 'lördag kväll' },
  europatipset: { title: 'Europatipset', scoreNight: 'onsdag eller söndag kväll' },
};

// A text field or select in the dialogs (the week view's selectStyle)
const fieldStyle: React.CSSProperties = {
  background: T.inset, border: `1px solid ${T.lineStrong}`, borderRadius: 6, color: T.text, padding: '0 8px', fontSize: 13,
  height: 32, boxSizing: 'border-box',
};
// A control that is off because the round has started
const frozenStyle: React.CSSProperties = { opacity: 0.35, cursor: 'not-allowed' };
const SPIKE_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];   // "Min spikes" selects (default 3)
const MAX_SPIKE_OPTIONS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];   // "Max spikes" selects (13 = no limit)
// A U-system's frame is at most 5x its max rows, so a spike maximum needing more half guards than
// that holds is impossible (u200: at most 3 spikes = 10 guards = a 1,024-row frame > 1,000). P-systems
// have no frame limit. The server still refuses any setting the round's fixed signs make impossible.
const maxSpikeOptions = (system: string, cap: number | undefined) =>
  system.startsWith('u') && cap ? MAX_SPIKE_OPTIONS.filter(n => n >= 13 - Math.floor(Math.log2(5 * cap))) : MAX_SPIKE_OPTIONS;
// generated systems' default spike maximum by max rows (stryktipset_reduce.MAX_SPIKES)
const defaultMaxSpikes = (cap: number | undefined) => (cap ?? 0) <= 200 ? 6 : (cap ?? 0) <= 500 ? 5 : 4;

const REASON_LABEL: Record<string, string> = {
  spike: 'spik', cover: 'gardering', three_way: 'helgardering', tactical: 'taktisk', anti: 'mot favorit',
  custom: 'eget val',
};

// Reduction-group colours (speltjanst.se convention): yellow = no condition,
// then green / orange / red for the first / second / third group with one.
// Same palette as the reduction tool (speltjanst.se): pale yellow, orange, green, red.
// (the unconditioned 'yellow' set is drawn in the spike blue used by the m7h chips — easier to tell from green)
// Group colours (speltjanst.se order: first group green, second orange). The
// backend still names the third group 'red', but it is drawn violet (user
// choice 2026-09-17); the U-sign is marked by a bar under its chip.
const GROUP_COLOUR: Record<string, string> = { yellow: '#3b82f6', green: '#74c06f', orange: '#f7941d', red: '#8b5cf6' };
const U_SIGN_BAR = `6px solid ${T.uBar}`;
const SIGN_OFF = T.signOff;   // an uncovered sign chip
const REASON_COLOUR: Record<string, string> = {
  spike: '#3b82f6', cover: '#22c55e', three_way: '#a78bfa', tactical: '#f59e0b', anti: '#22c55e', custom: '#06b6d4', math: '#06b6d4',
};
// green and orange are light: dark text on them (as in SystemSigns)
const darkOn = (bg: string) => bg === GROUP_COLOUR.green || bg === GROUP_COLOUR.orange;
const TIER_LABEL: Record<string, string> = { large: 'stora favoriter', small: 'mindre favoriter', open: 'öppna matcher', custom: 'din grupp', mixed: 'blandade' };
// User-built U-system (custom picker kind "reduced"): the group chip cycles
// none -> green -> orange -> red (drawn violet), matching the reducer's order.
const PICKER_GROUPS = ['green', 'orange', 'red'] as const;
const PICKER_GROUP_NAME: Record<string, string> = { green: 'Grön', orange: 'Orange', red: 'Violett' };

interface CustomPreview {
  frame_rows: number; kept: number; p13: number; p13_frame: number;
  dropped_floor?: number; cut?: number | null;
  guarantee?: number | null;
  min_dividend: number; median_dividend: number; max_dividend: number;
  frame_max_dividend?: number;       // P-system: the best any row inside the signs projects
  // P-system with a max rows: rows above the cut before the reduction, how many of the
  // highest-paying were removed, where the payout now stops, and what the removed rows carried
  above_cut?: number; trimmed?: number; ceiling_cut?: number | null; p13_untrimmed?: number; above_cut_max_dividend?: number;
  skip_low?: number; skip_max?: number; asked_cut?: number;   // lowest-paying rows removed first (window slider); cut raised
  groups: { colour: string; matches: number[]; n: number; min_correct: number; max_correct: number; removes: number }[];
}

// The optimiser's answer for a partly built U-system (POST .../custom/optimise)
interface CustomOptimise {
  fits: boolean; min_rows?: number | null;
  reason?: 'cap' | 'guarantee' | 'spikes'; best_guarantee?: number;
  frame: Record<string, string[]>;
  groups: { colour: string; matches: number[]; base: Record<string, string>; min_correct: number; max_correct: number; auto?: boolean }[];
  stats?: CustomPreview; log?: string[];
  over?: boolean; short?: boolean; cut?: number;   // P-system: rows above the max / under 75% of it
  free?: number; own_rows?: number | null;         // matches the optimiser could fill; rows your own signs give alone
}

// A custom system saved with "Save as draft" (2026-10-17): the editor's state, possibly
// unfinished; not a coupon, so not played, scored or counted. Deleted at the first kickoff.
interface Draft { id: string; kind: string; name: string; state: Partial<PickerState>; updated_at: string | null }

interface PickerState {
  editingId: string | null;
  draftId: string | null;                      // opened from (or saved as) this draft
  draftName: string;                           // the draft's name; blank = the system's name
  kind: string;
  signs: Record<number, string[]>;
  // kind "reduced" only
  uSign: Record<number, string>;               // chosen U-sign (else the model's pick among the covered signs)
  group: Record<number, string>;               // match -> group colour; absent = no condition (played in full)
  // Guards marked M (mathematical: no condition, kept out of every group by the
  // optimiser). A guard in no group and not here is undecided: Optimise places it.
  math: number[];
  ranges: Record<string, [number, number]>;    // colour -> [min, max] correct U-signs
  floor: string;                               // min 13-payout (kr, blank = none); rows under 60% of it are cut
  minG: string;                                // min guarantee % for the optimiser (blank = none)
  minSpikes: number;                           // fewest spikes the optimiser may leave
  maxSpikes: number | null;                    // most spikes the optimiser may leave (null = no maximum)
  maxX: string;                                // max 13-payout as a multiple of the min payout (blank = no limit)
  // Optimiser bookkeeping: what the script filled in (free again on the next run)
  // vs what the user set (fixed). Touching a sign / group / range moves it to fixed.
  cap: string;
  margin: string;                              // kind "payout": the cut as % of the min payout (100 = sharp)
  capPrev: string | null;                      // kind "payout": the max rows before "Keep them" raised it (for Undo)
  skipLow: number;                             // kind "payout": over the max rows, this many lowest-paying rows go first (window slider)
  autoSigns: number[];
  autoGroups: number[];                        // group (or M) chosen by the optimiser
  autoRanges: string[];
  optMsg: string | null;
  left?: number[]; waiting?: number | null;    // a guard on its way to another match (move.ts)
  raised?: number[];                           // matches that raised their group's max when clicked into it
}

// Static reduction-system kinds for the custom-system picker: "R{full}-{half}-{lines}"
// — full guards, half guards, and the fixed number of lines the real published
// system plays (a predetermined subset of the full 2^half * 3^full combinations,
// not derived from any probability threshold). Each one is added here once the
// user supplies its actual row template, mirrored server-side in api.py's
// R_SYSTEM_TEMPLATES. `ready: false` means the row template isn't wired up
// backend-side yet — saving would play the FULL combination instead of the
// reduced line count, so the picker flags that loudly rather than mislabeling.
const R_SYSTEMS: Record<string, { full: number; half: number; lines: number; ready: boolean }> = {
  'R0-7-16': { full: 0, half: 7, lines: 16, ready: true },
  'R3-3-24': { full: 3, half: 3, lines: 24, ready: true },
};

// The week view's systems list: generated systems in this order (retired codes after them)
const GENERATED_ORDER = ['m7h', 'u200', 'u500', 'u1000', 'p200', 'p500', 'p1000'];
const genRank = (t: string) => { const i = GENERATED_ORDER.indexOf(t); return i < 0 ? GENERATED_ORDER.length : i; };
// What kind of system a coupon is, for the detail panel's title
const kindLabel = (c: Coupon): string =>
  c.reduction?.kind === 'payout' ? 'P-system'
    : c.reduction ? 'U-system'
    : c.custom_kind && R_SYSTEMS[c.custom_kind] ? 'R-system'
    : c.is_custom ? 'M-system' : 'matematiskt';
// A custom system's name as shown: "P1-8-219" -> "P-1-8-219" (the stored name is unchanged)
const customLabel = (c: { system_label: string; is_custom: boolean }) =>
  c.is_custom ? c.system_label.replace(/^([A-Z])(\d)/, '$1-$2') : c.system_label;
// 47500 -> "47,5k", 50000 -> "50k"
const kShort = (v: number) => `${v % 1000 === 0 ? v / 1000 : (v / 1000).toFixed(1).replace('.', ',')}k`;

// A scrollbar-like slider: the track is every row above the min payout (in payout
// order, lowest left), the thumb is the rows that are played. Dragging moves the
// window; the new position is reported a little after the last move.
function WindowSlider({ total, size, offset, onChange }: {
  total: number; size: number; offset: number; onChange: (offset: number) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);     // offset while dragging / until the recompute lands
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => { setDrag(null); }, [offset, total, size]);
  const max = Math.max(total - size, 0);
  const shown = Math.min(drag ?? offset, max);
  const at = (clientX: number) => {
    const el = track.current;
    if (!el) return shown;
    const r = el.getBoundingClientRect();
    // the pointer holds the middle of the thumb
    return Math.round(Math.min(Math.max((clientX - r.left) / r.width * total - size / 2, 0), max));
  };
  const set = (v: number) => {
    setDrag(v);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onChange(v), 700);
  };
  const move = (clientX: number) => set(at(clientX));
  // keyboard: arrows one row, Page Up / Down a tenth of the track, Home / End the ends
  const key = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key]
      ?? (e.key === 'PageDown' ? -Math.max(1, Math.round(max / 10)) : e.key === 'PageUp' ? Math.max(1, Math.round(max / 10)) : null);
    const v = e.key === 'Home' ? 0 : e.key === 'End' ? max : step != null ? Math.min(Math.max(shown + step, 0), max) : null;
    if (v == null) return;
    e.preventDefault();
    set(v);
  };
  return (
    <div style={{ flexBasis: '100%', display: 'flex', alignItems: 'center', gap: 10, color: T.muted, fontSize: 12, flexWrap: 'wrap' }}>
      <span>troligare rader</span>
      <div ref={track} role="slider" tabIndex={0} aria-label="Vilka rader som spelas"
        aria-valuemin={0} aria-valuemax={max} aria-valuenow={shown}
        aria-valuetext={`hoppar över de ${shown} lägsta och de ${max - shown} högsta`}
        title="Alla rader över lägsta utdelningen, lägst betalande till vänster. Dra stapeln för att välja vilka som spelas."
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); move(e.clientX); }}
        onPointerMove={e => { if (e.buttons & 1) move(e.clientX); }}
        onKeyDown={key}
        style={{ position: 'relative', flex: 1, minWidth: 160, maxWidth: 520, height: 14, borderRadius: 7, background: T.inset,
                 border: `1px solid ${T.lineStrong}`, cursor: 'pointer', touchAction: 'none' }}>
        <div style={{ position: 'absolute', top: 1, bottom: 1, borderRadius: 6, background: T.accent,
                      left: `${total ? shown / total * 100 : 0}%`, width: `${total ? size / total * 100 : 100}%` }} />
      </div>
      <span>högst utdelning</span>
      <span style={tnum}>hoppar över de {shown} lägsta och de {max - shown} högsta</span>
    </div>
  );
}

// Flags a match whose chances do not come from where the round's others do: one without odds yet (priced by the
// model), or in a round from before 1.1.7 one the model lacked a team for (priced from the odds).
function SourceBadge({ source }: { source: string | null }) {
  const byModel = source === 'model';
  return (
    <span title={byModel ? 'Svenska Spel har inga odds för matchen än, så chanserna kommer från modellen. Uppdatera senare.' : 'Modellen saknade laget, så chanserna kom från oddsen.'}
          style={{
            marginLeft: 6, fontSize: 10, fontWeight: 700, padding: '1px 5px', borderRadius: 3,
            border: `1px solid ${T.amber}`, color: T.amber, verticalAlign: 'middle',
          }}>
      {byModel ? 'inga odds' : 'ingen modell'}
    </span>
  );
}

// What a round's systems are built on: the odds, or the model in a round from before 1.1.7.
const basis = (all: StrykMatch[]) => all.some(m => m.prob_source === 'odds')
  ? { name: 'Odds', tip: 'Svenska Spels odds som chanser i procent, med spelbolagets marginal borttagen. Systemen räknas på dem.' }
  : { name: 'Modell', tip: 'Modellens chanser i procent, räknade på lagens resultat. Systemen räknas på dem.' };
const otherSource = (m: StrykMatch, all: StrykMatch[]) => m.unpriced || (m.prob_source === 'model' && all.some(x => x.prob_source === 'odds'));

// "45 / 28 / 27": a match's 1 / X / 2 in whole percent (the column head says what it is)
function triPct(p: Probs): string {
  return OUTCOMES.map(o => p[o] == null ? '–' : Math.round((p[o] ?? 0) * 100)).join(' / ');
}

// Kickoff times are stored/served as UTC (see CLAUDE.md); always shown in
// Europe/Stockholm. Prefixed with the weekday+date when it falls on a
// different calendar day than the coupon's own date (happens occasionally —
// a Friday-night or Monday fixture inside an otherwise Saturday/weekend slate).
const STOCKHOLM_TZ = 'Europe/Stockholm';
const stockholmDateFmt = new Intl.DateTimeFormat('sv-SE', { timeZone: STOCKHOLM_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const stockholmTimeFmt = new Intl.DateTimeFormat('sv-SE', { timeZone: STOCKHOLM_TZ, hour: '2-digit', minute: '2-digit', hour12: false });

// When a system was built (or last rewritten), in Stockholm time: "skapad 24 sep 18:17".
function formatCreated(utc: string | null | undefined): string | null {
  if (!utc) return null;
  const d = new Date(utc);
  return `skapad ${dayMonth(stockholmDateFmt.format(d))} ${stockholmTimeFmt.format(d)}`;
}

// Round chips shown before "Äldre omgångar"
const RECENT_ROUNDS = 6;

// GET /next — the open draw with its pre-seed checks (nothing written until Accept)
interface NextMatch {
  match_idx: number; home: string; away: string; league: string; kickoff_utc: string | null;
  folket: Record<string, number>;
  kind: string | null;                          // 'cup' | 'international' | 'unknown league'
  no_odds: boolean;                             // the model prices it, if it knows the teams
  unpriced: 'expected' | 'alias' | null;        // without odds: alias = unknown team in a league the model knows
  missing: string[];
}
// A name on the coupon that the user is asked about, or has answered (team; null = not yet)
interface AskedName { feed: string; team: string | null; match_idx: number; league: string; suggest: string[]; likely: boolean }
// NextMatch.kind as shown
const KIND_SV: Record<string, string> = { cup: 'cup', international: 'landskamp', 'unknown league': 'okänd liga' };
interface NextJob {
  state: 'idle' | 'running' | 'done' | 'failed';
  step?: string | null; last_line?: string | null; error?: string | null; coupon_date?: string; draw?: number;
}
interface NextPreview {
  open: boolean; reason?: string; draw?: number; coupon_date?: string; close_time?: string; seeded?: boolean;
  started?: boolean; fixed_signs?: Record<string, string>; fixed_math?: number[]; fixed_group?: number[];
  names?: AskedName[];
  teams?: Record<string, string[]>;             // the teams to choose from per league, for the matches in `names`
  pick_signs?: Record<string, string>;
  jackpot_text?: string | null; matches?: NextMatch[]; flagged?: number; unpriced?: number;
  job?: NextJob | null;
}

function Banner({ tone, children }: { tone: 'info' | 'warn' | 'error'; children: React.ReactNode }) {
  const c = { info: T.accent, warn: T.amber, error: T.bad }[tone];
  return (
    <div role={tone === 'error' ? 'alert' : undefined}
      style={{ background: { info: T.accentBg, warn: T.amberTint, error: T.badTint }[tone], border: `1px solid ${c}`, color: T.text, borderRadius: 8,
               padding: '10px 12px', fontSize: 13, lineHeight: 1.5 }}>
      <div className="g-keep">{children}</div>
    </div>
  );
}

// A modal dialog over the dimmed page: a card titled by its h2 (aria-labelledby).
// `width` 'grow': as wide as its .g-grow part needs. Once `ready` it is centred, and from then on the left edge stays where it is
// and the dialog grows to the right, over to the left only where the window ends; .g-keep keeps its text broken as it was.
export function Dialog({ title, width, ready = false, onBack, children }: { title: React.ReactNode; width: number | 'grow'; ready?: boolean; onBack: () => void; children: React.ReactNode }) {
  const id = useId(), narrow = useNarrow(), grow = width === 'grow';
  const box = useRef<HTMLDivElement>(null);
  const [first, setFirst] = useState<number | null>(null);
  useLayoutEffect(() => { setFirst(grow && ready && !narrow ? box.current!.offsetWidth : null); }, [grow, ready, narrow]);
  useBack(true, onBack);
  return (
    <div className="g-dim" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center',
                  justifyContent: first == null ? 'center' : 'flex-start', zIndex: 50, padding: 16 }}>
      {first != null && <div style={{ flex: `0 1 calc(50% - ${first / 2}px)` }} />}
      <div ref={box} className={grow ? 'g-dialog g-fit' : 'g-dialog'} role="dialog" aria-modal="true" aria-labelledby={id}
        style={{ ...card, ...(first != null ? { '--g-first': `${first}px` } : {}), border: `1px solid ${T.line}`, padding: 20, width: !grow ? width : narrow ? '100%' : 'max-content', flexShrink: grow ? 0 : 1, maxWidth: '100%', maxHeight: '94vh', overflowY: 'auto',
                 boxSizing: 'border-box', color: T.text, fontFamily: T.fontBody, display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* phone: a page of its own, with the way back always in sight */}
        <div className="g-head">
          {narrow && <button onClick={onBack} aria-label="Tillbaka" style={{ ...btn, width: 44, height: 40, padding: 0, fontSize: 18, flexShrink: 0 }}>←</button>}
          <h2 id={id} style={h2}>{title}</h2>
        </div>
        {children}
      </div>
    </div>
  );
}

// "Vilket lag är det här?": one name from the coupon, the likeliest teams as buttons, all of them behind "Annat lag"
const plainText = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function NameChoice({ n, match, teams, absent, busy, open, onOpen, onTeam, onAbsent }: {
  n: AskedName; match: string; teams: string[]; absent: boolean; busy: boolean; open: boolean;
  onOpen: () => void; onTeam: (team: string) => void; onAbsent: () => void;
}) {
  const [all, setAll] = useState(false);
  const [find, setFind] = useState('');
  const answered = !!n.team || absent;
  const choice: React.CSSProperties = { ...btn, height: 40, fontSize: 13, opacity: busy ? 0.5 : 1 };
  const hits = teams.filter(t => plainText(t).includes(plainText(find.trim())));
  const take = (t: string) => { setAll(false); setFind(''); onTeam(t); };
  return (
    <div id={`namn-${n.feed}`} style={{ borderTop: `1px solid ${T.line}`, padding: '10px 0', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 10px' }}>
        <span style={{ fontSize: 14 }}>
          <b style={answered ? undefined : { color: T.bad }}>{n.feed}</b>
          {n.team ? <> är <b>{n.team}</b></> : absent ? ' finns inte i resultaten, så omgången får vänta på oddsen' : ''}
        </span>
        <span style={{ color: T.muted, fontSize: 12 }}>match {n.match_idx}, {match}</span>
        {answered && !open && <button style={{ ...btn, marginLeft: 'auto' }} disabled={busy} aria-label={`Ändra ${n.feed}`} onClick={onOpen}>Ändra</button>}
      </div>
      {(!answered || open) && (
        <>
          <div role="group" aria-label={`Lag som liknar ${n.feed}`} style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {n.suggest.map((t, i) => (
              <button key={t} style={{ ...choice, borderColor: t === n.team || (!answered && !i && n.likely) ? T.accent : T.lineStrong }} aria-pressed={t === n.team} disabled={busy} onClick={() => take(t)}>{t}</button>
            ))}
            <button style={{ ...choice, color: T.muted }} aria-expanded={all} disabled={busy} onClick={() => setAll(a => !a)}>Annat lag</button>
            <button style={{ ...choice, color: T.muted }} aria-pressed={absent} disabled={busy} onClick={() => { setAll(false); onAbsent(); }}
              title="Till exempel ett nyuppflyttat lag. Omgången går att skapa när Svenska Spel har lagt ut odds för matchen.">Laget finns inte här</button>
          </div>
          {all && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <input autoFocus type="search" value={find} onChange={e => setFind(e.target.value)} placeholder="Sök bland lagen" aria-label="Sök bland lagen"
                style={{ ...fieldStyle, height: 40, maxWidth: 320 }} />
              <div style={{ maxHeight: 200, overflowY: 'auto', display: 'flex', flexWrap: 'wrap', gap: 6, alignContent: 'flex-start' }}>
                {hits.map(t => <button key={t} style={{ ...choice, height: 36 }} disabled={busy} onClick={() => take(t)}>{t}</button>)}
                {!hits.length && <span style={{ color: T.muted, fontSize: 13 }}>Inget lag i landets ligor heter så. Välj "Laget finns inte här" om du är säker.</span>}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// The editor's figures against the system as it was opened; a line of its own from the start, so the panel never jumps
function BeforeAfter({ was, now }: { was: CustomPreview; now: CustomPreview }) {
  const rows: [string, number | null | undefined, number | null | undefined, (x: number) => string][] = [
    ['rader', was.kept, now.kept, x => x.toLocaleString('sv-SE')], ['P(13)', was.p13, now.p13, x => pctSv(x, 3)],
    ['garanti', was.guarantee, now.guarantee, x => pctSv(x)], ['lägst', was.min_dividend, now.min_dividend, x => sek(x)], ['median', was.median_dividend, now.median_dividend, x => sek(x)],
  ];
  const shown = rows.filter((r): r is [string, number, number, (x: number) => string] => r[1] != null && r[2] != null && r[3](r[1]) !== r[3](r[2]));
  return (
    <div role="status" className="pk-diff" style={{ ...tnum, marginTop: 6, color: T.muted }}>
      {!shown.length ? 'Ändra ett tecken, så visas skillnaden mot systemet som det var.' : <>
        <span style={{ color: T.text, fontWeight: 600 }}>Före → nu:</span>{' '}
        {shown.map(([name, a, b, f], k) => <span key={name}>{k ? ' · ' : ''}{name} {f(a)} → <b style={{ color: T.text }}>{f(b)}</b></span>)}
      </>}
    </div>
  );
}

// A labelled form field: the label wraps its control, so the text names it and a click on it focuses it
function Field({ label, title, children }: { label: string; title?: string; children: React.ReactNode }) {
  return (
    <label title={title} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <span style={{ color: T.muted }}>{label}</span>{children}
    </label>
  );
}

// The colour square in front of a condition line (the line's text names the group too)
function Swatch({ colour }: { colour: string }) {
  return <span aria-hidden="true" style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: colour, marginRight: 8 }} />;
}

// The "+" next to the newest week: preview the open draw, then Accept (fetch +
// seed in the background, about a minute) or Cancel (nothing written). On a round
// already seeded that has not kicked off, the signs can still be changed: Save and
// rebuild regenerates the unlocked generated systems (2026-11-05).
function NextRoundOverlay({ game, title, onClose, onSeeded }: {
  game: Game; title: string; onClose: () => void; onSeeded: (couponDate: string, message?: string) => void;
}) {
  const [p, setP] = useState<NextPreview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [job, setJob] = useState<NextJob | null>(null);
  // Signs every generated U- and P-system keeps (2026-11-01): match -> signs; a guard may be
  // marked M (mathematical: never in a U-system group) or U (always in one). Written into the week file on Accept.
  const [fixedSigns, setFixedSigns] = useState<Record<number, string[]>>({});
  const [fixedMath, setFixedMath] = useState<number[]>([]);
  const [fixedGroup, setFixedGroup] = useState<number[]>([]);
  // the U-sign chosen for a match with U; without one the model's likeliest of its signs
  const [pickSigns, setPickSigns] = useState<Record<string, string>>({});
  // names the user says the model has no team for (this round only), the one being changed, and whether an answer was changed on a round that exists
  const [absent, setAbsent] = useState<string[]>([]);
  const [changing, setChanging] = useState<string | null>(null);
  const [statsOf, setStatsOf] = useState<number | null>(null);   // the match whose statistics are open
  const [namesChanged, setNamesChanged] = useState(false);
  const without = <V,>(x: Record<number, V>, idx: number) => { const out = { ...x }; delete out[idx]; return out; };
  // M and U rule each other out; neither leaves the guard to the program
  const toggleHow = (idx: number, how: 'M' | 'U') => {
    const flip = (on: boolean) => (list: number[]) => on && !list.includes(idx) ? [...list, idx] : list.filter(i => i !== idx);
    setFixedMath(flip(how === 'M')); setFixedGroup(flip(how === 'U'));
    if (how === 'M' || fixedGroup.includes(idx)) setPickSigns(ps => without(ps, idx));
  };
  const toggleFixed = (idx: number, o: string) => setFixedSigns(fs => {
    const cur = fs[idx] ?? [];
    const next = cur.includes(o) ? cur.filter(x => x !== o) : OUTCOMES.filter(x => x === o || cur.includes(x));
    if (next.length < 2) { setFixedMath(fm => fm.filter(i => i !== idx)); setFixedGroup(fg => fg.filter(i => i !== idx)); }
    setPickSigns(ps => ps[idx] && (next.length < 2 || !next.includes(ps[idx])) ? without(ps, idx) : ps);
    const out = { ...fs };
    if (next.length) out[idx] = next; else delete out[idx];
    return out;
  });

  // `names`: only the names were changed, so the signs set meanwhile stay
  const load = useCallback((names = false) => {
    return fetch(`${API}/next?game=${game}`)
      .then(async r => { const b = await r.json(); if (!r.ok) throw new Error(b.detail ?? String(r.status)); return b; })
      .then((b: NextPreview) => {
        setP(b);
        if (b.job?.state === 'running') setJob(b.job);
        if (names) return;
        setFixedSigns(Object.fromEntries(Object.entries(b.fixed_signs ?? {}).map(([i, v]) => [Number(i), OUTCOMES.filter(o => v.includes(o))])));
        setFixedMath(b.fixed_math ?? []);
        setFixedGroup(b.fixed_group ?? []);
        setPickSigns(b.pick_signs ?? {});
      })
      .catch(e => setErr(String(e.message ?? e)));
  }, [game]);
  useEffect(() => { void load(); }, [load]);

  // "Vilket lag är det här?": the answer is remembered for every coming round
  const [naming, setNaming] = useState(false);
  const nameTeam = async (feed: string, team: string | null) => {
    setNaming(true);
    try {
      await fetch(`${API}/names`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: feed, team }) });
      await load(true);
      setChanging(null); setNamesChanged(true);
      setAbsent(a => team ? a.filter(x => x !== feed) : [...new Set([...a, feed])]);
    } finally { setNaming(false); }
  };

  const running = job?.state === 'running';
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      fetch(`${API}/next/status?game=${game}`).then(r => r.json()).then((j: NextJob) => {
        setJob(j);
        if (j.state === 'done' && j.coupon_date) onSeeded(j.coupon_date);
      }).catch(() => {});
    }, 500);
    return () => clearInterval(t);
  }, [running, game, onSeeded]);
  useEffect(() => { if (running || saving) return device().keepAwake(); });

  const accept = async () => {
    if (!p?.draw) return;
    setErr(null);
    const r = await fetch(`${API}/next/seed?game=${game}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draw: p.draw, exception: !!p.flagged, absent, ...signsBody }),
    });
    const b = await r.json();
    if (!r.ok) { setErr(b.detail ?? String(r.status)); return; }
    setJob(b);
  };

  // the round's signs as sent to the API, also what tells whether anything changed
  const signsBody = {
    fixed_signs: Object.fromEntries(Object.entries(fixedSigns).map(([i, v]) => [i, v.join('')])),
    fixed_math: fixedMath.filter(i => (fixedSigns[i]?.length ?? 0) >= 2).sort((a, b) => a - b),
    fixed_group: [...fixedGroup].sort((a, b) => a - b),
    pick_signs: pickSigns,
  };
  const canEditSeeded = !!p?.open && !!p.seeded && !p.started;
  const byMatch = (x: Record<string, string>) => Object.entries(x).sort((a, b) => Number(a[0]) - Number(b[0]));
  const signsKey = (x: Partial<typeof signsBody>) => JSON.stringify([byMatch(x.fixed_signs ?? {}), x.fixed_math ?? [], x.fixed_group ?? [], byMatch(x.pick_signs ?? {})]);
  const signsChanged = canEditSeeded && signsKey(signsBody) !== signsKey(p ?? {});
  const toSave = signsChanged || (canEditSeeded && namesChanged);
  const [saving, setSaving] = useState(false);
  const saveSigns = async () => {
    if (!p?.coupon_date) return;
    setErr(null);
    setSaving(true);
    try {
      const r = await fetch(`${API}/week/${p.coupon_date}/round_signs?game=${game}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(signsBody),
      });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(String(b.detail ?? r.status)); return; }
      onSeeded(p.coupon_date, `Tecknen sparade för ${title} ${p.coupon_date}: byggde om ${b.refreshed.join(', ') || 'inga'}`
        + (b.skipped_locked.length ? `; spelade, orörda: ${b.skipped_locked.join(', ')}` : ''));
    } finally {
      setSaving(false);
    }
  };

  const matches = p?.matches ?? [];
  const flagged = matches.filter(m => m.kind);
  const names = p?.seeded && p.started ? [] : p?.names ?? [];
  // on a round that exists an unanswered name was said to be missing when it was made
  const isAbsent = (n: AskedName) => !n.team && (!!p?.seeded || absent.includes(n.feed));
  const unanswered = names.filter(n => !n.team && !isAbsent(n));
  const nameOf = (m: NextMatch, team: string) => names.find(n => n.match_idx === m.match_idx && (n.team ?? n.feed) === team);
  const showName = (feed: string) => { setChanging(feed); requestAnimationFrame(() => document.getElementById(`namn-${feed}`)?.scrollIntoView({ block: 'center' })); };
  const noOdds = matches.filter(m => m.no_odds);
  const canAccept = !!p?.open && !p.seeded && !unanswered.length && !naming && !running && job?.state !== 'done';
  const exception = flagged.length > 0;
  const close = p?.close_time ? new Date(p.close_time) : null;
  const th: React.CSSProperties = { ...lblStyle, padding: '6px 8px', textAlign: 'left', whiteSpace: 'nowrap' };
  const td: React.CSSProperties = { padding: '6px 8px', whiteSpace: 'nowrap', borderTop: `1px solid ${T.line}` };
  const kindSv = (k: string) => KIND_SV[k] ?? k;
  const busy = running || saving || naming;

  return (
    <Dialog title={`Nästa omgång – ${title}`} width="grow" ready={!!p?.open} onBack={() => { if (!busy) onClose(); }}>
      {!p && !err && <div style={{ color: T.muted, fontSize: 13 }}>Läser den öppna omgången från Svenska Spel och de senaste resultaten…</div>}
      {p && !p.open && <div style={{ color: T.muted, fontSize: 13 }}>Ingen öppen omgång just nu.</div>}
      {p?.open && (
        <>
          <div className="g-keep" style={{ ...tnum, fontSize: 13, color: T.muted }}>
            Omgång {p.draw} · stänger {close ? dayDateTimeSv(close) : '–'}
            {p.jackpot_text ? ` · ${p.jackpot_text}` : ''}
          </div>
          {p.seeded && (
            <Banner tone="info">
              Omgången {p.coupon_date} finns redan.{' '}
              {p.started ? 'Den har startat, så tecknen kan inte längre ändras.'
                : <>Du kan fortfarande ändra tecknen som alla U- och P-system behåller. <b>Spara och bygg om</b> bygger om de genererade system som inte är spelade; spelade och egna system lämnas som de är.</>}
            </Banner>
          )}
          {!p.seeded && exception && (
            <Banner tone="warn">
              <b>{flagged.length} av 13 är cup- eller landskampsmatcher.</b> Systemen är inte provade på sådana omgångar, så hoppa helst över den.
              <div style={{ marginTop: 4, color: T.muted }}>
                {flagged.map(m => `${m.home} – ${m.away} (${m.league.replace(/^[A-Z]+-/, '')})`).join(' · ')}
              </div>
            </Banner>
          )}
          {names.length > 0 && (
            <Banner tone={unanswered.length ? 'error' : 'info'}>
              {unanswered.length ? (
                <><b>{unanswered.length > 1 ? `Vilka lag är det här? ${unanswered.length} kvar.` : 'Vilket lag är det här?'}</b> Matchen har inga odds än, och Svenska Spel stavar inte som resultaten modellen räknar på. Välj laget, så minns appen det, eller vänta på oddsen.</>
              ) : <><b>Lagnamn du har pekat ut.</b> Stämmer något inte går det att ändra här.</>}
              <div style={{ marginTop: 8 }}>
                {names.map(n => {
                  const m = matches.find(x => x.match_idx === n.match_idx)!;
                  return (
                    <NameChoice key={n.feed} n={n} match={`${m.home} – ${m.away}`} teams={p.teams?.[n.league] ?? []} absent={isAbsent(n)} busy={busy}
                      open={changing === n.feed} onOpen={() => setChanging(n.feed)} onTeam={t => void nameTeam(n.feed, t)}
                      onAbsent={() => { if (n.team) void nameTeam(n.feed, null); else { setAbsent(a => [...new Set([...a, n.feed])]); setChanging(null); } }} />
                  );
                })}
              </div>
            </Banner>
          )}
          {noOdds.length > 0 && (
            <div className="g-keep" style={{ fontSize: 13, color: T.muted }}>
              {noOdds.length} {noOdds.length > 1 ? 'matcher' : 'match'} har inga odds än och räknas med modellen:{' '}
              {noOdds.map(m => `${m.home} – ${m.away}`).join(' · ')}
            </div>
          )}
          <div className="g-grow" style={{ overflowX: 'auto', flexShrink: 0 }}>
            <table className="g-cards g-next" style={{ borderCollapse: 'collapse', fontSize: 13, width: '100%' }}>
              <thead>
                <tr>
                  <th style={th}>#</th><th style={th}>Match</th><th style={th}>Liga</th><th style={th}>Avspark</th>
                  <th style={{ ...th, textAlign: 'right' }}>Folket 1/X/2</th>
                  {(!p.seeded || canEditSeeded) && (
                    <th style={th} title="Tecken som alla genererade U- och P-system behåller den här omgången (m7h bryr sig inte om dem). Ett tecken = spik, tre = helgardering. Två = minst en halvgardering: optimeraren får bredda den till en helgardering, aldrig smalna av den. M håller en gardering utanför alla grupper i U-systemen, U lägger den alltid i en grupp; utan M och U väljer optimeraren.">
                      I alla U/P
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {matches.map(m => (
                  <tr key={m.match_idx} style={{ background: m.kind ? T.amberTint : undefined }}>
                    <td style={{ ...td, ...tnum, color: T.muted }}>{m.match_idx}</td>
                    <td style={td}>
                      {[m.home, m.away].map((t, i) => {
                        const n = nameOf(m, t), open = n && unanswered.includes(n);
                        return (
                          <span key={i}>
                            {i ? ' – ' : ''}
                            {n ? (
                              <button title={open ? 'Okänt lagnamn. Tala om vilket lag det är.' : `${n.feed}, som du har pekat ut. Klicka för att ändra.`} disabled={busy} onClick={() => showName(n.feed)}
                                style={{ background: 'none', border: 'none', padding: '6px 0', margin: '-6px 0', font: 'inherit', cursor: 'pointer', textAlign: 'left', textUnderlineOffset: 3,
                                         color: open ? T.bad : T.text, textDecoration: open ? 'underline wavy' : 'underline dotted' }}>{t}</button>
                            ) : <MatchLink onOpen={() => setStatsOf(m.match_idx)}>{t}</MatchLink>}
                          </span>
                        );
                      })}
                      {nameOf(m, m.home) && nameOf(m, m.away) && <span style={{ fontSize: 12, color: T.muted, marginLeft: 8 }}><MatchLink onOpen={() => setStatsOf(m.match_idx)}>statistik</MatchLink></span>}
                      {m.no_odds && <SourceBadge source="model" />}
                    </td>
                    <td style={{ ...td, color: m.kind ? T.amber : T.muted }}>
                      {m.league.replace(/^[A-Z]+-/, '')}{m.kind ? ` · ${kindSv(m.kind)}` : ''}
                    </td>
                    <td style={{ ...td, ...tnum, color: T.muted }}>{formatKickoff(m.kickoff_utc, p.coupon_date ?? '')}</td>
                    <td data-l="Folket" style={{ ...td, ...tnum, textAlign: 'right', color: T.muted }}>{triPct(m.folket)}</td>
                    {(!p.seeded || canEditSeeded) && (() => {
                      const set = fixedSigns[m.match_idx] ?? [];
                      const isMath = fixedMath.includes(m.match_idx), isGroup = fixedGroup.includes(m.match_idx);
                      return (
                        <td style={td}>
                          <div className="g-fixed" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                            {OUTCOMES.map(o => {
                              const on = set.includes(o);
                              return (
                                <button key={o} onClick={() => toggleFixed(m.match_idx, o)} disabled={busy}
                                  aria-pressed={on} aria-label={`Match ${m.match_idx}: ${o} i alla U/P`}
                                  className="g-sign" style={{ width: 28, height: 26, borderRadius: 5, border: 'none', cursor: busy ? 'default' : 'pointer', fontSize: 12, fontWeight: 700,
                                           background: on ? T.sign : SIGN_OFF, color: on ? '#fff' : T.muted }}>
                                  {o}
                                </button>
                              );
                            })}
                            {set.length >= 2 && (['M', 'U'] as const).map(how => {
                              const on = how === 'M' ? isMath : isGroup;
                              return (
                                <label key={how} title={how === 'M' ? 'Matematisk: garderingen hålls utanför alla grupper i U-systemen' : 'Garderingen ligger alltid i en grupp i U-systemen. Välj U-tecknet bredvid, eller låt appen göra det.'}
                                  style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 6, height: 26, fontSize: 12, fontWeight: 600, color: on ? T.text : T.muted, cursor: 'pointer' }}>
                                  <input type="checkbox" checked={on} disabled={busy} aria-label={`Match ${m.match_idx}: ${how}`} style={{ accentColor: T.accent }} onChange={() => toggleHow(m.match_idx, how)} />
                                  {how}
                                </label>
                              );
                            })}
                            {isGroup && (
                              <span className="g-using" style={{ display: 'flex', gap: 4, alignItems: 'center', marginLeft: 4 }}>
                                {set.map(o => {
                                  const on = pickSigns[m.match_idx] === o;
                                  return (
                                    <button key={o} onClick={() => setPickSigns(ps => on ? without(ps, m.match_idx) : { ...ps, [m.match_idx]: o })} disabled={busy}
                                      aria-pressed={on} aria-label={`Match ${m.match_idx}: U-tecken ${o}`} title="U-tecken: tecknet som gruppens villkor räknar som rätt. Klicka igen för att låta appen välja."
                                      style={{ width: 24, height: 24, borderRadius: 5, border: 'none', cursor: busy ? 'default' : 'pointer', fontSize: 11, fontWeight: 700,
                                               background: on ? T.text : SIGN_OFF, color: on ? T.bg : T.muted }}>
                                      {o}
                                    </button>
                                  );
                                })}
                                {!pickSigns[m.match_idx] && <span style={{ fontSize: 11, color: T.muted, marginLeft: 2 }}>appen väljer</span>}
                              </span>
                            )}
                          </div>
                        </td>
                      );
                    })()}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {job && job.state !== 'idle' && (
        <div role="status" style={{ fontSize: 13, color: job.state === 'failed' ? T.bad : T.text }}>
          {running ? `${job.step ?? 'Arbetar'}…` : job.state === 'failed' ? `Misslyckades: ${job.error}` : `Omgången ${job.coupon_date} är klar.`}
        </div>
      )}
      {saving && <div role="status" style={{ fontSize: 13, color: T.text }}>Bygger om systemen…</div>}
      {err && <div role="alert" style={{ fontSize: 13, color: T.bad }}>{err}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
        <button onClick={onClose} disabled={busy}
          title={running ? 'Bygger, vänta tills det är klart' : saving ? 'Bygger om, vänta tills det är klart' : undefined}
          style={{ ...btn, opacity: busy ? 0.5 : 1, cursor: busy ? 'default' : 'pointer' }}>
          {(p?.open && !p.seeded && job?.state !== 'failed') || toSave ? 'Avbryt' : 'Stäng'}
        </button>
        {canEditSeeded && (
          <button onClick={saveSigns} disabled={!toSave || busy}
            title={toSave ? undefined : 'Ändra ett tecken eller ett lagnamn först'}
            style={{ ...btnPrimary, opacity: toSave && !busy ? 1 : 0.4, cursor: toSave && !busy ? 'pointer' : 'default' }}>
            {saving ? 'Bygger om…' : 'Spara och bygg om'}
          </button>
        )}
        {p?.open && !p.seeded && (
          <button onClick={accept} disabled={!canAccept}
            style={{ ...btnPrimary, background: exception ? T.amber : T.accent,
                     opacity: canAccept ? 1 : 0.4, cursor: canAccept ? 'pointer' : 'default' }}>
            {running ? 'Bygger…' : exception ? 'Skapa ändå' : 'Skapa omgången'}
          </button>
        )}
      </div>
      {statsOf != null && <MatchStats matches={matches} at={statsOf} onMove={setStatsOf} onClose={() => setStatsOf(null)} />}
    </Dialog>
  );
}

// "lör 21 nov 15:00" in Stockholm time
function dayDateTimeSv(d: Date): string {
  const wd = d.toLocaleDateString('sv-SE', { timeZone: STOCKHOLM_TZ, weekday: 'short' }).replace('.', '');
  return `${wd} ${dayMonth(stockholmDateFmt.format(d))} ${stockholmTimeFmt.format(d)}`;
}

function formatKickoff(kickoffUtc: string | null, couponDate: string): string {
  if (!kickoffUtc) return '–';
  const d = new Date(kickoffUtc.endsWith('Z') ? kickoffUtc : `${kickoffUtc}Z`);
  // a kickoff on another day than the coupon's: "fre 20 nov 20:00"
  return stockholmDateFmt.format(d) !== couponDate ? dayDateTimeSv(d) : stockholmTimeFmt.format(d);
}

// Kickoff/live-score cell: a live or just-finished Svenska Spel score (polled every
// few minutes by fetch_livescores.py — informational only, the week is still
// scored manually from the official result) takes over from the static
// kickoff time once the match state isn't 'pre' any more.
// `covered` is the selected system's signs for this match; the score turns
// green while its current 1/X/2 is among them.
function KickoffCell({ match, couponDate, covered }: { match: StrykMatch; couponDate: string; covered?: string }) {
  const live = match.live;
  if (!live || live.state === 'pre') {
    return <>{formatKickoff(match.kickoff_utc, couponDate)}</>;
  }
  const isLive = live.state === 'in';
  const label = live.detail ?? live.description ?? '';
  const title = live.updated_at
    ? `${live.description ?? ''} · Svenska Spel, uppdaterat ${stockholmTimeFmt.format(new Date(live.updated_at))}`
    : undefined;
  const h = live.home_score, a = live.away_score;
  const sign = h == null || a == null ? null : h > a ? '1' : h < a ? '2' : 'X';
  const onPick = sign != null && !!covered?.includes(sign);
  return (
    <span title={title} style={{ color: onPick ? T.good : isLive ? T.bad : T.muted, fontWeight: 700, whiteSpace: 'nowrap' }}>
      {isLive && <span role="img" aria-label="pågår" style={{ display: 'inline-block', width: 6, height: 6, borderRadius: '50%', background: T.bad, marginRight: 5, verticalAlign: 'middle' }} />}
      {h != null && a != null && <>{h}–{a}</>}
      <span style={{ color: T.muted, fontSize: 11, marginLeft: 4, fontWeight: 400 }}>{label}</span>
    </span>
  );
}
// A match's 1/X/2 as it stands: the official result once the week is scored,
// else the live score (in play or finished); null while not started.
function currentSign(match: StrykMatch | undefined, resultRow: string | null): string | null {
  if (!match) return null;
  if (resultRow) return resultRow[match.match_idx - 1] ?? null;
  const live = match.live;
  if (!live || live.state === 'pre' || live.home_score == null || live.away_score == null) return null;
  return live.home_score > live.away_score ? '1' : live.home_score < live.away_score ? '2' : 'X';
}

// Guarantee strength colour: the generated systems sit at 90%+; under 75% the
// floor, not the conditions, is doing most of the reducing.
function guaranteeColour(g: number): string {
  return g >= 0.895 ? T.good : g >= 0.745 ? T.amber : T.bad;
}

// "17.6 Mkr"
function mkr(v: number): string {
  return `${(v / 1e6).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} Mkr`;
}

// The week's turnover for the Omsättning tile: the real figure once the draw has closed,
// with our estimate under it; before that, the estimate alone. null = neither is known.
function turnoverFacts(week: WeekDetail['week']): { value: string; sub: string; title: string } | null {
  const est = week.turnover_est, real = week.turnover;
  const how = week.turnover_rule === 'model' ? 'uppskattad från matcherna och jackpotten' : 'uppskattad från förra omgången';
  if (real != null) {
    return {
      value: mkr(real),
      sub: est != null ? `vi uppskattade ${mkr(est)} (${est >= real ? '+' : '−'}${Math.abs(Math.round(100 * (est / real - 1)))} %)` : 'slutlig',
      title: est != null ? `Slutlig omsättning. Vår uppskattning var ${how}.` : 'Slutlig omsättning',
    };
  }
  if (est == null) return null;
  return { value: `≈ ${mkr(est)}`, sub: 'uppskattning', title: `Slutlig omsättning ${how}; den riktiga siffran visas när omgången stängt` };
}

// "Lördag 21 november" from the coupon date
function weekdayDateSv(iso: string): string {
  const s = new Date(`${iso}T12:00:00Z`).toLocaleDateString('sv-SE', { timeZone: STOCKHOLM_TZ, weekday: 'long', day: 'numeric', month: 'long' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}
// "lör 14:32" in Stockholm time from a UTC timestamp (with or without the Z)
function dayTimeSv(utc: string): string {
  const d = new Date(utc.endsWith('Z') ? utc : `${utc}Z`);
  return `${d.toLocaleDateString('sv-SE', { timeZone: STOCKHOLM_TZ, weekday: 'short' }).replace('.', '')} ${stockholmTimeFmt.format(d)}`;
}

// "senast ändrad 14:32": when Svenska Spel's live forecast last changed, in Stockholm time
function forecastTime(updated: string | null | undefined): string | null {
  return updated ? stockholmTimeFmt.format(new Date(updated)) : null;
}

// "If it ended now" for the selected system: Svenska Spel's live payout per tier,
// our rows on the live row, what they would win, and the net after the stake.
function LiveValueBox({ lv, couponId }: { lv: LiveValue; couponId: string }) {
  const c = lv.coupons?.[String(couponId)];
  if (!lv.tiers || !c) return null;
  const cell: React.CSSProperties = { ...tnum, padding: '8px 10px', textAlign: 'right', whiteSpace: 'nowrap', borderTop: `1px solid ${T.line}` };
  const head: React.CSSProperties = { ...lblStyle, ...cell, borderTop: 'none' };
  const updated = forecastTime(lv.updated);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 340 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'baseline' }}>
        <h2 style={{ ...h2, fontSize: 16 }}>Om det slutade nu</h2>
        <span title="Raden som den står nu" style={{ ...tnum, fontFamily: T.fontHead, letterSpacing: '.2em', fontWeight: 600 }}>{lv.row}</span>
        {updated && <span style={{ fontSize: 12, color: T.muted }}>senast ändrad {updated}</span>}
      </div>
      <table style={{ borderCollapse: 'collapse', fontSize: 13, width: '100%' }}>
        <thead>
          <tr>
            <th style={{ ...head, textAlign: 'left' }}>Nivå</th>
            <th style={head}>Svenska Spel ger</th>
            <th style={head}>Våra rader</th>
            <th style={head}>Vinst</th>
          </tr>
        </thead>
        <tbody>
          {(['13', '12', '11', '10'] as const).map(t => {
            const tier = lv.tiers![t] ?? { value: 0, winners: 0 };
            const ours = c.tiers[t] ?? { rows: 0, winnings: 0 };
            return (
              <tr key={t}>
                <td style={{ ...cell, textAlign: 'left', fontWeight: 600 }}>{t} rätt</td>
                <td style={{ ...cell, color: tier.winners ? T.text : T.muted }}
                  title={tier.winners ? `${tier.winners.toLocaleString('sv-SE')} rader i hela landet` : undefined}>
                  {tier.winners ? sek(tier.value) : 'ingen har den'}
                </td>
                <td style={{ ...cell, color: ours.rows ? T.text : T.muted, fontWeight: ours.rows ? 700 : 400 }}>{ours.rows}</td>
                <td style={{ ...cell, color: ours.winnings ? T.good : T.muted }}
                  title={ours.winnings == null ? 'Vi har den här nivån men ingen annan i landet har den, så värdet är okänt' : undefined}>
                  {ours.winnings == null ? '–' : sek(ours.winnings, '0 kr')}
                </td>
              </tr>
            );
          })}
          <tr style={{ fontWeight: 700 }}>
            <td style={{ ...cell, textAlign: 'left', borderTop: `1px solid ${T.lineStrong}` }}>Netto</td>
            <td style={{ ...cell, borderTop: `1px solid ${T.lineStrong}`, color: T.muted, fontSize: 12, fontWeight: 400 }} colSpan={2}>
              vunnet {sek(c.winnings, '0 kr')} − insats {sek(c.cost)}
            </td>
            <td style={{ ...cell, borderTop: `1px solid ${T.lineStrong}`, color: c.net >= 0 ? T.good : T.bad }}>
              {signedKr(c.net)}{c.unknown ? ' +?' : ''}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
// The week view's sign chips (1 X 2) for the selected system: covered signs filled in the
// sign blue; in a U-system a guard takes its condition group's colour (GROUP_COLOUR, the
// no-condition 'yellow' set drawn blue) and its U-sign the bar. Where the match stands
// now (or ended) is outlined; uncovered signs are dark with faint text.
function SystemSigns({ pick, now, groupColour, uSign }: {
  pick: Pick | undefined; now: string | null; groupColour?: string; uSign?: string;
}) {
  if (!pick) return <span style={{ color: T.faint }}>–</span>;
  const guarded = pick.outcomes.length > 1;
  return (
    <span style={{ display: 'flex', gap: 4 }}
      title={`${REASON_LABEL[pick.reason] ?? pick.reason}${guarded && uSign ? ` · U-tecken ${uSign}` : ''}`}>
      {OUTCOMES.map(o => {
        const on = pick.outcomes.includes(o);
        const bg = !on ? SIGN_OFF : guarded && groupColour ? groupColour : T.sign;
        // green and orange are light: dark text on them
        const darkText = on && guarded && (groupColour === GROUP_COLOUR.green || groupColour === GROUP_COLOUR.orange);
        const isU = on && guarded && o === uSign;
        return (
          <span key={o} style={{
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 24, boxSizing: 'border-box',
            borderRadius: 5, fontSize: 12, fontWeight: 700, background: bg, color: !on ? T.faint : darkText ? T.ink : '#fff',
            borderBottom: isU ? U_SIGN_BAR : 'none', outline: now === o ? `2px solid ${T.text}` : 'none', outlineOffset: 1,
          }}>{o}</span>
        );
      })}
    </span>
  );
}

// One chip for every system (the Live view). A spike is blue; in a guarded match the covered
// signs take `bg` (the reduction group's colour in the U-systems, the guard type's colour
// otherwise) and the U-sign (base) carries a bar under it. The current sign is outlined.
function SignChip({ pick, bg, base, final }: { pick: Pick | undefined; bg: string; base: string | undefined; final: string | null }) {
  if (!pick) return <span style={{ color: T.faint }}>–</span>;
  const guarded = pick.outcomes.length > 1;
  return (
    <span title={`${REASON_LABEL[pick.reason] ?? pick.reason}${pick.alt_value != null ? ` · alternativvärde ${pick.alt_value.toFixed(2).replace('.', ',')}×` : ''}`}>
      {OUTCOMES.map(o => {
        const inPick = pick.outcomes.includes(o);
        const isU = guarded && o === base;
        return (
          <span key={o} style={{
            display: 'inline-block', width: 18, height: 20, lineHeight: isU ? '14px' : '20px', boxSizing: 'border-box',
            textAlign: 'center', margin: '0 1px', borderRadius: 3, fontSize: 12, fontWeight: 700,
            background: !inPick ? 'transparent' : guarded ? bg : REASON_COLOUR.spike,
            color: !inPick ? T.faint : T.ink,
            borderBottom: isU ? U_SIGN_BAR : 'none',
            outline: final === o ? `2px solid ${T.text}` : 'none',
          }}>{o}</span>
        );
      })}
    </span>
  );
}

// What a reduced (U or P) system's played rows rely on: base row, frame, each
// condition group with its U-signs correct so far, the payout condition and the
// guarantee. Shared by the selected-system view and the Live view.
// The system's conditions at a glance, next to its title (2026-11-23, user request): one chip per
// group ("1–2 av 4", with the count so far once matches are decided), the payout cut and the
// guarantee. The full explanation stays in ConditionsPanel further down.
function ConditionChips({ sys, detail }: { sys: Coupon; detail: WeekDetail }) {
  const red = sys.reduction;
  if (!red) return null;
  const payout = red.kind === 'payout';
  const cut = red.cut ?? red.floor ?? 0;
  const top = red.ceiling_cut ?? null;
  const g13 = payout ? null : sys.conditions?.guarantee ?? red.guarantee ?? null;
  const chipBox: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 10px', borderRadius: 7, background: T.inset,
    border: `1px solid ${T.line}`, fontSize: 12, whiteSpace: 'nowrap',
  };
  return (
    <div aria-label="Systemets villkor" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
      {(red.groups ?? []).map(g => {
        const signs = g.matches.map(i => currentSign(detail.matches.find(x => x.match_idx === i), detail.week.result_row));
        const decided = signs.filter(x => x != null).length;
        const correct = g.matches.filter((i, k) => signs[k] === g.base[String(i)]).length;
        const holds = correct >= g.min_correct && correct <= g.max_correct;
        return (
          <span key={g.colour} style={chipBox}
            title={`${PICKER_GROUP_NAME[g.colour] ?? g.colour} grupp, match ${g.matches.join(', ')}: ${g.min_correct}–${g.max_correct} av gruppens ${g.n} U-tecken ska vara rätt`}>
            <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 2, background: GROUP_COLOUR[g.colour] }} />
            <span>{PICKER_GROUP_NAME[g.colour] ?? g.colour} <b style={tnum}>{g.min_correct}–{g.max_correct} av {g.n}</b></span>
            {decided > 0 && (
              <b style={{ ...tnum, color: holds ? T.good : T.bad }}>
                · {correct} rätt{decided < g.n ? ` (${g.n - decided} kvar)` : holds ? ', håller' : ', håller inte'}
              </b>
            )}
          </span>
        );
      })}
      {(red.floor || top != null) && (
        <span style={chipBox} title="Varje spelad rad beräknas ge så här mycket vid 13 rätt">
          Utdelning{' '}
          <b style={tnum}>{top != null && !cut ? `högst ${kShortSv(top)}` : top != null ? `${kShortSv(cut)}–${kShortSv(top)}` : `minst ${kShortSv(cut)}`}</b>
        </span>
      )}
      {g13 != null && (
        <span style={chipBox} title="När gruppvillkoren håller: andelen fall där systemet har 13 rätt (viktat med matchernas chanser)">
          Garanti <b style={{ ...tnum, color: guaranteeColour(g13) }}>{pctSv(g13)}</b>
        </span>
      )}
    </div>
  );
}

function ConditionsPanel({ sys, detail }: { sys: Coupon; detail: WeekDetail }) {
  const cond = sys.conditions;
  if (!cond) return null;
  const payout = sys.reduction?.kind === 'payout';
  const groups = sys.reduction?.groups ?? [];
  // one line per condition, a hairline between them
  const condRow: React.CSSProperties = { fontSize: 14, padding: '7px 0', borderTop: `1px solid ${T.line}` };
  const note: React.CSSProperties = { color: T.muted, fontSize: 13 };
  const teamOf = (i: number, sign: string) => {
    const mm = detail.matches.find(x => x.match_idx === i);
    return mm ? (sign === '1' ? mm.home : sign === '2' ? mm.away : `${mm.home}–${mm.away} oavgjort`) : `match ${i}`;
  };
  return (
    <div style={{ fontSize: 13, lineHeight: 1.6 }}>
      <div style={{ ...lblStyle, marginBottom: 4 }}>Villkor — 13 rätt när alla håller</div>
      <div style={{ paddingBottom: 6 }}>Grundrad <b style={{ ...tnum, letterSpacing: 2 }}>{cond.base_row}</b>
        <span style={{ color: T.muted }}> · ramen {cond.frame_rows} rader · {cond.rows} spelas</span></div>
      {payout
        ? <div style={condRow}><Swatch colour={GROUP_COLOUR.yellow} />Tecken: resultatet är en av ramens {cond.frame_rows} rader</div>
        : sys.reduction
        ? <div style={condRow}><Swatch colour={GROUP_COLOUR.yellow} />Blått (matematiskt, inget villkor): {(sys.reduction.yellow ?? []).length} matcher</div>
        : <div style={condRow}><Swatch colour={GROUP_COLOUR.yellow} />Matematiskt: alla kombinationer av tecknen spelas</div>}
      {groups.map(g => {
        // U-signs correct so far: official result once scored, else the live scores
        const signs = g.matches.map(i => currentSign(detail.matches.find(x => x.match_idx === i), detail.week.result_row));
        const decided = signs.filter(x => x != null).length;
        const correct = g.matches.filter((i, k) => signs[k] === g.base[String(i)]).length;
        const holds = correct >= g.min_correct && correct <= g.max_correct;
        return (
          <div key={g.colour} style={condRow}>
            <Swatch colour={GROUP_COLOUR[g.colour]} />{PICKER_GROUP_NAME[g.colour] ?? g.colour} ({TIER_LABEL[g.tier] ?? g.tier}):{' '}
            {g.matches.map(i => teamOf(i, g.base[String(i)])).join(', ')}
            {' '}— <b>{g.min_correct}–{g.max_correct} av {g.n} rätt</b>
            {decided > 0 && (
              <span title={decided < g.n ? `${g.n - decided} av gruppens matcher har inte startat` : undefined}>
                {' · '}<b style={{ ...tnum, color: holds ? T.good : T.bad }}>{correct}/{g.n} {holds ? 'håller' : 'håller inte'}</b>
                {decided < g.n && <span style={note}> ({g.n - decided} kvar att spela)</span>}
              </span>
            )}
          </div>
        );
      })}
      {sys.reduction && !payout && sys.reduction.floor != null && groups.length === 0 && sys.reduction.frame_rows > sys.reduction.kept && (
        <div style={{ ...condRow, color: T.muted }}>Inget gruppvillkor behövs; utdelningsgolvet väljer raderna på egen hand.</div>
      )}
      {sys.reduction && (sys.reduction.floor || sys.reduction.ceiling_cut != null) && (() => {
        // the payout floor as a condition of its own: the row as it stands must have
        // projected at least the cut, or it was never among the played rows
        const cut = sys.reduction.cut ?? sys.reduction.floor ?? 0;
        const top = sys.reduction.ceiling_cut ?? null;
        const floor = sys.reduction.floor ?? 0;
        const proj = detail.week.row_projection;
        const inside = proj != null && proj >= cut && (top == null || proj <= top);
        return (
          <div style={condRow}>
            <Swatch colour={T.bad} />Utdelning: raden beräknas ge{' '}
            {top != null && !cut ? <>högst <b>{kShortSv(top)}</b></>
              : top != null ? <>mellan <b>{kShortSv(cut)}</b> och <b>{kShortSv(top)}</b></> : <>minst <b>{kShort(Math.round(cut))}</b></>}
            {payout && cut < floor && (
              <span style={note}>
                {' '}({Math.round((sys.reduction.floor_margin ?? 1) * 100)} % av lägsta utdelningen {kShort(floor)})
              </span>
            )}
            {!payout && cut < floor && (
              <span style={note}>
                {' '}(golvet {kShortSv(floor)}{sys.reduction.ceiling ? `, taket ${kShortSv(sys.reduction.ceiling)},` : ''} med marginal)
              </span>
            )}
            {payout && sys.reduction.max_dividend != null && (
              <span style={{ ...note, ...tnum }} title="Beräknad 13-rättsutdelning för de spelade raderna (uppskattning)">
                {' · '}beräknat lägst {sek(sys.reduction.min_dividend)}
                {sys.reduction.median_dividend != null && <> · median {sek(sys.reduction.median_dividend)}</>}
                {' '}· högst {sek(sys.reduction.max_dividend)}
              </span>
            )}
            {proj != null && (
              <span title="Vad raden som den står nu beräknades ge för 13 rätt med de sparade folket-procenten och potten (en uppskattning, typiskt ±50 %)">
                {' · '}raden nu <b style={{ ...tnum, color: inside ? T.good : T.bad }}>{kShortSv(proj)} {inside ? 'inom' : 'utanför'}</b>
              </span>
            )}
          </div>
        );
      })()}
      {cond.guarantee != null && sys.reduction && (
        <div style={condRow} title="Viktat med matchernas chanser. Under 100 % bara när utdelningsgolvet stryker rader som gruppvillkoren tillåter.">
          När {groups.length ? 'gruppvillkoren håller' : 'resultatet ligger i ramen'}: 13 rätt i{' '}
          <b style={{ ...tnum, color: guaranteeColour(cond.guarantee) }}>{pctSv(cond.guarantee)} av fallen</b>
        </div>
      )}
      {sys.reduction && sys.reduction.floor == null && (
        <div style={condRow}>Utdelning: beräknad 13-rättsutdelning <b>{sek(sys.reduction.min_dividend)}</b> till <b>{sek(sys.reduction.max_dividend)}</b>
          {sys.reduction.median_dividend != null && <> · median <b>{sek(sys.reduction.median_dividend)}</b></>}
          <span style={{ color: T.muted }}> (vår uppskattning, inget utdelningsgolv)</span></div>
      )}
    </div>
  );
}

// The Live view (2026-10-10, user request): every system played this round side by
// side while it is being played — the locked generated systems and every custom one.
// Folket, the live score and each system's signs; under match 13 how many matches
// each base system (the signs before reduction) covers so far. The conditions of the
// U- and P-systems open one at a time from a button named after the system.
// Below that (2026-10-18, user request) "if it ended now": per tier what a row pays
// now and each system's rows on it, then each system's winnings and net — from
// Svenska Spel's live forecast, which counts unstarted matches as 0-0 draws.
function LiveView({ detail, coupons, lv, onStats }: { detail: WeekDetail; coupons: Coupon[]; lv: LiveValue | null; onStats: (match_idx: number) => void }) {
  const narrow = useNarrow();
  const lead = narrow ? 1 : 3;                     // the columns before the systems, after the number
  const [open, setOpen] = useState<string[]>([]);
  const toggle = (t: string) => setOpen(o => o.includes(t) ? o.filter(x => x !== t) : [...o, t]);
  const withConds = coupons.filter(c => c.reduction && c.conditions);
  const now = new Map(detail.matches.map(m => [m.match_idx, currentSign(m, detail.week.result_row)]));
  const picks = new Map(coupons.map(c => [c.system_type, new Map(c.picks.map(pk => [pk.match_idx, pk]))]));
  const th: React.CSSProperties = { ...lblStyle, padding: '6px 12px', textAlign: 'left', whiteSpace: 'nowrap' };
  const td: React.CSSProperties = { padding: '6px 12px', whiteSpace: 'nowrap', borderTop: `1px solid ${T.line}`, verticalAlign: 'middle' };
  const sumTd: React.CSSProperties = { ...td, borderTop: `1px solid ${T.lineStrong}` };   // first row of a summary block
  const rowLabel: React.CSSProperties = { fontSize: 12, color: T.muted };
  // The selected system (2026-11-01, user request): click a system's name; its column gets a
  // frame and the live scores turn green / red by its signs (the base system), as in the week view.
  const [selPicked, setSel] = useState<string | null | undefined>(undefined);   // undefined = not chosen yet
  const sel = selPicked === undefined ? coupons[0]?.system_type ?? null
    : coupons.some(c => c.system_type === selPicked) ? selPicked : null;
  const selPicks = sel ? picks.get(sel) : undefined;
  const lastRow = lv?.live && lv.tiers ? 'won' : 'correct';     // the frame's bottom edge
  const ring = (c: Coupon, edge?: 'top' | 'bottom'): React.CSSProperties => c.system_type !== sel ? {} : {
    boxShadow: [`inset 2px 0 0 ${T.accent}`, `inset -2px 0 0 ${T.accent}`,
                ...(edge === 'top' ? [`inset 0 2px 0 ${T.accent}`] : edge === 'bottom' ? [`inset 0 -2px 0 ${T.accent}`] : [])].join(', '),
  };
  return (
    <div style={{ ...card, padding: 16, overflowX: 'auto' }}>
      {withConds.length > 0 && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{ ...lblStyle, marginRight: 4 }}>Villkor</span>
          {withConds.map(c => {
            const on = open.includes(c.system_type);
            return (
              <button key={c.id} onClick={() => toggle(c.system_type)} aria-expanded={on} aria-controls={`live-cond-${c.id}`}
                style={{ ...chip(on), height: 36 }}>
                {customLabel(c)}{' '}
                <span aria-hidden="true" style={{ display: 'inline-block', transition: 'transform 250ms ease', transform: on ? 'rotate(180deg)' : 'none' }}>▾</span>
              </button>
            );
          })}
        </div>
      )}
      {/* always rendered, so opening and closing can slide: the grid row grows from 0fr to 1fr */}
      {withConds.map(c => {
        const on = open.includes(c.system_type);
        return (
          <div key={c.id} id={`live-cond-${c.id}`} aria-hidden={!on}
            style={{ display: 'grid', gridTemplateRows: on ? '1fr' : '0fr', opacity: on ? 1 : 0,
                     transition: 'grid-template-rows 300ms ease, opacity 300ms ease' }}>
            <div style={{ overflow: 'hidden', minHeight: 0 }}>
              <div style={{ ...h2, fontSize: 15, marginBottom: 6 }}>{customLabel(c)}</div>
              <div style={{ paddingBottom: 14 }}><ConditionsPanel sys={c} detail={detail} /></div>
            </div>
          </div>
        );
      })}
      {coupons.length === 0 && (
        <div style={{ fontSize: 13, color: T.muted, marginBottom: 8 }}>
          Inget system spelas den här omgången än — markera ett genererat system som spelat eller lägg till ett eget för att följa det här.
        </div>
      )}
      <table className="g-live" style={{ borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr>
            <th style={{ ...th, paddingLeft: 0 }}>#</th>
            <th style={th}>Match</th>
            {!narrow && <th style={th}>Avspark</th>}
            {!narrow && <th style={th}>Folket 1/X/2</th>}
            {coupons.map(c => {
              const on = c.system_type === sel;
              return (
                <th key={c.id} style={{ ...th, padding: 0, ...ring(c, 'top') }}>
                  <button onClick={() => setSel(on ? null : c.system_type)} aria-pressed={on}
                    title={on ? 'Valt: liveresultaten färgas efter det här systemet. Klicka för att välja bort det.'
                              : 'Välj systemet: liveresultaten blir gröna / röda efter dess tecken'}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '6px 12px', whiteSpace: 'nowrap',
                             font: `700 12px ${T.fontBody}`, color: on ? T.text : T.muted }}>
                    {customLabel(c)}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {detail.matches.map(m => {
            const sign = now.get(m.match_idx) ?? null;
            return (
              <tr key={m.match_idx}>
                <td style={{ ...td, ...tnum, paddingLeft: 0, color: T.muted }}>{m.match_idx}</td>
                <td style={{ ...td, ...(narrow ? { paddingLeft: 4, paddingRight: 6 } : {}) }}>
                  <MatchLink onOpen={() => onStats(m.match_idx)}><b>{m.home}</b>{narrow ? <br /> : ' – '}{m.away}</MatchLink>
                  {!narrow && m.league && <span style={{ color: T.muted, fontSize: 11, marginLeft: 6 }}>{m.league}</span>}
                  {!narrow && otherSource(m, detail.matches) && <SourceBadge source={m.prob_source} />}
                  {narrow && <div style={{ ...tnum, fontSize: 12, color: T.muted }}><KickoffCell match={m} couponDate={detail.week.coupon_date} covered={selPicks?.get(m.match_idx)?.outcomes} /></div>}
                </td>
                {!narrow && <td style={{ ...td, ...tnum, color: T.muted }}>
                  <KickoffCell match={m} couponDate={detail.week.coupon_date} covered={selPicks?.get(m.match_idx)?.outcomes} />
                </td>}
                {!narrow && <td style={{ ...td, ...tnum, color: T.muted }}>{triPct(m.folket)}</td>}
                {coupons.map(c => {
                  const pk = picks.get(c.system_type)?.get(m.match_idx);
                  const isU = !!c.reduction && c.reduction.kind !== 'payout';
                  const group = c.reduction?.groups?.find(g => g.matches.includes(m.match_idx));
                  const miss = sign != null && !!pk && !pk.outcomes.includes(sign);
                  return (
                    <td key={c.id} title={miss ? `${customLabel(c)} har förlorat matchen` : undefined}
                      style={{ ...td, background: miss ? T.badTint : undefined, ...ring(c) }}>
                      <SignChip pick={pk} base={group?.base[String(m.match_idx)]} final={sign}
                        bg={isU ? GROUP_COLOUR[group?.colour ?? 'yellow'] : (pk ? REASON_COLOUR[pk.reason] ?? T.muted : T.muted)} />
                    </td>
                  );
                })}
              </tr>
            );
          })}
          {coupons.length > 0 && <tr>
            <td style={sumTd} />
            <td colSpan={lead} style={{ ...sumTd, ...rowLabel }}
                title="Matcher vars nuvarande tecken (liveresultatet, eller resultatet när matchen är slut) finns bland systemets tecken. Räknar grundsystemet, inte bästa raden.">
              Rätt i grundsystemet
            </td>
            {coupons.map(c => {
              const pm = picks.get(c.system_type);
              const decided = detail.matches.filter(m => now.get(m.match_idx) != null);
              const hit = decided.filter(m => pm?.get(m.match_idx)?.outcomes.includes(now.get(m.match_idx)!)).length;
              const left = detail.matches.length - decided.length;
              return (
                <td key={c.id} style={{ ...sumTd, ...tnum, ...ring(c, lastRow === 'correct' ? 'bottom' : undefined) }}>
                  <b style={{ fontSize: 15, color: decided.length === 0 ? T.muted : hit === decided.length ? T.good : T.amber }}>{hit}</b>
                  <span style={rowLabel}> / {decided.length}{left > 0 ? ` · ${left} kvar att spela` : ''}</span>
                </td>
              );
            })}
          </tr>}
          {lv?.live && lv.tiers ? (() => {
            const updated = forecastTime(lv.updated);
            return (
              <>
                <tr>
                  <td style={sumTd} />
                  <td colSpan={lead} style={{ ...sumTd, ...rowLabel }}
                      title="Svenska Spels liveprognos; matcher som inte har startat räknas som 0–0">
                    Om det slutade nu <span style={{ ...tnum, color: T.text, letterSpacing: 1.5, fontWeight: 600, marginLeft: 4 }}>{lv.row}</span>
                    {updated && <span style={{ marginLeft: 6 }}>· senast ändrad {updated}</span>}
                  </td>
                  {/* each system's best row on that live row, whether or not it reaches a paying tier */}
                  {coupons.map(c => {
                    const best = lv.coupons?.[String(c.id)]?.best;
                    return (
                      <td key={c.id} style={{ ...sumTd, fontSize: 12, color: best != null && best >= 10 ? T.good : T.muted, ...ring(c) }}
                          title="Systemets bästa rad på liveraden (matcher som inte startat räknas som oavgjorda)">
                        {best != null && <>bästa rad <b>{best}</b> rätt</>}
                      </td>
                    );
                  })}
                </tr>
                {(['13', '12', '11', '10'] as const).map(t => {
                  const tier = lv.tiers![t] ?? { value: 0, winners: 0 };
                  return (
                    <tr key={t}>
                      <td style={td} />
                      <td colSpan={lead} style={{ ...td, fontSize: 12 }}>
                        <span style={{ display: 'inline-block', minWidth: 52, fontWeight: 600 }}>{t} rätt</span>
                        <span style={{ ...tnum, color: tier.winners ? T.text : T.muted }}
                              title={tier.winners ? `${tier.winners.toLocaleString('sv-SE')} rader i hela landet` : undefined}>
                          {tier.winners ? `${sek(tier.value)} per rad` : 'ingen har den'}
                        </span>
                      </td>
                      {coupons.map(c => {
                        const ours = lv.coupons?.[String(c.id)]?.tiers[t] ?? { rows: 0, winnings: 0 };
                        return (
                          <td key={c.id} style={{ ...td, ...tnum, color: ours.rows ? T.text : T.muted, fontWeight: ours.rows ? 700 : 400, ...ring(c) }}
                              title={ours.rows ? (ours.winnings == null ? 'Vi har den här nivån men ingen annan i landet har den, så värdet är okänt'
                                                                        : `${ours.rows} × ${sek(tier.value)} = ${sek(ours.winnings)}`) : undefined}>
                            {ours.rows}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
                {coupons.length > 0 && <tr>
                  <td style={sumTd} />
                  <td colSpan={lead} style={{ ...sumTd, ...rowLabel }}>Vunnet nu · netto efter insats</td>
                  {coupons.map(c => {
                    const v = lv.coupons?.[String(c.id)];
                    if (!v) return <td key={c.id} style={{ ...sumTd, ...ring(c, 'bottom') }} />;
                    return (
                      <td key={c.id} style={{ ...sumTd, ...tnum, ...ring(c, 'bottom') }}
                          title={`vunnet ${sek(v.winnings, '0 kr')} − insats ${sek(v.cost)}`}>
                        <b style={{ color: v.winnings > 0 ? T.good : T.muted }}>{sek(v.winnings, '0 kr')}</b>
                        <div style={{ fontSize: 12, color: netColour(v.net) }}>{signedKr(v.net)}{v.unknown ? ' +?' : ''}</div>
                      </td>
                    );
                  })}
                </tr>}
              </>
            );
          })() : (
            <tr>
              <td style={sumTd} />
              <td colSpan={lead + coupons.length} style={{ ...sumTd, ...rowLabel }}>
                {lv?.reason ? `Utdelning just nu: ${lv.reason}` : 'Utdelningen just nu visas när första matchen har startat.'}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <p style={{ margin: '10px 0 0', fontSize: 12, color: T.muted, lineHeight: 1.5 }}>
        Inramat tecken = där matchen står nu (eller resultatet). Röd cell = systemet har förlorat matchen.
        Klicka på ett systems namn för att välja det: liveresultaten blir gröna när systemet har det aktuella tecknet, röda annars.
      </p>
    </div>
  );
}

function signedKr(v: number): string {
  return `${v >= 0 ? '+' : '−'}${sek(Math.abs(v))}`;
}
function netColour(v: number): string {
  return v > 0 ? T.good : v < 0 ? T.bad : T.muted;
}
export default function Stryktipset({ game = 'stryktipset' }: { game?: Game }) {
  const info = GAME_INFO[game];
  const narrow = useNarrow();
  const [shown, setShown] = useState(false);              // narrow: the system instead of the list
  const [rowsOf, setRowsOf] = useState<{ name: string; rows: string } | null>(null);
  const [weeksData, setWeeksData] = useState<WeeksResponse | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  // 'week' = the selected week's systems and matches;
  // 'live' = every played system of a pending week side by side (LiveView).
  const [view, setView] = useState<'week' | 'live'>('week');
  const [activeSystem, setActiveSystem] = useState<string | null>(null);
  const [olderOpen, setOlderOpen] = useState(false);     // round chips beyond the newest 6
  const [adjustOpen, setAdjustOpen] = useState(false);   // "Justera systemet" (the sliders)
  const [scoreOpen, setScoreOpen] = useState(false);     // manual scoring form (fallback)
  const [detail, setDetail] = useState<WeekDetail | null>(null);
  const [liveValue, setLiveValue] = useState<LiveValue | null>(null);
  // Once the first match has kicked off, systems are frozen: edit / delete / refresh
  // are disabled and the "+" editor still opens for trying things out, but can't save.
  // Re-evaluated whenever the week is refetched (every 60 s while it's pending).
  const roundStarted = useMemo(() => {
    if (!detail) return false;
    if (detail.week.status === 'scored') return true;
    const now = Date.now();
    return detail.matches.some(m => m.kickoff_utc != null
      && new Date(m.kickoff_utc.endsWith('Z') ? m.kickoff_utc : `${m.kickoff_utc}Z`).getTime() <= now);
  }, [detail]);
  const [msg, setMsg] = useState<string | null>(null);
  // Payout-floor slider (reduced systems, pending week): preview is the
  // recompute at `floorDraft`; null = showing the stored coupon.
  const [floorDraft, setFloorDraft] = useState<number | null>(null);
  const [guarDraft, setGuarDraft] = useState<number | null>(null);   // min guarantee slider (0-1), null = the stored one
  const [spikesDraft, setSpikesDraft] = useState<number | null>(null); // min spikes select, null = the stored one
  const [maxSpikesDraft, setMaxSpikesDraft] = useState<number | null>(null); // max spikes select, null = the stored one
  const [ceilDraft, setCeilDraft] = useState<number | null>(null);     // max payout as a multiple of the min payout (0 = none)
  const [preview, setPreview] = useState<Coupon | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewErr, setPreviewErr] = useState<string | null>(null);   // the server's reason a slider setting is impossible
  // Score entry
  const [resultRow, setResultRow] = useState('');
  const [divs, setDivs] = useState({ d13: '', d12: '', d11: '', d10: '', turnover: '' });
  // Custom (user-authored) system picker: toggle 1/X/2 per match yourself.
  // Name is never typed — it's derived from the shape (see pickerDerivedName):
  // "M{full}-{half}-{lines}" for a mathematical coupon, or just the chosen
  // kind itself for a static reduction system (e.g. "R0-7-16").
  const [picker, setPicker] = useState<PickerState | null>(null);
  // the editor as it was opened: leaving it asks only when something has been changed
  const opened = useRef<PickerState | null>(null);
  if (!picker) opened.current = null; else opened.current ??= picker;
  const [pickerPreview, setPickerPreview] = useState<CustomPreview | null>(null);
  const [pickerBase, setPickerBase] = useState<CustomPreview | null>(null);   // the figures of the system as it was opened
  const [pickerPreviewErr, setPickerPreviewErr] = useState<string | null>(null);
  const [pickerBusy, setPickerBusy] = useState(false);
  const [pickerErr, setPickerErr] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const loadDrafts = useCallback(() => {
    if (!selected) { setDrafts([]); return; }
    fetch(`${API}/week/${selected}/drafts?game=${game}`).then(r => r.ok ? r.json() : []).then(setDrafts).catch(() => setDrafts([]));
  }, [selected, game]);
  useEffect(() => { loadDrafts(); }, [loadDrafts]);
  // The "+" overlay that previews and seeds the next round
  const [nextOpen, setNextOpen] = useState(false);
  const [statsOf, setStatsOf] = useState<number | null>(null);   // the match whose statistics are open

  const loadTop = useCallback(async () => {
    const w = await fetch(`${API}/weeks?game=${game}`).then(r => r.json());
    setWeeksData(w);
    setSelected(s => s && w.weeks.some((x: WeekRow) => x.coupon_date === s) ? s : w.weeks[0]?.coupon_date ?? null);
  }, [game]);

  useEffect(() => { loadTop(); }, [loadTop]);
  useBack(narrow && shown, () => setShown(false));
  useBack(view === 'live', () => setView('week'));
  useEffect(() => { setShown(false); }, [selected]);

  const onNextSeeded = useCallback(async (couponDate: string, message?: string) => {
    setNextOpen(false);
    await loadTop();
    setSelected(couponDate);
    setView('week');
    setMsg(message ?? `${info.title} ${couponDate} är klar.`);
    // the week may already be the selected one: its systems were just rebuilt
    setFloorDraft(null); setGuarDraft(null); setSpikesDraft(null); setCeilDraft(null); setPreview(null);
    fetch(`${API}/week/${couponDate}?game=${game}`).then(r => r.json()).then(setDetail);
  }, [loadTop, info.title, game]);

  useEffect(() => {
    if (!selected) { setDetail(null); return; }
    fetch(`${API}/week/${selected}?game=${game}`).then(r => r.json()).then(setDetail);
  }, [selected, game]);

  // Live scores are polled server-side every few minutes (fetch_livescores.py);
  // re-fetch the week here so the UI picks them up without a manual reload.
  // Stops once the week is scored — nothing left to update.
  useEffect(() => {
    if (!selected || detail?.week.status === 'scored') return;
    const t = setInterval(() => {
      fetch(`${API}/week/${selected}?game=${game}`).then(r => r.json()).then(setDetail);
    }, 60_000);
    return () => clearInterval(t);
  }, [selected, game, detail?.week.status]);
  // something changed outside this page: a sync, a live score, the result
  useEffect(() => onChanged(() => {
    loadTop();
    loadDrafts();
    if (selected) fetch(`${API}/week/${selected}?game=${game}`).then(r => r.ok ? r.json() : null).then(d => { if (d) setDetail(d); });
  }), [selected, game, loadTop, loadDrafts]);

  // "If it ended now" (Svenska Spel's live forecast, cached a minute server-side):
  // fetched with the week and on the same 60 s poll, only while the week is pending.
  useEffect(() => {
    setLiveValue(null);
    if (!selected || !detail || detail.week.status === 'scored') return;
    const load = () => fetch(`${API}/week/${selected}/live_value?game=${game}`)
      .then(r => r.ok ? r.json() : null).then(v => setLiveValue(v)).catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [selected, game, detail?.week.status, detail?.week.coupon_date]);

  const submitScore = async () => {
    if (!selected) return;
    const row = resultRow.toUpperCase().replace(/\s/g, '');
    if (row.length !== 13 || [...row].some(c => !'1X2'.includes(c))) {
      setMsg('Resultatraden måste vara 13 tecken 1 / X / 2'); return;
    }
    const num = (s: string) => s.trim() === '' ? 0 : parseFloat(s.replace(',', '.'));
    const res = await fetch(`${API}/week/${selected}/score?game=${game}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        result_row: row,
        dividend_13: num(divs.d13), dividend_12: num(divs.d12),
        dividend_11: num(divs.d11), dividend_10: num(divs.d10),
        turnover: divs.turnover.trim() === '' ? null : num(divs.turnover),
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setMsg(`Rättningen misslyckades: ${err.detail ?? res.status}`);
      return;
    }
    setMsg('Veckan är rättad');
    setResultRow('');
    setDivs({ d13: '', d12: '', d11: '', d10: '', turnover: '' });
    loadTop();
    fetch(`${API}/week/${selected}?game=${game}`).then(r => r.json()).then(setDetail);
  };

  useEffect(() => { setFloorDraft(null); setGuarDraft(null); setSpikesDraft(null); setMaxSpikesDraft(null); setCeilDraft(null); setPreview(null); }, [selected, activeSystem, game]);

  // The systems list's two groups: played (locked generated in the fixed order, then every
  // custom system) and generated, not played (unlocked, fixed order)
  const playedCoupons = useMemo(() => {
    const cs = detail?.coupons ?? [];
    const gen = cs.filter(c => !c.is_custom && c.locked).sort((a, b) => genRank(a.system_type) - genRank(b.system_type));
    return [...gen, ...cs.filter(c => c.is_custom)];
  }, [detail]);
  const openCoupons = useMemo(() => (detail?.coupons ?? []).filter(c => !c.is_custom && !c.locked)
    .sort((a, b) => genRank(a.system_type) - genRank(b.system_type)), [detail]);
  const storedCoupon = detail?.coupons.find(c => c.system_type === activeSystem)
    ?? playedCoupons[0] ?? openCoupons[0] ?? null;
  // 0 = no payout floor (the generator lowers the standard floor as far as the guarantee needs)
  const storedFloor = storedCoupon?.reduction?.floor ?? 0;
  // a system generated before the guarantee existed has none stored: its slider starts at 0 (no requirement)
  // 90% unless stored otherwise; it only matters once a floor is set (no floor = always 100%)
  const storedGuar = storedCoupon?.reduction?.min_guarantee ?? (storedCoupon?.reduction?.floor ? 0 : 0.9);
  const storedSpikes = storedCoupon?.reduction?.min_spikes ?? 3;
  const storedMaxSpikes = storedCoupon?.reduction?.max_spikes ?? defaultMaxSpikes(storedCoupon?.reduction?.cap);
  const storedCeilX = storedCoupon?.reduction?.ceiling_x ?? 0;   // a system built before the ceiling existed has none
  useEffect(() => {
    const floor = floorDraft ?? storedFloor, guar = guarDraft ?? storedGuar, spikes = spikesDraft ?? storedSpikes;
    const maxSpikes = maxSpikesDraft ?? storedMaxSpikes;
    const ceilX = ceilDraft ?? storedCeilX;
    if (!selected || !storedCoupon?.reduction || floor == null
        || (floor === storedFloor && guar === storedGuar && spikes === storedSpikes && ceilX === storedCeilX
            && maxSpikes === storedMaxSpikes)) { setPreview(null); setPreviewErr(null); setPreviewBusy(false); return; }
    let old = false;
    const sysType = storedCoupon.system_type;
    const t = setTimeout(() => {
      setPreviewBusy(true);
      fetch(`${API}/week/${selected}/reduce?game=${game}&system=${sysType}&floor=${floor}&min_guarantee=${guar}&min_spikes=${spikes}&ceiling_x=${ceilX}&max_spikes=${maxSpikes}`)
        .then(async r => {
          if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.detail ?? `error ${r.status}`); }
          return r.json();
        })
        .then((c: Coupon) => { if (!old) { setPreviewErr(null); setPreview({ ...c, id: storedCoupon.id }); } })
        .catch((e: Error) => { if (!old) { setPreview(null); setPreviewErr(e.message); } })
        .finally(() => { if (!old) setPreviewBusy(false); });
    }, 400);   // a little after the last change, so a slider can be dragged to where it should be first
    return () => { old = true; clearTimeout(t); };
  }, [floorDraft, guarDraft, spikesDraft, maxSpikesDraft, ceilDraft, selected, game, storedCoupon, storedFloor, storedGuar,
      storedSpikes, storedCeilX, storedMaxSpikes]);

  const applyFloor = async () => {
    const floor = floorDraft ?? storedFloor;
    if (!selected || !storedCoupon || floor == null) return;
    const res = await fetch(`${API}/week/${selected}/reduce/apply?game=${game}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ system: storedCoupon.system_type, floor, min_guarantee: guarDraft ?? storedGuar,
                             min_spikes: spikesDraft ?? storedSpikes, ceiling_x: ceilDraft ?? storedCeilX,
                             max_spikes: maxSpikesDraft ?? storedMaxSpikes }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setMsg(`Kunde inte spara: ${err.detail ?? res.status}`); return;
    }
    const out = await res.json();
    setMsg(`${storedCoupon.system_type}: ${out.rows} rader med lägsta utdelning ${Math.round(out.floor / 1000)}k`
      + (out.guarantee != null ? `, garanti ${Math.round(out.guarantee * 100)} %` : '') + ' sparat');
    setFloorDraft(null); setGuarDraft(null); setSpikesDraft(null); setMaxSpikesDraft(null); setCeilDraft(null); setPreview(null);
    loadTop();
    fetch(`${API}/week/${selected}?game=${game}`).then(r => r.json()).then(setDetail);
  };

  const reloadDetail = useCallback(() => {
    if (!selected) return;
    fetch(`${API}/week/${selected}?game=${game}`).then(r => r.json()).then(setDetail);
  }, [selected, game]);

  const openCustomCreate = () => {
    setPickerErr(null);
    setPicker({ editingId: null, draftId: null, draftName: '', kind: 'mathematical', signs: {}, uSign: {}, group: {}, math: [], ranges: {},
                floor: '', minG: '90', minSpikes: 3, maxSpikes: null, maxX: '', cap: '', margin: '100', capPrev: null, skipLow: 0, autoSigns: [], autoGroups: [], autoRanges: [], optMsg: null });
  };

  const openDraft = (d: Draft) => {
    setPickerErr(null);
    setPicker({ editingId: null, kind: 'mathematical', signs: {}, uSign: {}, group: {}, math: [], ranges: {},
                floor: '', minG: '90', minSpikes: 3, maxSpikes: null, maxX: '', cap: '', margin: '100', skipLow: 0,
                autoSigns: [], autoGroups: [], autoRanges: [],
                ...d.state, draftId: d.id, draftName: d.name, capPrev: null, optMsg: null });
  };

  const deleteDraft = async (d: Draft) => {
    await fetch(`${API}/drafts/${d.id}`, { method: 'DELETE' });
    loadDrafts();
  };

  // Open a custom system in the editor, or (copy) a generated one as a new custom system:
  // m7h opens as an M-system, a U-system as a U-system, a P-system as a P-system, with
  // its signs, groups, U-signs, ranges, payout floor and max rows, so saving it unchanged
  // plays the same rows.
  const openCustomEdit = (c: Coupon, copy = false) => {
    const kind = c.is_custom ? c.custom_kind ?? 'mathematical'
      : c.reduction?.kind === 'payout' ? 'payout' : c.reduction ? 'reduced' : 'mathematical';
    const signs: Record<number, string[]> = {};
    for (const p of c.picks) signs[p.match_idx] = OUTCOMES.filter(o => p.outcomes.includes(o));
    setPickerErr(null);
    const uSign: Record<number, string> = {};
    const group: Record<number, string> = {};
    const ranges: Record<string, [number, number]> = {};
    for (const g of kind === 'reduced' ? c.reduction?.groups ?? [] : []) {
      for (const i of g.matches) { group[i] = g.colour; uSign[i] = g.base[String(i)]; }
      ranges[g.colour] = [g.min_correct, g.max_correct];
    }
    // a saved system's guards outside every group open as M, so re-optimising keeps them mathematical
    const math = kind === 'reduced'
      ? Object.keys(signs).map(Number).filter(i => signs[i].length >= 2 && !(i in group))
      : kind in R_SYSTEMS ? c.picks.filter(p => p.reason === 'math').map(p => p.match_idx) : [];
    setPicker({ editingId: copy ? null : c.id, draftId: null, draftName: '', kind, signs, uSign, group, math, ranges,
                floor: c.reduction?.floor ? String(c.reduction.floor) : '',
                // a system saved before the field existed reopens without a target
                minG: c.reduction?.min_guarantee ? String(Math.round(c.reduction.min_guarantee * 100)) : '',
                minSpikes: c.reduction?.min_spikes ?? 3,
                // 13 (the tab's "none") and a missing value open as no maximum
                maxSpikes: c.reduction?.max_spikes != null && c.reduction.max_spikes < 13 ? c.reduction.max_spikes : null,
                maxX: c.reduction?.ceiling && c.reduction.floor ? String(Math.round(c.reduction.ceiling / c.reduction.floor)) : '',
                // a custom U-system stores no max rows; a generated one's cap is there for Optimise
                cap: c.reduction?.cap ? String(c.reduction.cap) : '',
                margin: String(Math.round((kind === 'payout' ? c.reduction?.floor_margin ?? 1 : 1) * 100)),
                capPrev: null, skipLow: kind === 'payout' ? c.reduction?.skip_low ?? 0 : 0,
                autoSigns: [], autoGroups: [], autoRanges: [], optMsg: null });
  };

  // U-sign of a guarded match: the user's choice if still covered, else the
  // model's most likely sign among the covered ones.
  const effectiveUSign = useCallback((idx: number): string | null => {
    const covered = picker?.signs[idx] ?? [];
    if (covered.length < 2) return null;
    const chosen = picker?.uSign[idx];
    if (chosen && covered.includes(chosen)) return chosen;
    const m = detail?.matches.find(x => x.match_idx === idx);
    const probs = m?.blend ?? m?.folket ?? {};
    return [...covered].sort((a, b) => (probs[b] ?? 0) - (probs[a] ?? 0))[0];
  }, [picker, detail]);

  // Condition groups as sent to the API: only guarded members, range clamped to 0..n.
  const pickerGroups = useMemo(() => {
    if (!picker || picker.kind !== 'reduced') return [];
    return PICKER_GROUPS.map(colour => {
      const matches = Object.entries(picker.group)
        .filter(([i, c]) => c === colour && (picker.signs[Number(i)]?.length ?? 0) >= 2)
        .map(([i]) => Number(i)).sort((a, b) => a - b);
      const n = matches.length;
      const [lo, hi] = picker.ranges[colour] ?? [0, n];
      const max = Math.min(hi, n), min = Math.min(lo, max);
      const base: Record<string, string> = {};
      for (const i of matches) base[String(i)] = effectiveUSign(i) ?? '';
      return { colour, matches, base, n, min_correct: min, max_correct: max };
    }).filter(g => g.n > 0);
  }, [picker, effectiveUSign]);

  const setRange = (colour: string, end: 0 | 1, value: number) => {
    setPicker(p => {
      if (!p) return p;
      const g = pickerGroups.find(x => x.colour === colour);
      const cur: [number, number] = g ? [g.min_correct, g.max_correct] : [0, 0];
      cur[end] = value;
      if (cur[0] > cur[1]) cur[end === 0 ? 1 : 0] = value;
      return { ...p, ranges: { ...p.ranges, [colour]: cur }, autoRanges: p.autoRanges.filter(c => c !== colour) };
    });
  };

  const cycleGroup = (idx: number) => {
    setPicker(p => {
      if (!p) return p;
      const cur = p.group[idx];
      const next = cur == null ? PICKER_GROUPS[0] : PICKER_GROUPS[PICKER_GROUPS.indexOf(cur as typeof PICKER_GROUPS[number]) + 1];
      const group = { ...p.group };
      if (next) group[idx] = next; else delete group[idx];
      // while a system is built a new member raises the group's max by one, so a group starts out as "no condition";
      // in one that was whole when opened the conditions are left alone
      // ... and passing through on the way to another colour leaves that group as it was
      const ranges = { ...p.ranges }; let raised = p.raised ?? [];
      if (cur && ranges[cur] && raised.includes(idx)) ranges[cur] = [ranges[cur][0], ranges[cur][1] - 1];
      raised = raised.filter(i => i !== idx);
      if (next && ranges[next] && !pickerBase) { ranges[next] = [ranges[next][0], ranges[next][1] + 1]; raised = [...raised, idx]; }
      return { ...p, group, ranges, raised, math: next ? p.math.filter(i => i !== idx) : p.math,
               autoGroups: p.autoGroups.filter(i => i !== idx) };
    });
  };

  // M: keep this guard mathematical (out of every group); click again to leave it undecided.
  const toggleMath = (idx: number) => {
    setPicker(p => {
      if (!p) return p;
      const isMath = p.math.includes(idx) && !p.autoGroups.includes(idx);
      const group = { ...p.group };
      delete group[idx];
      return { ...p, group, math: isMath ? p.math.filter(i => i !== idx) : [...p.math.filter(i => i !== idx), idx],
               autoGroups: p.autoGroups.filter(i => i !== idx) };
    });
  };

  // "Clear generated" (U-system): undo what the optimiser filled in (its signs,
  // its group memberships and U-signs, its ranges) and keep everything the user set.
  const clearGenerated = () => {
    setPicker(p => {
      if (!p) return p;
      const signs = { ...p.signs }; const group = { ...p.group }; const uSign = { ...p.uSign }; const ranges = { ...p.ranges };
      for (const i of p.autoSigns) delete signs[i];
      for (const i of p.autoGroups) { delete group[i]; delete uSign[i]; }
      for (const c of p.autoRanges) delete ranges[c];
      const math = p.math.filter(i => !p.autoGroups.includes(i));
      return { ...p, signs, group, uSign, math, ranges, autoSigns: [], autoGroups: [], autoRanges: [], optMsg: null };
    });
  };
  // "Clear all" (every kind): every sign, group, U-sign and range; the kind and
  // the max rows / min payout inputs stay.
  const clearAll = () => {
    setPicker(p => p && { ...p, signs: {}, group: {}, uSign: {}, math: [], ranges: {},
                               autoSigns: [], autoGroups: [], autoRanges: [], optMsg: null });
  };

  const toggleSign = (idx: number, sign: string) => {
    setPicker(p => {
      if (!p) return p;
      const cur = new Set(p.signs[idx] ?? []);
      if (cur.has(sign)) cur.delete(sign); else cur.add(sign);
      const next: PickerState = { ...p, signs: { ...p.signs, [idx]: OUTCOMES.filter(o => cur.has(o)) }, autoSigns: p.autoSigns.filter(i => i !== idx),
                                  optMsg: p.optMsg?.startsWith('flyttat') ? null : p.optMsg };
      // only in a system that was whole when opened: one being built has no place to take over
      if (p.kind !== 'reduced' || !pickerBase) return next;
      const { state, moved } = movePlace(next, idx);
      if (!moved) return state;
      const colour = state.group[moved[1]];
      return { ...state, optMsg: `flyttat: match ${moved[1]} har tagit match ${moved[0]}:s plats ${colour ? `i ${PICKER_GROUP_NAME[colour].toLowerCase()} grupp` : 'som M'}. Resten är orört.` };
    });
  };

  // Mathematical custom system: cost = product of per-match sign counts.
  // null while any match still has zero signs picked (not saveable yet).
  const pickerCost = useMemo(() => {
    if (!picker || !detail) return null;
    let cost = 1;
    for (const m of detail.matches) {
      const n = picker.signs[m.match_idx]?.length ?? 0;
      if (n === 0) return null;
      cost *= n;
    }
    return cost;
  }, [picker, detail]);

  // Full/half/spike counts of the current toggle grid — how a static
  // reduction system (R_SYSTEMS) checks its own naming convention before
  // Save is allowed.
  const pickerGuardCounts = useMemo(() => {
    if (!picker || !detail) return null;
    let full = 0, half = 0, spike = 0, empty = 0;
    for (const m of detail.matches) {
      const n = picker.signs[m.match_idx]?.length ?? 0;
      if (n === 0) empty++;
      else if (n === 1) spike++;
      else if (n === 2) half++;
      else full++;
    }
    return { full, half, spike, empty };
  }, [picker, detail]);

  const pickerRSpec = picker ? R_SYSTEMS[picker.kind] ?? null : null;
  // R-system: guards marked M stay out of the key and are played in full on top of it
  const pickerRMath = useMemo(() => {
    if (!picker || !pickerRSpec) return null;
    const idxs = picker.math.filter(i => (picker.signs[i]?.length ?? 0) >= 2);
    const full = idxs.filter(i => picker.signs[i].length === 3).length;
    return { idxs, full, half: idxs.length - full, mult: 3 ** full * 2 ** (idxs.length - full) };
  }, [picker, pickerRSpec]);
  const pickerKeyFull = (pickerGuardCounts?.full ?? 0) - (pickerRMath?.full ?? 0);
  const pickerKeyHalf = (pickerGuardCounts?.half ?? 0) - (pickerRMath?.half ?? 0);
  const pickerStructureOk = !pickerRSpec || (
    pickerGuardCounts != null && pickerGuardCounts.empty === 0 &&
    pickerKeyFull === pickerRSpec.full && pickerKeyHalf === pickerRSpec.half
  );

  // Name is derived, never typed: "M{full}-{half}-{lines}" for a mathematical
  // coupon (matching the R-system naming convention), or just the kind itself
  // for a static reduction system (there's only ever one shape per kind).
  const pickerDerivedName = useMemo(() => {
    if (!picker) return null;
    if (picker.kind === 'reduced') {
      if (!pickerGuardCounts || pickerCost == null || !pickerPreview) return null;
      return `U${pickerGuardCounts.full}-${pickerGuardCounts.half}-${pickerPreview.kept}`;
    }
    if (picker.kind === 'payout') {
      if (!pickerGuardCounts || pickerCost == null || !pickerPreview) return null;
      return `P${pickerGuardCounts.full}-${pickerGuardCounts.half}-${pickerPreview.kept}`;
    }
    if (picker.kind !== 'mathematical') {
      // an R-system with mathematical guards: "R3-3-24+M0-1" (M full-half)
      return pickerRMath && pickerRMath.idxs.length ? `${picker.kind}+M${pickerRMath.full}-${pickerRMath.half}` : picker.kind;
    }
    if (!pickerGuardCounts || pickerCost == null) return null;
    return `M${pickerGuardCounts.full}-${pickerGuardCounts.half}-${pickerCost}`;
  }, [picker, pickerGuardCounts, pickerCost, pickerPreview, pickerRMath]);

  // every combination of the signs set so far (a match without a sign counts as 1)
  const pickerRowsSoFar = pickerGuardCounts ? 2 ** pickerGuardCounts.half * 3 ** pickerGuardCounts.full : null;
  const pickerRowsSoFarText = pickerGuardCounts && pickerGuardCounts.empty > 0
    ? `${pickerRowsSoFar} rader hittills · ${pickerGuardCounts.empty} ${pickerGuardCounts.empty === 1 ? 'match' : 'matcher'} utan tecken`
    : null;
  const pickerDraftDefault = pickerDerivedName
    ?? `${picker ? ({ mathematical: 'M-system', reduced: 'U-system', payout: 'P-system' } as Record<string, string>)[picker.kind] ?? picker.kind : ''} (ofärdigt)`;

  const pickerPayout = picker?.kind === 'payout';
  const pickerFloor = picker && (picker.kind === 'reduced' || pickerPayout) && picker.floor.trim() !== '' && Number(picker.floor) > 0
    ? Number(picker.floor) : null;
  // P-system: the cut as a share of the min payout (100% = sharp, the default)
  const pickerMargin = picker && Number(picker.margin) > 0 ? Math.min(Math.max(Number(picker.margin), 10), 100) / 100 : 1;
  // the ceiling is a multiple of the min payout, so it needs one
  const pickerCeiling = pickerFloor != null && picker && Number(picker.maxX) > 1 ? pickerFloor * Number(picker.maxX) : null;
  const pickerMinG = picker && picker.kind === 'reduced' && Number(picker.minG) > 0
    ? Math.min(Number(picker.minG), 100) / 100 : null;

  // Optimiser: send the user's part (signs the user toggled, groups, ranges the
  // user set) plus cap/floor; apply the answer as if the user had clicked it,
  // remembering what was auto so the next run may change it again.
  const [optBusy, setOptBusy] = useState(false);
  const optimise = async () => {
    if (!picker || !detail || !selected) return;
    const cap = Number(picker.cap);
    if (!(cap > 0)) { setPicker(p => p && { ...p, optMsg: 'sätt max rader först' }); return; }
    const picks: Record<string, string[]> = {};
    for (const m of detail.matches) {
      if (picker.autoSigns.includes(m.match_idx)) continue;
      const sg = picker.signs[m.match_idx] ?? [];
      if (sg.length) picks[String(m.match_idx)] = sg;
    }
    if (picker.kind === 'payout') {
      // P-system: no groups; the optimiser only fills in signs for the untouched matches
      setOptBusy(true);
      try {
        const res = await fetch(`${API}/week/${selected}/custom/optimise?game=${game}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: 'payout', picks, cap, floor: pickerFloor ?? 0, margin: pickerMargin, min_spikes: picker.minSpikes,
                                 max_spikes: picker.maxSpikes }),
        });
        const out: CustomOptimise & { detail?: string } = await res.json().catch(() => ({} as CustomOptimise));
        if (!res.ok) { setPicker(p => p && { ...p, optMsg: String(out.detail ?? res.status) }); return; }
        if (!out.fits) {
          setPicker(p => p && { ...p, optMsg: `ingen rad kan beräknas ge ${kShort(Math.round(out.cut ?? 0))} med de här tecknen och spikarna (bästa är ${sek(out.stats?.frame_max_dividend)}) — sänk lägsta utdelningen eller minsta antal spikar${picker.maxSpikes != null ? ', eller höj högsta antal spikar' : ''}` });
          return;
        }
        setPicker(p => {
          if (!p) return p;
          const signs = { ...p.signs }; const autoSigns: number[] = [];
          for (const [k, v] of Object.entries(out.frame)) {
            if (!(k in picks)) { signs[Number(k)] = OUTCOMES.filter(o => v.includes(o)); autoSigns.push(Number(k)); }
          }
          const kept = out.stats?.kept ?? 0;
          const optMsg = `optimerat: ${kept} rader, P(13) ${pctSv(out.stats?.p13 ?? 0, 3)}`
            + ((out.own_rows ?? 0) > cap * 1.25
                ? ` — tecknen du satt ger ${out.own_rows} rader över utdelningen; reducerat uppifrån för att rymmas inom ${cap} (se nedan)`
                : out.over ? ` — över max (det bästa inom ${cap} hade under 75 %)` : out.short ? ' — omgången har inga fler rader över utdelningen' : '');
          return { ...p, signs, autoSigns, optMsg };
        });
      } finally {
        setOptBusy(false);
      }
      return;
    }
    const groups = pickerGroups
      .map(g => ({ ...g, matches: g.matches.filter(i => !picker.autoGroups.includes(i)) }))
      .filter(g => g.matches.length > 0)
      .map(g => {
        const base: Record<string, string> = {};
        for (const i of g.matches) base[String(i)] = g.base[String(i)];
        const fixed = colourHasUserRange(g.colour);
        return { colour: g.colour, matches: g.matches, base, n: g.matches.length,
                 min_correct: fixed ? g.min_correct : null, max_correct: fixed ? g.max_correct : null, fixed_range: fixed };
      });
    // undecided: the user's guards in none of the user's groups and not marked M
    // (a group or M the optimiser chose last time is open again)
    const userGrouped = new Set(groups.flatMap(g => g.matches));
    const userMath = new Set(picker.math.filter(i => !picker.autoGroups.includes(i)));
    const undecided = Object.entries(picks).map(([k, v]) => [Number(k), v] as const)
      .filter(([i, v]) => v.length >= 2 && !userGrouped.has(i) && !userMath.has(i)).map(([i]) => i);
    setOptBusy(true);
    try {
      const res = await fetch(`${API}/week/${selected}/custom/optimise?game=${game}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ picks, groups, cap, floor: pickerFloor, undecided, min_guarantee: pickerMinG,
                               min_spikes: picker.minSpikes, max_spikes: picker.maxSpikes, ceiling: pickerCeiling }),
      });
      const out: CustomOptimise & { detail?: string } = await res.json().catch(() => ({} as CustomOptimise));
      if (!res.ok) { setPicker(p => p && { ...p, optMsg: String(out.detail ?? res.status) }); return; }
      if (!out.fits) {
        // nothing is filled in: say what stands in the way and leave the system as it is
        const optMsg = out.reason === 'guarantee'
          ? `inget system når ${pctSv(pickerMinG ?? 0)} garanti — det bästa når ${pctSv(out.best_guarantee ?? 0)}. Sänk garantin eller lägsta utdelningen, eller gör några av dina garderingar till spikar.`
          : out.reason === 'spikes'
          ? `inget system ryms inom ${picker.maxSpikes} spikar — höj högsta antal spikar eller max rader, eller gör några av dina egna spikar till garderingar`
          : `ryms inte: även de snävaste villkoren lämnar ${out.min_rows ?? '?'} rader — lägg till en spik eller smalna av en gardering`;
        setPicker(p => p && { ...p, optMsg });
        return;
      }
      setPicker(p => {
        if (!p) return p;
        const signs = { ...p.signs }; const group = { ...p.group }; const uSign = { ...p.uSign }; const ranges = { ...p.ranges };
        const autoSigns: number[] = []; const autoGroups: number[] = []; const autoRanges: string[] = [];
        // clear last run's auto groups and auto ranges (a group the optimiser now
        // drops must not leave a range behind that later reads as the user's own);
        // free matches get the optimiser's signs
        for (const i of p.autoGroups) delete group[i];
        for (const c of p.autoRanges) delete ranges[c];
        const math = p.math.filter(i => !p.autoGroups.includes(i));
        for (const [k, v] of Object.entries(out.frame)) {
          const i = Number(k);
          // free matches get the optimiser's signs; so does a guard of yours that it
          // narrowed because its condition left no choice ("0 of 1 correct" = a spike)
          if (!(String(i) in picks) || picks[String(i)].join('') !== OUTCOMES.filter(o => v.includes(o)).join('')) {
            signs[i] = OUTCOMES.filter(o => v.includes(o)); autoSigns.push(i);
          }
        }
        // every membership the user didn't set is the optimiser's: its own guards and
        // the undecided ones, in its auto groups or in a user group with an open range
        for (const g of out.groups) {
          for (const i of g.matches) {
            if (!userGrouped.has(i)) { group[i] = g.colour; uSign[i] = g.base[String(i)]; autoGroups.push(i); }
          }
          ranges[g.colour] = [g.min_correct, g.max_correct];
          if (!colourHasUserRange(g.colour)) autoRanges.push(g.colour);
        }
        // a guard it left out of every group is shown as M (dimmed: its choice)
        if (out.fits) {
          for (const [k, v] of Object.entries(out.frame)) {
            const i = Number(k);
            if (v.length >= 2 && !(i in group) && !userMath.has(i)) { math.push(i); autoGroups.push(i); }
          }
        }
        const optMsg = `optimerat: ${out.stats?.kept} rader, P(13) ${pctSv(out.stats?.p13 ?? 0, 3)}`
          + (out.stats?.guarantee != null ? `, garanti ${pctSv(out.stats.guarantee)}` : '');
        return { ...p, signs, group, uSign, math, ranges, autoSigns, autoGroups, autoRanges, optMsg };
      });
    } finally {
      setOptBusy(false);
    }
  };
  const colourHasUserRange = (colour: string) => !!picker && colour in picker.ranges && !picker.autoRanges.includes(colour);

  // Live recompute for the U-system editor (debounced): rows kept, P(13), payout.
  useEffect(() => {
    setPickerPreviewErr(null);
    if (!picker) setPickerBase(null);
    if (!picker || (picker.kind !== 'reduced' && picker.kind !== 'payout') || !selected || !detail || pickerCost == null
) { setPickerPreview(null); return; }
    const picks: Record<string, string[]> = {};
    for (const m of detail.matches) picks[String(m.match_idx)] = picker.signs[m.match_idx] ?? [];
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`${API}/week/${selected}/custom/preview?game=${game}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl.signal,
        body: JSON.stringify(picker.kind === 'payout'
          ? { kind: 'payout', picks, floor: pickerFloor, margin: pickerMargin, cap: Number(picker.cap) > 0 ? Number(picker.cap) : null, skip_low: picker.skipLow }
          : { picks, groups: pickerGroups, floor: pickerFloor, ceiling: pickerCeiling }),
      })
        .then(async r => {
          if (!r.ok) throw new Error(String((await r.json().catch(() => ({}))).detail ?? r.status));
          return r.json();
        })
        .then((pv: CustomPreview) => { setPickerPreview(pv); if (picker === opened.current) setPickerBase(pv); })
        .catch(e => { if (e.name !== 'AbortError') { setPickerPreview(null); setPickerPreviewErr(e.message); } });
    }, picker === opened.current ? 0 : 300);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [picker, pickerGroups, pickerCost, pickerFloor, pickerCeiling, pickerMargin, selected, detail, game]);

  const saveCustom = async () => {
    if (!picker || !detail || !selected || pickerCost == null || !pickerDerivedName) return;
    const name = pickerDerivedName;
    const picks: Record<string, string[]> = {};
    for (const m of detail.matches) picks[String(m.match_idx)] = picker.signs[m.match_idx] ?? [];
    setPickerBusy(true);
    setPickerErr(null);
    try {
      const url = picker.editingId != null
        ? `${API}/custom/${picker.editingId}`
        : `${API}/week/${selected}/custom?game=${game}`;
      const res = await fetch(url, {
        method: picker.editingId != null ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, kind: picker.kind, picks, groups: picker.kind === 'reduced' ? pickerGroups : undefined,
                               floor: picker.kind === 'reduced' || pickerPayout ? pickerFloor : undefined,
                               min_guarantee: picker.kind === 'reduced' ? pickerMinG : undefined,
                               min_spikes: picker.kind === 'reduced' || pickerPayout ? picker.minSpikes : undefined,
                               max_spikes: picker.kind === 'reduced' || pickerPayout ? picker.maxSpikes : undefined,
                               margin: pickerPayout ? pickerMargin : undefined,
                               cap: pickerPayout && Number(picker.cap) > 0 ? Number(picker.cap) : undefined,
                               skip_low: pickerPayout ? picker.skipLow : undefined,
                               ceiling: picker.kind === 'reduced' ? pickerCeiling : undefined,
                               math: pickerRSpec ? pickerRMath?.idxs ?? [] : undefined }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setPickerErr(String(err.detail ?? res.status));
        return;
      }
      if (picker.draftId != null) {          // the draft is now a saved system
        await fetch(`${API}/drafts/${picker.draftId}`, { method: 'DELETE' });
        loadDrafts();
      }
      setPicker(null);
      setActiveSystem(name);
      reloadDetail();
      loadTop();
    } finally {
      setPickerBusy(false);
    }
  };

  const saveDraft = async () => {
    if (!picker || !selected) return;
    const { editingId: _e, draftId, draftName, capPrev: _c, optMsg: _o, ...state } = picker;
    const body = JSON.stringify({ kind: picker.kind, name: draftName.trim() || pickerDraftDefault, state });
    setPickerBusy(true);
    setPickerErr(null);
    try {
      const res = await fetch(draftId != null ? `${API}/drafts/${draftId}` : `${API}/week/${selected}/drafts?game=${game}`,
        { method: draftId != null ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setPickerErr(String(err.detail ?? `Utkastet sparades inte: ${res.status}`));
        return;
      }
      setPicker(null);
      loadDrafts();
    } finally {
      setPickerBusy(false);
    }
  };

  const [refreshBusy, setRefreshBusy] = useState(false);
  const toggleLock = async (c: Coupon) => {
    const res = await fetch(`${API}/coupon/${c.id}/lock`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locked: !c.locked }),
    });
    if (!res.ok) { setMsg(`Kunde inte ändra spelad-markeringen: ${res.status}`); return; }
    reloadDetail();
  };
  const refreshFolket = async () => {
    if (!selected) return;
    setRefreshBusy(true);
    const sleep = device().keepAwake();
    try {
      const res = await fetch(`${API}/week/${selected}/refresh?game=${game}`, { method: 'POST' });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) { setMsg(`Kunde inte uppdatera: ${out.detail ?? res.status}`); return; }
      setMsg(`Uppdaterat: folket ändrat i ${out.folket_changes} matcher; byggde om ${out.refreshed.join(', ') || 'inga'}`
        + (out.skipped_locked.length ? `; spelade, orörda: ${out.skipped_locked.join(', ')}` : ''));
      setFloorDraft(null); setGuarDraft(null); setSpikesDraft(null); setCeilDraft(null); setPreview(null);
      reloadDetail(); loadTop();
    } finally {
      sleep();
      setRefreshBusy(false);
    }
  };

  const showRows = async (c: Coupon) => {
    const r = await fetch(`${API}/coupon/${c.id}/rows`);
    if (r.ok) setRowsOf({ name: c.is_custom ? customLabel(c) : c.system_type, rows: await r.text() });
  };
  const saveFile = async (c: Coupon) => {
    const r = await fetch(`${API}/coupon/${c.id}/rows?format=svs`);
    if (!r.ok) { setMsg('Kunde inte göra filen.'); return; }
    const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? 'rader.txt';
    try { const where = await device().saveFile(name, await r.text()); if (where) setMsg(where); } catch (e) { setMsg(`Filen sparades inte: ${(e as Error).message}`); }
  };
  const deleteCustom = async (c: Coupon) => {
    if (!window.confirm(`Ta bort ditt system "${customLabel(c)}"?`)) return;
    const res = await fetch(`${API}/custom/${c.id}`, { method: 'DELETE' });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setMsg(`Kunde inte ta bort: ${err.detail ?? res.status}`);
      return;
    }
    if (activeSystem === c.system_type) setActiveSystem(null);
    reloadDetail();
    loadTop();
  };

  // Systems played this round, for the Live view: the locked generated systems and
  // every custom one (user: any custom system added is played). Pending weeks only;
  // the button shows for every pending week, even with one or no played system
  // (2026-10-28, user request: then it is the live scores and the payout now).
  const liveCoupons = useMemo(() => {
    if (!detail || detail.week.status === 'scored') return [];
    const played = detail.coupons.filter(c => c.locked || c.is_custom);
    return [...played.filter(c => !c.is_custom), ...played.filter(c => c.is_custom)];
  }, [detail]);
  const canLive = !!detail && detail.week.status !== 'scored';
  useEffect(() => { if (view === 'live' && detail && !canLive) setView('week'); }, [view, detail, canLive]);

  const picksBySystem = useMemo(() => {
    const map = new Map<string, Map<number, Pick>>();
    for (const c of detail?.coupons ?? []) {
      map.set(c.system_type, new Map(c.picks.map(p => [p.match_idx, p])));
    }
    if (preview) map.set(preview.system_type, new Map(preview.picks.map(p => [p.match_idx, p])));
    return map;
  }, [detail, preview]);

  // The week view's facts (header tiles): money of the PLAYED systems only (locked generated + custom)
  const scored = detail?.week.status === 'scored';
  const weekState = scored ? 'rättad' : roundStarted ? 'pågår' : 'öppen';
  const weeks = weeksData?.weeks ?? [];
  const shownWeeks = olderOpen ? weeks : weeks.slice(0, narrow ? 2 : RECENT_ROUNDS);
  const hasOlder = weeks.length > (narrow ? 2 : RECENT_ROUNDS);
  const facts: { name: string; value: string; sub: string; title?: string; tone?: string }[] = [];
  if (detail) {
    const to = turnoverFacts(detail.week);
    if (to) facts.push({ name: 'Omsättning', ...to });
    if (scored) {
      const d = detail.week.dividends;
      const krRow = (t: string) => d[t] ? Math.round(d[t] ?? 0).toLocaleString('sv-SE') : '–';
      facts.push({ name: '13 rätt gav', value: d['13'] ? sek(d['13']) : 'ingen vinnare', sub: `12: ${krRow('12')} · 11: ${krRow('11')} · 10: ${krRow('10')}`,
                   title: 'Utdelning per vinnande rad (kr). – = ingen vinnare, potten rullar vidare' });
    }
    const cost = playedCoupons.reduce((a, c) => a + c.total_cost, 0);
    facts.push({ name: 'Insats', value: sek(cost), sub: playedCoupons.length ? `${playedCoupons.length} system` : scored ? 'inget spelat' : 'inget spelat än',
                 title: 'Spelade system: de du markerat som spelade och alla egna' });
    if (scored) {
      const won = playedCoupons.reduce((a, c) => a + (c.winnings ?? 0), 0);
      const best = playedCoupons.reduce<number | null>((a, c) => c.correct_count == null ? a : Math.max(a ?? 0, c.correct_count), null);
      facts.push({ name: 'Utfall', value: sek(won), sub: best != null ? `bästa rad ${best} rätt` : 'inget spelat', tone: won > 0 ? T.good : undefined });
    } else {
      const last = detail.matches.reduce<string | null>((a, m) => m.kickoff_utc && (!a || m.kickoff_utc > a) ? m.kickoff_utc : a, null);
      facts.push({ name: 'Utfall', value: '–', sub: last ? `sista avspark ${dayTimeSv(last)}` : 'inte avgjord' });
    }
  }
  // round chip: the outcome after the date
  const weekOutcome = (w: WeekRow) => {
    if (w.status !== 'scored') {
      return (
        <span style={{ color: T.amber, fontWeight: 600 }}>
          <span aria-hidden style={{ display: 'inline-block', width: 7, height: 7, borderRadius: '50%', background: T.amber, margin: '0 5px 1px 6px' }} />
          {w.coupon_date === selected && roundStarted ? 'pågår' : 'öppen'}
        </span>
      );
    }
    return (w.winnings ?? 0) > 0
      ? <span style={{ color: T.good, fontWeight: 600 }}> · {w.best_hit} rätt, {sek(w.winnings)}</span>
      : <span style={{ color: T.muted, fontWeight: 500 }}> · bäst {w.best_hit ?? '–'}</span>;
  };
  // One grid for the whole list (rows are subgrids): the name column is as wide as the longest
  // name with its tag, the numbers follow close after it, and the spare width goes to the end.
  // No P(13) column (user choice 2026-12-05); a header may wrap or reach over its neighbour.
  // Resultat (a scored week, or a pending one once Svenska Spel's live forecast is out): the
  // winnings when the system wins, else its best row; live it is "if it ended now", with
  // unstarted matches counted as draws as in the forecast.
  const liveRes = !scored && liveValue?.live ? liveValue.coupons : undefined;
  const showRes = scored || !!liveRes;
  // narrow: no Kostnad (a row costs 1 kr, so it is Rader again)
  const sysCols = narrow ? `minmax(0, 1fr) 38px 44px 52px${showRes ? ' 62px' : ''}` : `max-content 44px 52px 52px 64px ${showRes ? '84px ' : ''}1fr`;
  const subRow: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'subgrid', gridColumn: '1 / -1', columnGap: narrow ? 8 : 14 };
  const right: React.CSSProperties = { ...tnum, textAlign: 'right' };
  const dash = <span style={{ ...right, color: T.muted }}>–</span>;
  const sysRow = (c: Coupon) => {
    const on = c.id === storedCoupon?.id;
    const r = c.reduction;
    const g = r && r.kind !== 'payout' ? c.conditions?.guarantee ?? r.guarantee ?? null : null;
    const created = scored ? null : formatCreated(c.created_at);
    return (
      <button key={c.id} onClick={() => { setActiveSystem(c.system_type); setShown(true); if (narrow) window.scrollTo({ top: 0 }); }} aria-pressed={on} className={on ? 'g-picked' : undefined}
        title={[c.is_custom ? null : c.system_label, created].filter(Boolean).join(' · ') || undefined}
        style={{ ...subRow, alignItems: 'center', minHeight: 40,
                 padding: '10px 14px', border: 'none', borderTop: `1px solid ${T.line}`, textAlign: 'left', cursor: 'pointer',
                 background: on ? T.row : 'transparent', boxShadow: on ? `inset 3px 0 0 ${T.accent}` : 'none',
                 color: T.text, font: `400 13px ${T.fontBody}` }}>
        <span style={{ minWidth: 0, whiteSpace: 'nowrap' }}>
          <b>{c.is_custom ? customLabel(c) : c.system_type}</b>
          {!c.is_custom && c.locked && <span style={{ color: T.amber, fontSize: 11, fontWeight: 600, marginLeft: 6 }}>LÅST</span>}
          {c.is_custom && <span style={{ color: T.muted, fontSize: 11, marginLeft: 6 }}>eget</span>}
          {c.total_rows === 0 && <span style={{ color: T.muted, fontSize: 11, marginLeft: 6 }}>inga rader</span>}
        </span>
        <span style={right}>{c.total_rows}</span>
        {r && c.total_rows > 0 ? <span style={right}>{kShortSv(r.min_dividend)}</span>
          : c.payout_est ? <span style={right}>{kShortSv(c.payout_est.min)}</span> : dash}
        {g != null ? <span style={right}>{pctSv(g)}</span> : dash}
        {!narrow && <span style={right}>{sek(c.total_cost)}</span>}
        {showRes && (() => {
          const lv = liveRes?.[String(c.id)];
          const won = scored ? c.winnings : lv?.winnings;
          const best = scored ? c.correct_count : lv?.best;
          const unknown = !!lv?.unknown;   // a tier we hold that nobody else does: value unknown
          if (won || unknown) return <span style={{ ...right, color: T.good, fontWeight: 600 }}>{won ? sek(won) : ''}{unknown ? ' +?' : ''}</span>;
          return best != null ? <span style={{ ...right, color: T.muted }}>{best} rätt</span> : dash;
        })()}
        {!narrow && <span />}
      </button>
    );
  };
  const groupHead = (text: string, colour: string) => (
    <div style={{ ...lblStyle, gridColumn: '1 / -1', padding: '10px 14px 6px', color: colour, borderTop: `1px solid ${T.line}` }}>{text}</div>
  );
  const selectStyle: React.CSSProperties = {
    background: T.inset, border: `1px solid ${T.lineStrong}`, borderRadius: 6, color: T.text, padding: '4px 6px', fontSize: 13, height: 32,
  };
  const scoreInput: React.CSSProperties = { ...selectStyle, height: 36, padding: '0 10px' };
  // the custom-system editor: its grid's column heads and the settings / preview box under the grid
  const pickerTh: React.CSSProperties = { ...lblStyle, padding: '6px 10px', textAlign: 'left', whiteSpace: 'nowrap' };
  const pickerPanel: React.CSSProperties = {
    background: T.inset, border: `1px solid ${T.line}`, borderRadius: 10, padding: '12px 14px', fontSize: 13, lineHeight: 1.7,
    display: 'flex', flexDirection: 'column', gap: 8,
  };

  return (
    <div className="g-page" style={{ maxWidth: 1480, margin: '0 auto', padding: '24px clamp(12px, 3vw, 28px) 48px', display: 'flex', flexDirection: 'column',
                  gap: narrow ? 14 : 20, color: T.text, fontFamily: T.fontBody }}>
      {msg && (
        <div role="status" style={{ ...card, position: 'sticky', top: 8, zIndex: 5, border: `1px solid ${T.accent}`, padding: '10px 14px', fontSize: 13, display: 'flex', gap: 12, alignItems: 'flex-start' }}>
          <span style={{ flex: 1 }}>{msg}</span>
          <button onClick={() => setMsg(null)} title="Stäng meddelandet" aria-label="Stäng meddelandet"
            style={{ background: 'none', border: 'none', color: T.muted, cursor: 'pointer', fontSize: 16, lineHeight: 1 }}>×</button>
        </div>
      )}

      {nextOpen && <NextRoundOverlay game={game} title={info.title} onClose={() => setNextOpen(false)} onSeeded={onNextSeeded} />}

      {/* Round selector: next round, the newest rounds (the rest behind "Äldre omgångar"), Live */}
      {weeksData && !(narrow && shown && view === 'week') && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <button onClick={() => setNextOpen(true)} title="Nästa omgång: förhandsgranska den öppna omgången från Svenska Spel"
            style={{ ...chip(false), height: 44, padding: '0 16px', border: `1px dashed ${T.lineStrong}`, background: 'transparent', color: T.text }}>
            {narrow ? '+ Nästa' : '+ Nästa omgång'}
          </button>
          {shownWeeks.map(w => {
            const on = selected === w.coupon_date;
            return (
              <button key={w.coupon_date} aria-pressed={on} onClick={() => { setSelected(w.coupon_date); setView('week'); }}
                title={w.result_row ? `Resultat ${w.result_row}` : undefined}
                style={{ ...chip(on), height: 44, color: T.text }}>
                <span style={tnum}>{dayMonth(w.coupon_date)}</span>{weekOutcome(w)}
              </button>
            );
          })}
          {hasOlder && (
            <button aria-expanded={olderOpen} onClick={() => setOlderOpen(o => !o)} style={{ ...chip(false), height: 44 }}>
              {narrow ? (olderOpen ? 'Färre' : 'Äldre') : olderOpen ? 'Färre omgångar' : 'Äldre omgångar'}
            </button>
          )}
          <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
            {view === 'live' && detail && (
              <button onClick={() => setView('week')} title="Tillbaka till veckans system" style={{ ...btn, height: 44, padding: '0 14px' }}>
                ← Systemen
              </button>
            )}
            {canLive && !(narrow && view === 'live') && (
              <button onClick={() => setView(view === 'live' ? 'week' : 'live')} aria-pressed={view === 'live'}
                title={liveCoupons.length
                  ? `Liveresultat och utdelningen just nu för de ${liveCoupons.length} system som spelas (markerade som spelade och egna)`
                  : 'Liveresultat och vad en rad ger just nu (inget system spelat än: markera eller bygg ett för att se det här)'}
                style={{ ...chip(view === 'live'), height: 44 }}>
                Live
              </button>
            )}
          </span>
        </div>
      )}
      {weeksData && weeks.length === 0 && (
        <div style={{ ...card, padding: 16, color: T.muted, fontSize: 13 }}>
          Inga omgångar än. Tryck på "+ Nästa omgång": appen hämtar matcherna och resultaten, räknar ut chanserna och bygger systemen.
        </div>
      )}

      {(weeksData?.broken?.length ?? 0) > 0 && <Banner tone="warn">Några omgångar gick inte att läsa och har lämnats orörda: {weeksData!.broken!.join(', ')}.</Banner>}

      {view === 'live' && detail && canLive && <LiveView detail={detail} coupons={liveCoupons} lv={liveValue} onStats={setStatsOf} />}

      {view === 'week' && detail && (
        <>
          {/* Header: game, state, date, result row, and the week's facts */}
          {!(narrow && shown) && <header style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-end', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={lblStyle}>{info.title} · {weekState}</span>
              <h1 style={h1}>{weekdayDateSv(detail.week.coupon_date)}</h1>
              {scored && detail.week.result_row && (
                <span title="Resultatraden" style={{ ...tnum, fontFamily: T.fontHead, fontSize: 18, letterSpacing: '.28em', color: T.text }}>
                  {detail.week.result_row}
                </span>
              )}
            </div>
            <div className="g-tiles" style={{ display: 'grid', gridTemplateColumns: narrow ? '1fr 1fr' : 'repeat(auto-fit, minmax(150px, 1fr))', gap: narrow ? 8 : 12, flex: narrow ? '1 1 100%' : '1 1 560px', minWidth: 0, maxWidth: 760 }}>
              {facts.map(f => (
                <div key={f.name} title={f.title} style={{ ...card, borderRadius: 10, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={lblStyle}>{f.name}</span>
                  <span style={{ ...tnum, fontSize: 20, fontWeight: 600, color: f.tone ?? T.text }}>{f.value}</span>
                  <span style={{ fontSize: 12, color: T.muted }}>{f.sub}</span>
                </div>
              ))}
            </div>
          </header>}
          {!scored && detail.week.notes.length > 0 && !(narrow && shown) && <Banner tone="warn">Alla system gick inte att bygga: {detail.week.notes.join(' · ')}</Banner>}

          {/* Settlement (scored weeks with a winning row): dividend per tier and our winning rows per system */}
          {scored && !(narrow && shown) && (() => {
            const tiers = ['13', '12', '11', '10'] as const;
            const hitsOf = (c: Coupon, t: typeof tiers[number]) =>
              (t === '13' ? c.hits_13 : t === '12' ? c.hits_12 : t === '11' ? c.hits_11 : c.hits_10) ?? 0;
            if (!detail.coupons.some(c => tiers.some(t => hitsOf(c, t) > 0))) return null;
            const cs = [...playedCoupons, ...openCoupons];
            const totalWin = cs.reduce((a, c) => a + (c.winnings ?? 0), 0);
            const cell: React.CSSProperties = { ...tnum, padding: '8px 10px', textAlign: 'right', whiteSpace: 'nowrap', borderTop: `1px solid ${T.line}` };
            const head: React.CSSProperties = { ...lblStyle, ...cell, borderTop: 'none' };
            // clear vertical dividers: between the played systems and the generated ones not played,
            // and before the totals (Rader / Vinst)
            const rule = `2px solid ${T.muted}`;
            const firstOpen = playedCoupons.length > 0 ? openCoupons[0]?.id : undefined;
            const split = (c: Coupon): React.CSSProperties => c.id === firstOpen ? { borderLeft: rule, paddingLeft: 14 } : {};
            const totals: React.CSSProperties = { borderLeft: rule, paddingLeft: 14 };
            return (
              <section style={{ ...card, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h2 style={{ ...h2, fontSize: 16 }}>Vinster</h2>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr>
                        <th colSpan={2} />
                        {playedCoupons.length > 0 && (
                          <th colSpan={playedCoupons.length} style={{ ...head, textAlign: 'center', color: T.amber, paddingBottom: 2 }}>Spelade</th>
                        )}
                        {openCoupons.length > 0 && (
                          <th colSpan={openCoupons.length} style={{ ...head, textAlign: 'center', paddingBottom: 2, ...(firstOpen != null ? { borderLeft: rule } : {}) }}>
                            Genererade, ej spelade
                          </th>
                        )}
                        <th colSpan={2} style={{ ...head, textAlign: 'center', paddingBottom: 2, borderLeft: rule }}>Totalt</th>
                      </tr>
                      <tr>
                        <th style={{ ...head, textAlign: 'left' }}>Nivå</th>
                        <th style={head}>Utdelning / rad</th>
                        {cs.map(c => <th key={c.id} style={{ ...head, ...split(c) }}>{c.is_custom ? customLabel(c) : c.system_type}</th>)}
                        <th style={{ ...head, ...totals }}>Rader</th>
                        <th style={head}>Vinst</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tiers.map(t => {
                        const div = detail.week.dividends[t] ?? 0;
                        const rows = cs.reduce((a, c) => a + hitsOf(c, t), 0);
                        return (
                          <tr key={t} style={{ color: rows > 0 ? T.text : T.muted }}>
                            <td style={{ ...cell, textAlign: 'left', fontWeight: 600 }}>{t} rätt</td>
                            <td style={cell}>{div > 0 ? sek(div) : 'ingen vinnare'}</td>
                            {cs.map(c => {
                              const h = hitsOf(c, t);
                              return <td key={c.id} style={{ ...cell, ...split(c), color: h > 0 ? T.good : T.faint }}>{h > 0 ? `${h}×` : '–'}</td>;
                            })}
                            <td style={{ ...cell, ...totals, fontWeight: 600 }}>{rows > 0 ? `${rows}×` : '–'}</td>
                            <td style={{ ...cell, fontWeight: 600, color: rows > 0 ? T.good : T.faint }}>{rows > 0 ? sek(rows * div) : '–'}</td>
                          </tr>
                        );
                      })}
                      <tr style={{ fontWeight: 700 }}>
                        <td style={{ ...cell, textAlign: 'left', borderTop: `1px solid ${T.lineStrong}` }}>Summa</td>
                        <td style={{ ...cell, borderTop: `1px solid ${T.lineStrong}` }} />
                        {cs.map(c => (
                          <td key={c.id} style={{ ...cell, ...split(c), borderTop: `1px solid ${T.lineStrong}`, color: (c.winnings ?? 0) > 0 ? T.good : T.faint }}>
                            {(c.winnings ?? 0) > 0 ? sek(c.winnings) : '–'}
                          </td>
                        ))}
                        <td style={{ ...cell, ...totals, borderTop: `1px solid ${T.lineStrong}` }}>{cs.reduce((a, c) => a + tiers.reduce((b, t) => b + hitsOf(c, t), 0), 0)}×</td>
                        <td style={{ ...cell, borderTop: `1px solid ${T.lineStrong}`, color: T.good }}>{sek(totalWin)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <span style={{ fontSize: 12, color: T.muted }}>Alla veckans system, spelade eller inte.</span>
              </section>
            );
          })()}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start' }}>
            {/* Systems list: played (locked generated + custom), then the generated ones not played */}
            {!(narrow && shown) && <section aria-label="System" style={{ ...card, flex: '1 1 520px', minWidth: 0, overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '14px 14px 10px' }}>
                <h2 style={{ ...h2, fontSize: 16 }}>System</h2>
                {!scored && (
                  <button onClick={openCustomCreate} style={{ ...btn, height: 32 }}
                    title={roundStarted ? 'Prova ett system (omgången har startat, så det kan inte sparas)' : 'Bygg ett eget system'}>
                    + Bygg eget
                  </button>
                )}
              </div>
              {!scored && drafts.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '0 14px 10px' }}>
                  {drafts.map(d => (
                    <span key={d.id} style={{ display: 'inline-flex', alignItems: 'center', border: `1px dashed ${T.lineStrong}`, borderRadius: 7 }}
                      title={`Utkast (spelas inte)${d.updated_at ? ` · sparat ${dayTimeSv(d.updated_at)}` : ''} · tas bort när omgången startar`}>
                      <button onClick={() => openDraft(d)}
                        style={{ ...btn, height: 32, border: 'none', fontWeight: 400 }}>
                        utkast: {d.name}
                      </button>
                      <button onClick={() => deleteDraft(d)} title="Ta bort utkastet" aria-label={`Ta bort utkastet ${d.name}`}
                        style={{ ...btn, height: 32, border: 'none', color: T.muted, padding: '0 8px' }}>
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div style={{ overflowX: 'auto' }}>
                <div style={{ display: 'grid', gridTemplateColumns: sysCols, columnGap: narrow ? 8 : 14 }}>
                  <div style={{ ...lblStyle, ...subRow, alignItems: 'end', padding: '4px 14px 6px', ...(narrow ? { letterSpacing: 0, fontSize: 10.5 } : {}) }}>
                    <span>System</span><span style={right}>Rader</span>
                    <span style={right} title="Den lägsta beräknade 13-rättsutdelningen bland raderna">Lägst utd.</span>
                    <span style={right}>Garanti</span>{!narrow && <span style={right}>Kostnad</span>}
                    {showRes && <span style={right} title={scored ? 'Vinsten om systemet vann, annars dess bästa rad'
                      : 'Om omgången slutade nu (Svenska Spels prognos, ej startade matcher räknas som kryss): vinsten, annars bästa raden'}>Resultat</span>}{!narrow && <span />}
                  </div>
                  {playedCoupons.length > 0 && groupHead('Spelade', T.amber)}
                  {playedCoupons.map(sysRow)}
                  {openCoupons.length > 0 && groupHead('Genererade, ej spelade', T.muted)}
                  {openCoupons.map(sysRow)}
                </div>
              </div>
              <p style={{ margin: 0, padding: '12px 14px 14px', fontSize: 12, color: T.muted, borderTop: `1px solid ${T.line}`, lineHeight: 1.5 }}>
                {narrow ? 'Tryck på en rad för att se systemet.' : 'Klicka på en rad för att se systemet till höger.'} "Markera som spelad" låser det och flyttar det upp till Spelade.
              </p>
            </section>}

            {/* The selected system: actions, the matches with its signs, the sliders, what it promises */}
            {(!narrow || shown) && <section style={{ flex: narrow ? '1 1 100%' : '999 1 620px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: narrow ? 12 : 16 }}>
              {narrow && <button onClick={() => setShown(false)} style={{ ...btn, height: 44, alignSelf: 'flex-start', padding: '0 14px' }}>← Alla system</button>}
              {(() => {
                const stored = storedCoupon;
                if (!stored) return <div style={{ ...card, padding: 16, color: T.muted, fontSize: 13 }}>Inga system den här veckan.</div>;
                const sys = preview && preview.system_type === stored.system_type ? preview : stored;
                const isPreview = sys !== stored;
                const picks = picksBySystem.get(sys.system_type);
                const red = sys.reduction;
                const payout = red?.kind === 'payout';
                const isU = !!red && !payout;      // groups, U-signs, group colours
                const resRow = detail.week.result_row;
                const inside = scored && resRow
                  ? detail.matches.filter(m => picks?.get(m.match_idx)?.outcomes.includes(resRow[m.match_idx - 1] ?? '')).length : null;
                const sliderFloor = floorDraft ?? stored.reduction?.floor ?? 0;
                const sliderGuar = guarDraft ?? stored.reduction?.min_guarantee ?? (stored.reduction?.floor ? 0 : 0.9);
                const tiersWon = ([[sys.hits_13, 13], [sys.hits_12, 12], [sys.hits_11, 11], [sys.hits_10, 10]] as const)
                  .filter(([h]) => (h ?? 0) > 0).map(([h, t]) => `${h}×${t}`).join(', ');
                const frameTitle = !red ? undefined
                  : payout
                  ? (red.cut ?? red.floor)
                    ? `Varje rad i ramen på ${red.frame_rows} rader som beräknas ge minst ${kShort(red.cut ?? red.floor ?? 0)} spelas`
                    : `Varje rad i ramen på ${red.frame_rows} rader spelas (ingen lägsta utdelning), upp till max antal rader`
                  : red.floor == null
                  ? `Reducerat från en ram på ${red.frame_rows} rader med dina gruppvillkor`
                  : `Reducerat från en ram på ${red.frame_rows} rader: ${red.dropped_floor} rader under ${Math.round((red.cut ?? red.floor) / 1000)}k (golvet ${Math.round(red.floor / 1000)}k med marginal) och ${red.dropped_tail} utanför gruppvillkoren spelas inte`;
                const rMismatch = stored.custom_kind && R_SYSTEMS[stored.custom_kind]
                  && stored.total_rows !== R_SYSTEMS[stored.custom_kind].lines
                     * stored.picks.filter(p => p.reason === 'math').reduce((a, p) => a * p.outcomes.length, 1);
                const cellPad = '9px 8px';
                const th: React.CSSProperties = { ...lblStyle, padding: '6px 8px', textAlign: 'left', whiteSpace: 'nowrap' };
                const td: React.CSSProperties = { padding: cellPad, borderTop: `1px solid ${T.line}`, verticalAlign: 'middle' };
                const tri = (p: Probs) => OUTCOMES.map(o => p[o] == null ? '–' : Math.round((p[o] ?? 0) * 100)).join(' / ');
                return (
                  <>
                    <div style={{ ...card, overflow: 'hidden' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '14px 16px' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 16px', alignItems: 'center', justifyContent: 'space-between' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                          <h2 style={h2} title={stored.is_custom ? undefined : stored.system_label}>
                            {stored.is_custom ? customLabel(stored) : stored.system_type}{' '}
                            <span style={{ fontFamily: T.fontBody, fontSize: 13, fontWeight: 500, color: T.muted }}>
                              {kindLabel(sys)} · {red
                                ? <span title="Raderna som spelas / alla rader om tecknen spelades matematiskt">{sys.total_rows.toLocaleString('sv-SE')} / {red.frame_rows.toLocaleString('sv-SE')} rader</span>
                                : <>{sys.total_rows} rader · {sek(sys.total_cost)}</>}
                            </span>
                            {isPreview && <span style={{ fontFamily: T.fontBody, fontSize: 12, fontWeight: 600, color: T.amber, marginLeft: 8 }}>förhandsvisning, inte sparad</span>}
                          </h2>
                          {scored ? (
                            <span style={{ fontSize: 13, color: T.muted }}>
                              {inside} av {detail.matches.length} matcher inom tecknen · bästa rad <b style={{ color: T.text }}>{sys.correct_count ?? '–'} rätt</b>
                              {(sys.winnings ?? 0) > 0 && <> · vann <b style={{ color: T.good }}>{sek(sys.winnings)}</b> ({tiersWon})</>}
                            </span>
                          ) : (
                            <span style={{ fontSize: 13, color: T.muted }} title={frameTitle}>
                              {!red ? (sys.payout_est
                                  ? <span title="Beräknad 13-rättsutdelning för systemets rader, från folket och potten (uppskattning)">
                                      matematiskt · beräknad utdelning lägst <b style={{ color: T.text }}>{sek(sys.payout_est.min)}</b>
                                      {' '}· median {sek(sys.payout_est.median)} · högst {sek(sys.payout_est.max)}
                                    </span>
                                  : 'matematiskt: alla kombinationer av tecknen spelas')
                                : sys.total_rows === 0 ? 'ingen rad klarar utdelningen'
                                : <>
                                    P(13) <b style={{ color: T.text }}>{pctSv(red.p13, 2)}</b>
                                    {sys.is_custom && payout && red.max_dividend != null
                                      ? <> · beräknad utdelning lägst {sek(red.min_dividend)}
                                          {red.median_dividend != null && <> · median {sek(red.median_dividend)}</>} · högst {sek(red.max_dividend)}</>
                                      : <> · varje rad ≥ <b style={{ color: T.text }}>{sek(red.min_dividend)}</b></>}
                                    <span> (ramen {pctSv(red.p13_frame, 2)})</span>
                                  </>}
                            </span>
                          )}
                        </div>
                        <ConditionChips sys={sys} detail={detail} />
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                          {!stored.is_custom && !scored && (stored.locked
                            ? <button style={btn} onClick={() => toggleLock(stored)}
                                title="Markerad som spelad på riktigt: folket-uppdateringen och reglagen lämnar systemet orört. Klicka för att ta bort markeringen.">
                                Ta bort från spelade
                              </button>
                            : <button style={btnPrimary} onClick={() => toggleLock(stored)}
                                title="Markera när du spelat systemet på riktigt: det låses, så folket-uppdateringen och reglagen lämnar det orört.">
                                Markera som spelad
                              </button>)}
                          {!scored && !stored.is_custom && (
                            <button style={btn} onClick={() => openCustomEdit(sys, true)}
                              title={`Kopiera ${isPreview ? 'förhandsvisningen' : 'systemet'} till editorn som ett nytt eget system`}>
                              Kopiera till editorn
                            </button>
                          )}
                          {!scored && stored.is_custom && (
                            <>
                              <button onClick={() => openCustomEdit(stored)} disabled={roundStarted}
                                title={roundStarted ? 'Omgången har startat, så systemet kan inte ändras' : 'Redigera systemet'}
                                style={{ ...btn, ...(roundStarted ? frozenStyle : {}) }}>
                                Redigera
                              </button>
                              <button onClick={() => deleteCustom(stored)} disabled={roundStarted}
                                title={roundStarted ? 'Omgången har startat, så systemet kan inte tas bort' : 'Ta bort systemet'}
                                style={{ ...btn, color: T.bad, ...(roundStarted ? frozenStyle : {}) }}>
                                Ta bort
                              </button>
                            </>
                          )}
                          <button style={btn} onClick={() => showRows(stored)} title="Systemets rader, en per rad">Rader</button>
                          <button style={btn} onClick={() => saveFile(stored)}
                            title="En .txt i Svenska Spels format för egna rader (Mer → Externa systemspel → ladda upp, på en dator)">Fil till Svenska Spel</button>
                          {!scored && (
                            <>
                              <button onClick={refreshFolket} disabled={refreshBusy || roundStarted}
                                title={roundStarted ? 'Omgången har startat, så folket är slutligt'
                                  : 'Hämta folket, odds, pott och de senaste resultaten och bygg om de genererade system som inte är spelade. Egna och spelade system lämnas orörda.'}
                                style={{ ...btn, ...(roundStarted ? frozenStyle : {}) }}>
                                {refreshBusy ? 'uppdaterar…' : '↻ Uppdatera'}
                              </button>
                              {detail.week.folket_refreshed_at && (() => {
                                const old = !roundStarted && Date.now() - Date.parse(detail.week.folket_refreshed_at) > 3 * 3_600_000;
                                return <span style={{ fontSize: 12, color: old ? T.amber : T.muted }}>folket hämtat {dayTimeSv(detail.week.folket_refreshed_at)}{old ? ', uppdatera innan du spelar' : ''}</span>;
                              })()}
                            </>
                          )}
                        </div>
                      </div>
                      {rMismatch && (
                        <div role="alert" style={{ margin: '0 16px 12px', fontSize: 12, color: T.amber, lineHeight: 1.4 }}>
                          Varning: {stored.custom_kind}s radmall är inte inläst. Det här är hela kombinationen på {stored.total_rows} rader,
                          inte de tänkta {R_SYSTEMS[stored.custom_kind!].lines}. Ladda inte upp raderna till Svenska Spel som {stored.custom_kind}.
                        </div>
                      )}
                      <div style={{ overflowX: 'auto' }}>
                        <table className="g-cards g-matches" style={{ borderCollapse: 'collapse', fontSize: 13, width: '100%', minWidth: narrow ? 0 : 680 }}>
                          <thead>
                            <tr>
                              <th style={{ ...th, paddingLeft: 16 }}>#</th>
                              <th style={th}>Match</th>
                              <th style={th}>{scored ? 'Resultat' : 'Avspark'}</th>
                              <th style={th}>Tecken</th>
                              <th style={th}>Folket 1/X/2</th>
                              <th style={th} title={basis(detail.matches).tip}>{basis(detail.matches).name} 1/X/2</th>
                              <th style={{ ...th, textAlign: 'right', paddingRight: 16 }}>Utfall</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detail.matches.map(m => {
                              const pk = picks?.get(m.match_idx);
                              // A U-sign only exists inside a conditioned group; yellow (no-condition) guards have none
                              const group = isU ? red?.groups?.find(g => g.matches.includes(m.match_idx)) : undefined;
                              const now = currentSign(m, resRow);
                              const hit = now == null || !pk ? null : pk.outcomes.includes(now);
                              return (
                                <tr key={m.match_idx}>
                                  <td style={{ ...td, ...tnum, color: T.muted, paddingLeft: 16 }}>{m.match_idx}</td>
                                  <td style={td}>
                                    <MatchLink onOpen={() => setStatsOf(m.match_idx)}><b>{m.home}</b> – {m.away}</MatchLink>
                                    {otherSource(m, detail.matches) && <SourceBadge source={m.prob_source} />}
                                    {m.league && <div style={{ fontSize: 11, color: T.muted }}>{m.league}</div>}
                                  </td>
                                  <td style={{ ...td, ...tnum, whiteSpace: 'nowrap', color: T.muted }}>
                                    <KickoffCell match={m} couponDate={detail.week.coupon_date} covered={pk?.outcomes} />
                                  </td>
                                  <td style={td}>
                                    <SystemSigns pick={pk} now={now} uSign={group?.base[String(m.match_idx)]}
                                      groupColour={isU ? GROUP_COLOUR[group?.colour ?? 'yellow'] : undefined} />
                                  </td>
                                  <td data-l="Folket" style={{ ...td, ...tnum, whiteSpace: 'nowrap', color: T.muted }}>{tri(m.folket)}</td>
                                  <td data-l={basis(detail.matches).name} style={{ ...td, ...tnum, whiteSpace: 'nowrap', color: T.muted }}>{m.blend ? tri(m.blend) : '–'}</td>
                                  <td style={{ ...td, textAlign: 'right', paddingRight: 16, fontWeight: 700, color: hit ? T.good : T.bad }}>
                                    {hit == null ? '' : hit ? 'träff' : 'miss'}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      <p style={{ margin: 0, padding: '12px 16px 14px', fontSize: 12, color: T.muted, borderTop: `1px solid ${T.line}`, lineHeight: 1.5 }}>
                        {isU ? <>
                          Blått = spik eller gardering utan villkor;{' '}
                          <span style={{ color: GROUP_COLOUR.green }}>grön</span>, <span style={{ color: GROUP_COLOUR.orange }}>orange</span> och{' '}
                          <span style={{ color: GROUP_COLOUR.red }}>violett</span> = villkorsgrupperna, list under = U-tecknet.
                        </> : 'Blått = systemets tecken.'}
                        {' '}Inramat tecken = resultatet (eller ställningen just nu). En egen kolumn säger träff eller miss, så färgen bär aldrig informationen ensam.
                      </p>
                    </div>

                    {!scored && liveValue?.live && (
                      <div style={{ ...card, padding: 16, overflowX: 'auto' }}>
                        <LiveValueBox lv={liveValue} couponId={stored.id} />
                      </div>
                    )}

                    {/* Sliders (unlocked or locked generated systems, pending week): collapsed unless a preview is showing */}
                    {!scored && stored.reduction && !stored.is_custom && (() => {
                      const open = adjustOpen || isPreview || previewBusy || !!previewErr;
                      const r = stored.reduction;
                      const sliderRow: React.CSSProperties = { display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' };
                      const name: React.CSSProperties = { color: T.muted, minWidth: 150 };
                      const range: React.CSSProperties = { width: 'min(260px, 100%)', accentColor: T.accent };
                      const g = (v: number | null | undefined) => v == null ? '–' : pctSv(v);
                      const pay = (c: Coupon) => `utdelning lägst ${sek(c.reduction?.min_dividend)}`
                        + (c.reduction?.median_dividend != null ? ` · median ${sek(c.reduction.median_dividend)}` : '')
                        + (c.reduction?.max_dividend != null ? ` · högst ${sek(c.reduction.max_dividend)}` : '');
                      const line = (c: Coupon) => c.total_rows === 0 ? 'inga rader'
                        : `${c.total_rows} rader · P(13) ${pctSv(c.reduction?.p13 ?? 0, 2)}${payout ? '' : ` · garanti ${g(c.conditions?.guarantee)}`} · ${pay(c)}`;
                      // P-systems: why the row count is off the max rows
                      const note = (c: Coupon) => {
                        const cr = c.reduction;
                        if (!payout || !cr) return null;
                        if (c.total_rows === 0) return `ingen rad ger ${kShort(cr.cut ?? 0)} inom spikgränserna`;
                        if (c.total_rows > cr.cap) return `över max ${cr.cap} rader: bästa systemet inom gränsen hade under 75 % av raderna`;
                        if (c.total_rows < 0.75 * cr.cap) return `bara ${c.total_rows} rader klarar utdelningen den här omgången`;
                        return null;
                      };
                      const reset = () => { setFloorDraft(null); setGuarDraft(null); setSpikesDraft(null); setMaxSpikesDraft(null); setCeilDraft(null); setPreview(null); };
                      const ceilX = ceilDraft ?? r.ceiling_x ?? 0;      // 0 = no ceiling
                      const CEIL_NONE = 21;                             // the slider's right end
                      const noFloor = sliderFloor === 0;                // max payout and min guarantee only mean something with a floor
                      const spikeSelects = (
                        <>
                          <span style={{ color: T.muted }} title={payout
                            ? 'Minst antal spikar. Färre spikar = en större ram att hitta rader över utdelningen i.'
                            : 'Minst antal spikar. Fler spikar = en mindre bas att reducera från.'}>Min spikar</span>
                          <select aria-label="Min spikar" style={selectStyle} value={spikesDraft ?? r.min_spikes ?? 3}
                            onChange={e => setSpikesDraft(Number(e.target.value))}>
                            {SPIKE_OPTIONS.map(n => <option key={n} value={n}>{n}</option>)}
                          </select>
                          <span style={{ color: T.muted }}
                            title="Högst antal spikar (6 / 5 / 4 för 200 / 500 / 1000 rader som standard). Gränsen går före max antal rader.">Max</span>
                          <select aria-label="Max spikar" style={selectStyle} value={maxSpikesDraft ?? storedMaxSpikes}
                            onChange={e => setMaxSpikesDraft(Number(e.target.value))}>
                            {maxSpikeOptions(stored.system_type, r.cap).map(n => <option key={n} value={n}>{n === 13 ? 'ingen' : n}</option>)}
                          </select>
                        </>
                      );
                      return (
                        <div style={{ ...card, overflow: 'hidden' }}>
                          <button onClick={() => setAdjustOpen(o => !o)} aria-expanded={open}
                            style={{ width: '100%', minHeight: 48, padding: '0 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                                     background: 'transparent', border: 'none', color: T.text, cursor: 'pointer', font: `600 16px ${T.fontHead}` }}>
                            <span>Justera systemet</span>
                            <span style={{ fontFamily: T.fontBody, fontSize: 12, color: T.muted, fontWeight: 500 }}>
                              {stored.locked ? 'låst · ' : ''}{open ? 'dölj' : 'visa'}
                            </span>
                          </button>
                          {open && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '0 16px 16px', fontSize: 13 }}>
                              <div style={sliderRow}>
                                <span style={name} title={payout ? 'Varje rad inom tecknen som beräknas ge minst detta (med 5 % marginal) spelas. Inget annat.' : undefined}>
                                  Min 13-rättsutdelning
                                </span>
                                {payout
                                  ? <input type="range" aria-label="Min 13-rättsutdelning" min={1000} max={200000} step={1000}
                                      value={Math.min(Math.max(sliderFloor, 1000), 200000)} onChange={e => setFloorDraft(Number(e.target.value))} style={range} />
                                  : <input type="range" aria-label="Min 13-rättsutdelning" min={0} max={200000} step={1000}
                                      value={Math.min(sliderFloor, 200000)} onChange={e => setFloorDraft(Number(e.target.value))} style={range} />}
                                <b style={{ ...tnum, minWidth: 48 }}>{payout ? kShort(sliderFloor) : sliderFloor > 0 ? `${Math.round(sliderFloor / 1000)}k` : 'ingen'}</b>
                                {payout && <span style={{ color: T.muted }}>rader under {kShort(Math.round(sliderFloor * (r.floor_margin ?? 0.95)))} spelas inte</span>}
                                {!payout && noFloor && <span style={{ color: T.muted }}>ingen utdelningsgräns: varje rad som uppfyller villkoren spelas</span>}
                                {!payout && r.floor_target != null && floorDraft == null && (
                                  <span style={{ color: T.amber }} title="Inget system nådde garantin vid standardgolvet, så golvet sänktes steg för steg tills ett gjorde det. Garantin sänks aldrig.">
                                    sänkt från {Math.round(r.floor_target / 1000)}k för att hålla garantin
                                  </span>
                                )}
                                {!payout && !isPreview && r.guarantee_met === false && (
                                  <span style={{ color: T.bad }} title="Inget system når garantin vid den här utdelningen under strukturreglerna. Det närmaste visas; sänk utdelningen eller garantin.">
                                    inget system med de här villkoren — det närmaste visas
                                  </span>
                                )}
                              </div>
                              {!payout && (
                                <div style={sliderRow}>
                                  <span style={name}
                                    title="Rader som beräknas ge mer än så här många gånger minsta utdelningen spelas inte: ett system byggt för 20k är inte byggt för raderna där alla skrällar går in. De sparade raderna går till troligare rader.">
                                    Max 13-rättsutdelning
                                  </span>
                                  <input type="range" aria-label="Max 13-rättsutdelning" min={2} max={CEIL_NONE} step={1} disabled={noFloor}
                                    value={ceilX > 0 && !noFloor ? Math.min(ceilX, CEIL_NONE - 1) : CEIL_NONE}
                                    onChange={e => setCeilDraft(Number(e.target.value) >= CEIL_NONE ? 0 : Number(e.target.value))}
                                    style={{ ...range, opacity: noFloor ? 0.35 : 1 }} />
                                  <b style={{ ...tnum, minWidth: 48 }}>{ceilX > 0 && !noFloor ? `${Math.round(ceilX)}×` : 'ingen'}</b>
                                  {ceilX > 0 && !noFloor && <span style={{ color: T.muted }}>{Math.round(ceilX * sliderFloor / 1000)}k</span>}
                                  {noFloor && <span style={{ color: T.muted }}>en multipel av minsta utdelningen: sätt en först</span>}
                                </div>
                              )}
                              <div style={sliderRow}>
                                {!payout && (
                                  <>
                                    <span style={name}
                                      title="När gruppvillkoren håller är en spelad rad 13:an i minst den här andelen av fallen. Högre = villkoren betyder vad de säger; lägre = fler rader valda enbart efter utdelning. 0 = inget krav.">
                                      Min garanti
                                    </span>
                                    <input type="range" aria-label="Min garanti" min={0} max={1} step={0.05} value={sliderGuar}
                                      onChange={e => setGuarDraft(Number(e.target.value))} style={{ ...range, opacity: noFloor ? 0.6 : 1 }} />
                                    <b style={{ ...tnum, minWidth: 48 }}>{sliderGuar > 0 ? pctSv(sliderGuar) : 'ingen'}</b>
                                    {noFloor && <span style={{ color: T.muted }}>alltid 100 % utan minsta utdelning</span>}
                                  </>
                                )}
                                {spikeSelects}
                              </div>
                              <div style={{ ...sliderRow, paddingTop: 10, borderTop: `1px solid ${T.line}` }}>
                                {isPreview ? (
                                  <>
                                    <span style={{ color: T.amber, fontWeight: 600 }}>förhandsvisning, inte sparad</span>
                                    <span style={{ color: T.muted }}>{line(stored)}{' → '}<b style={{ color: T.text }}>{line(sys)}</b></span>
                                    {note(sys) && <span style={{ color: T.amber }}>{note(sys)}</span>}
                                    {!payout && sys.reduction?.guarantee_met === false && (
                                      <span style={{ color: T.bad }}>inget system når garantin vid den här utdelningen — det närmaste visas</span>
                                    )}
                                    {stored.locked
                                      ? <span style={{ color: T.amber }}>låst — ta bort från spelade för att ändra</span>
                                      : <button style={btnPrimary} onClick={applyFloor} disabled={previewBusy}>Spara</button>}
                                    <button style={btn} onClick={reset}>Återställ</button>
                                  </>
                                ) : previewBusy ? (
                                  <span style={{ color: T.muted }}>räknar om…</span>
                                ) : previewErr ? (
                                  <>
                                    <span style={{ color: T.bad }}>{previewErr}</span>
                                    <button style={btn} onClick={reset}>Återställ</button>
                                  </>
                                ) : (
                                  <>
                                    <span style={{ color: T.muted }}>{line(stored)}</span>
                                    {note(stored) && <span style={{ color: T.amber }}>{note(stored)}</span>}
                                  </>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {sys.conditions && (
                      <div style={{ ...card, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
                        <h2 style={{ ...h2, fontSize: 16 }}>Vad systemet lovar</h2>
                        <ConditionsPanel sys={sys} detail={detail} />
                      </div>
                    )}
                  </>
                );
              })()}
            </section>}
          </div>

          {rowsOf && (
            <Dialog title={`Raderna i ${rowsOf.name}`} width={420} onBack={() => setRowsOf(null)}>
              <pre style={{ ...tnum, margin: 0, padding: 12, background: T.inset, borderRadius: 8, fontSize: 13, lineHeight: 1.6, letterSpacing: 2, overflow: 'auto', userSelect: 'text' }}>{rowsOf.rows}</pre>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button style={btn} onClick={() => setRowsOf(null)}>Stäng</button></div>
            </Dialog>
          )}

          {/* Custom-system editor: toggle 1/X/2 per match yourself */}
          {picker && detail && ((clearButtons: React.ReactNode) => (
            <Dialog title={picker.editingId != null ? 'Redigera eget system' : 'Nytt eget system'} width={picker.kind === 'reduced' ? 1160 : 1040}
              onBack={() => { if (picker === opened.current || !Object.values(picker.signs).some(s => s.length) || window.confirm('Stänga utan att spara?')) setPicker(null); }}>
              {/* stays in sight while the matches scroll: which system, and how many rows it is so far */}
              <div className="g-bar" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 13, flexShrink: 0 }}>
                <Field label="Typ">
                  <select aria-label="Typ" style={fieldStyle} value={picker.kind in R_SYSTEMS ? 'R' : picker.kind}
                    onChange={e => setPicker(p => p && { ...p, kind: e.target.value === 'R' ? Object.keys(R_SYSTEMS)[0] : e.target.value,
                                                         optMsg: null })}>
                    <option value="mathematical">M-system</option>
                    <option value="reduced">U-system</option>
                    <option value="R">R-system</option>
                    <option value="payout">P-system</option>
                  </select>
                </Field>
                {picker.kind in R_SYSTEMS && (
                  <select style={fieldStyle} value={picker.kind} aria-label="Vilket R-system" title="Vilket publicerat R-system"
                    onChange={e => setPicker(p => p && { ...p, kind: e.target.value })}>
                    {Object.keys(R_SYSTEMS).map(k => <option key={k} value={k}>{k}</option>)}
                  </select>
                )}
                <span className="g-name" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} title="Namnet följer av systemets form, det skrivs inte in">
                  <span style={{ color: T.muted }}>Namn</span>
                  <b style={{ ...tnum, color: pickerDerivedName ? T.text : T.muted }}>{pickerDerivedName ?? '–'}</b>
                </span>
                {!narrow && clearButtons}
                <span role="status" className="g-count" style={{ ...tnum, marginLeft: 'auto', color: pickerStructureOk ? T.muted : T.amber }}>
                  {pickerRowsSoFarText ? pickerRowsSoFarText : pickerRSpec && pickerGuardCounts ? (
                    pickerGuardCounts.empty > 0
                      ? 'välj minst ett tecken per match'
                      : pickerStructureOk
                        ? (pickerRSpec.ready
                            ? (pickerRMath && pickerRMath.idxs.length
                                ? `${pickerRSpec.lines} rader × ${pickerRMath.mult} (M: ${pickerRMath.full} hel, ${pickerRMath.half} halv) = ${pickerRSpec.lines * pickerRMath.mult} rader · ${sek(pickerRSpec.lines * pickerRMath.mult)}`
                                : `${pickerRSpec.lines} rader (reducerat) · ${sek(pickerRSpec.lines)}`)
                            : `${pickerCost} rader (hela, oreducerat)`)
                        : `nyckel ${pickerKeyFull}/${pickerRSpec.full} hel · ${pickerKeyHalf}/${pickerRSpec.half} halvgarderingar`
                          + (pickerRMath && pickerRMath.idxs.length ? ` · M: ${pickerRMath.full} hel, ${pickerRMath.half} halv` : '')
                  ) : picker.kind === 'reduced' || picker.kind === 'payout' ? (
                    pickerCost == null ? 'välj minst ett tecken per match'
                      : pickerPreview ? `${pickerPreview.kept} av ${pickerCost} rader · ${sek(pickerPreview.kept)}` : `ram på ${pickerCost} rader`
                  ) : (
                    pickerCost != null ? `${pickerCost} rader · ${sek(pickerCost)}` : 'välj minst ett tecken per match'
                  )}
                </span>
              </div>
              {narrow && <div style={{ display: 'flex', gap: 8 }}>{clearButtons}</div>}
              {pickerRSpec && (
                <div style={{ fontSize: 12, color: T.muted, lineHeight: 1.5 }}>
                  <b>nyckel</b> = garderingen spelas reducerat, <b>M</b> = den spelas fullt, med alla kombinationer. {narrow ? 'Tryck för att välja.' : 'Tryck på knappen för att byta.'}
                </div>
              )}
              {pickerRSpec && !pickerRSpec.ready && (
                <Banner tone="warn">
                  {picker.kind}s riktiga radmall på {pickerRSpec.lines} rader är inte inläst än. Sparar du nu spelas
                  alla kombinationer av {pickerRSpec.half} {pickerRSpec.half === 1 ? 'halvgardering' : 'halvgarderingar'}
                  {pickerRSpec.full > 0 ? ` och ${pickerRSpec.full} ${pickerRSpec.full === 1 ? 'helgardering' : 'helgarderingar'}` : ''}
                  {' '}({pickerCost ?? '?'} rader), inte de riktiga {pickerRSpec.lines}. Ge Claude de publicerade
                  raderna för {picker.kind} så kopplas den in.
                </Banner>
              )}
              <div style={{ overflowX: 'auto', flexShrink: 0 }}>
                <table className="g-cards g-pick" style={{ borderCollapse: 'collapse', fontSize: 13, width: '100%' }}>
                  <thead>
                    <tr>
                      <th style={{ ...pickerTh, paddingLeft: 0 }}>#</th>
                      <th style={pickerTh}>Match</th>
                      <th style={pickerTh}>Avspark</th>
                      <th style={pickerTh} title={basis(detail.matches).tip}>{basis(detail.matches).name} 1/X/2</th>
                      <th style={pickerTh}>Folket 1/X/2</th>
                      <th style={pickerTh}>Tecken</th>
                      {picker.kind === 'reduced' && <th style={pickerTh}>Grupp / U-tecken</th>}
                      {pickerRSpec && <th style={pickerTh}>Nyckel / M</th>}
                    </tr>
                  </thead>
                  <tbody>
                  {detail.matches.map(m => {
                    const reduced = picker.kind === 'reduced';
                    const covered = picker.signs[m.match_idx] ?? [];
                    const guarded = covered.length >= 2;
                    const colour = reduced && guarded ? picker.group[m.match_idx] : undefined;
                    const u = reduced ? effectiveUSign(m.match_idx) : null;
                    const isMath = reduced && guarded && !colour && picker.math.includes(m.match_idx);
                    const autoGrouped = picker.autoGroups.includes(m.match_idx);
                    const td: React.CSSProperties = { padding: '6px 10px', borderTop: `1px solid ${T.line}`, verticalAlign: 'middle' };
                    return (
                    <tr key={m.match_idx}>
                      <td style={{ ...td, ...tnum, paddingLeft: 0, color: T.muted }}>{m.match_idx}</td>
                      <td style={{ ...td, whiteSpace: 'nowrap' }}>
                        <MatchLink onOpen={() => setStatsOf(m.match_idx)}><b>{m.home}</b> – {m.away}</MatchLink>
                        {m.league && <span className="g-league" style={{ color: T.muted, fontSize: 11, marginLeft: 6 }}>{m.league}</span>}
                        {otherSource(m, detail.matches) && <SourceBadge source={m.prob_source} />}
                      </td>
                      <td style={{ ...td, ...tnum, whiteSpace: 'nowrap', color: T.muted }}>
                        <KickoffCell match={m} couponDate={detail.week.coupon_date} covered={covered.join('')} />
                      </td>
                      <td data-l={basis(detail.matches).name} style={{ ...td, ...tnum, whiteSpace: 'nowrap', color: T.muted }}>{m.blend ? triPct(m.blend) : '–'}</td>
                      <td data-l="Folket" style={{ ...td, ...tnum, whiteSpace: 'nowrap', color: T.muted }}>{triPct(m.folket)}</td>
                      <td style={{ ...td, whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', gap: 4 }}>
                        {OUTCOMES.map(o => {
                          const on = covered.includes(o);
                          const groupBg = reduced && guarded ? GROUP_COLOUR[colour ?? 'yellow'] : null;
                          const auto = (reduced || picker.kind === 'payout') && picker.autoSigns.includes(m.match_idx);
                          return (
                            <button key={o} onClick={() => toggleSign(m.match_idx, o)} aria-pressed={on}
                              aria-label={`Match ${m.match_idx}: tecken ${o}`} className="g-sign"
                              style={{
                                width: 30, height: 28, borderRadius: 5, border: 'none', cursor: 'pointer',
                                fontSize: 12, fontWeight: 700, boxSizing: 'border-box',
                                background: !on ? SIGN_OFF : groupBg ?? T.sign, opacity: auto && on ? 0.6 : 1,
                                color: !on ? T.muted : groupBg && darkOn(groupBg) ? T.ink : '#fff',
                                borderBottom: colour && u === o ? U_SIGN_BAR : 'none',
                              }}
                              title={auto ? 'vald av optimeraren — klicka för att göra den till din' : undefined}>
                              {o}
                            </button>
                          );
                        })}
                      </div>
                      {/* phone: how the guard is played, under its signs. M or U; U makes way for the group's colour and its U-sign */}
                      {narrow && guarded && (reduced || pickerRSpec) && (() => {
                        const n = m.match_idx, inKey = !!pickerRSpec, math = inKey ? picker.math.includes(n) : isMath;
                        const plain: React.CSSProperties = { background: 'transparent', color: T.muted, border: `1px solid ${T.lineStrong}` };
                        const mathOn: React.CSSProperties = { background: GROUP_COLOUR.yellow, color: '#fff', border: 'none', opacity: reduced && autoGrouped ? 0.6 : 1 };
                        if (colour) return (
                          <div className="g-how">
                            <button onClick={() => cycleGroup(n)} aria-label={`Match ${n}: grupp ${PICKER_GROUP_NAME[colour]}, tryck för nästa`}
                              style={{ flex: '0 0 54px', fontSize: 12, background: GROUP_COLOUR[colour], color: darkOn(GROUP_COLOUR[colour]) ? T.ink : '#fff', border: 'none', opacity: autoGrouped ? 0.6 : 1 }}>
                              {PICKER_GROUP_NAME[colour]}
                            </button>
                            {covered.map(o => (
                              <button key={o} onClick={() => setPicker(p => p && { ...p, uSign: { ...p.uSign, [n]: o } })} aria-pressed={u === o} aria-label={`Match ${n}: U-tecken ${o}`}
                                style={u === o ? { background: T.text, color: T.bg, border: 'none' } : plain}>{o}</button>
                            ))}
                          </div>
                        );
                        return (
                          <div className="g-how">
                            {inKey && <button onClick={() => { if (math) toggleMath(n); }} aria-pressed={!math} style={!math ? { background: T.accentBg, color: T.text, border: `1px solid ${T.accent}` } : plain}>nyckel</button>}
                            <button onClick={() => { if (!inKey || !math) toggleMath(n); }} aria-pressed={math} aria-label={`Match ${n}: matematisk (M)`} style={math ? mathOn : plain}>M</button>
                            {!inKey && <button onClick={() => cycleGroup(n)} aria-label={`Match ${n}: lägg i en grupp (U)`} style={plain}>U</button>}
                          </div>
                        );
                      })()}
                      </td>
                      {pickerRSpec && !narrow && (
                        <td style={td}>
                          {guarded && (() => {
                            const isM = picker.math.includes(m.match_idx);
                            return (
                              <button onClick={() => toggleMath(m.match_idx)} aria-pressed={isM}
                                aria-label={`Match ${m.match_idx}: ${isM ? 'matematisk (M)' : 'i nyckeln'}`}
                                title={isM ? 'Matematisk gardering: spelas fullt ovanpå nyckeln — klicka för att lägga den i nyckeln'
                                           : `I ${picker.kind}-nyckeln — klicka för att i stället spela den fullt ovanpå nyckeln (M)`}
                                style={{ ...btn, height: 28, padding: '0 10px', fontSize: 11, fontWeight: 700,
                                         ...(isM ? { background: GROUP_COLOUR.yellow, color: '#fff', border: 'none' } : { color: T.muted }) }}>
                                {isM ? 'M' : 'nyckel'}
                              </button>
                            );
                          })()}
                        </td>
                      )}
                      {reduced && !narrow && (
                        <td style={td}>
                        <div style={{ display: 'flex', gap: 4, alignItems: 'center', minWidth: 160 }}>
                          {guarded ? (
                            <>
                                                            <button onClick={() => cycleGroup(m.match_idx)} aria-pressed={!!colour}
                                aria-label={`Match ${m.match_idx}: grupp ${colour ? PICKER_GROUP_NAME[colour] : isMath ? 'ingen (matematisk)' : 'ej vald'}`}
                                title={colour ? 'Villkorsgrupp: grön → orange → violett → ingen'
                                  : isMath ? 'Matematisk (M): klicka för att lägga den i en grupp i stället'
                                  : 'Ingen grupp än: Optimera bestämmer (en grupp, eller matematisk). Klicka för att välja grupp, eller tryck M.'}
                                style={{ height: 28, width: 72, borderRadius: 6, cursor: 'pointer', fontSize: 11, fontWeight: 700, boxSizing: 'border-box',
                                         background: colour ? GROUP_COLOUR[colour] : 'transparent',
                                         color: colour ? (darkOn(GROUP_COLOUR[colour]) ? T.ink : '#fff') : T.muted,
                                         border: colour || isMath ? 'none' : `1px dashed ${T.lineStrong}`,
                                         opacity: colour && autoGrouped ? 0.6 : 1 }}>
                                {colour ? PICKER_GROUP_NAME[colour] : isMath ? '–' : '?'}
                              </button>
                              <button onClick={() => toggleMath(m.match_idx)} aria-pressed={isMath}
                                aria-label={`Match ${m.match_idx}: matematisk (M)`}
                                title={isMath ? (autoGrouped ? 'Matematisk, vald av optimeraren — klicka för att göra den till din'
                                  : 'Matematisk: inget villkor, hålls utanför alla grupper — klicka för att lämna den obestämd')
                                  : 'M: håll garderingen matematisk (inget villkor, optimeraren lämnar den utanför alla grupper)'}
                                style={{ width: 28, height: 28, borderRadius: 6, cursor: 'pointer', fontSize: 11, fontWeight: 700,
                                         border: isMath ? 'none' : `1px solid ${T.lineStrong}`,
                                         background: isMath ? GROUP_COLOUR.yellow : 'transparent', color: isMath ? '#fff' : T.muted,
                                         opacity: isMath && autoGrouped ? 0.6 : 1 }}>
                                M
                              </button>
                              {colour && (
                                <>
                                  <span style={{ fontSize: 11, color: T.muted, marginLeft: 4 }} aria-hidden="true">U</span>
                                  {covered.map(o => (
                                    <button key={o} onClick={() => setPicker(p => p && { ...p, uSign: { ...p.uSign, [m.match_idx]: o } })}
                                      aria-pressed={u === o} aria-label={`Match ${m.match_idx}: U-tecken ${o}`}
                                      title="U-tecken: tecknet som gruppens villkor räknar som rätt"
                                      style={{ width: 24, height: 24, borderRadius: 5, border: 'none', cursor: 'pointer', fontSize: 11, fontWeight: 700,
                                               background: u === o ? T.text : SIGN_OFF, color: u === o ? T.bg : T.muted }}>
                                      {o}
                                    </button>
                                  ))}
                                </>
                              )}
                            </>
                          ) : <span style={{ fontSize: 11, color: T.muted }}>{covered.length === 1 ? 'spik' : ''}</span>}
                        </div>
                        </td>
                      )}
                    </tr>
                    );
                  })}
                  </tbody>
                </table>
              </div>
              {picker.kind === 'reduced' && (
                <div style={pickerPanel}>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                    <Field label="Max rader">
                      <input inputMode="numeric" style={{ ...fieldStyle, width: 70 }} value={picker.cap} placeholder="200"
                        onChange={e => setPicker(p => p && { ...p, cap: e.target.value })} />
                    </Field>
                    <Field label="Lägsta 13-utdelning" title="Rader som beräknas ge under 60 % av detta spelas inte (samma marginal som U-systemen)">
                      <input inputMode="numeric" style={{ ...fieldStyle, width: 90 }} value={picker.floor} placeholder="ingen"
                        onChange={e => setPicker(p => p && { ...p, floor: e.target.value })} />
                    </Field>
                    <Field label="Max utdelning ×"
                      title="Rader som beräknas ge mer än så här många gånger lägsta utdelningen spelas inte (7 = de genererade systemens standard). Tomt = ingen gräns. Kräver en lägsta utdelning.">
                      <input inputMode="numeric" style={{ ...fieldStyle, width: 52 }} value={picker.maxX} placeholder="ingen"
                        onChange={e => setPicker(p => p && { ...p, maxX: e.target.value })} />
                    </Field>
                    <Field label="Lägsta garanti %"
                      title="När dina gruppvillkor håller är en spelad rad 13:an i minst den här andelen av fallen. Optimeraren godtar bara system som når den: färre garderingar, snävare intervall. Tomt = inget krav.">
                      <input inputMode="numeric" style={{ ...fieldStyle, width: 56 }} value={picker.minG} placeholder="ingen"
                        onChange={e => setPicker(p => p && { ...p, minG: e.target.value })} />
                    </Field>
                    <Field label="Minst spikar" title="Optimeraren lägger bara till garderingar så länge minst så här många spikar finns kvar. Dina egna tecken ändras inte.">
                      <select style={fieldStyle} value={picker.minSpikes}
                        onChange={e => setPicker(p => p && { ...p, minSpikes: Number(e.target.value) })}>
                        {SPIKE_OPTIONS.map(n => <option key={n} value={n}>{n}</option>)}
                      </select>
                    </Field>
                    <Field label="Högst spikar" title="Optimera lägger till garderingar tills högst så här många spikar finns kvar. Dina egna tecken ändras inte. Tomt = inget max.">
                      <select style={fieldStyle} value={picker.maxSpikes ?? ''}
                        onChange={e => setPicker(p => p && { ...p, maxSpikes: e.target.value === '' ? null : Number(e.target.value) })}>
                        <option value="">ingen</option>
                        {Array.from({ length: 13 }, (_, n) => n).map(n => <option key={n} value={n}>{n}</option>)}
                      </select>
                    </Field>
                    <button style={{ ...btn, height: 32 }} onClick={optimise} disabled={optBusy}
                      title="Behåll det du satt (tecken, grupper, U-tecken och intervall du rört); fyll i garderingar på de orörda matcherna, gruppera dem och välj varje öppet intervall för högsta P(13) inom max rader">
                      {optBusy ? 'optimerar…' : 'Optimera resten'}
                    </button>
                  </div>
                  {/* fixed slots (pk-*: a min-height on wide screens, index.css) so the panel keeps one height and its text stays put */}
                  <div className="pk-msg" role="status" style={{ fontSize: 12, color: picker.optMsg?.match(/^(optimerat|flyttat)/) ? T.good : T.amber }}>{picker.optMsg}</div>
                  <div className="pk-groups" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {pickerGroups.length === 0 && (
                    <div style={{ color: T.muted }}>{narrow ? 'Tryck på U på en garderad match för att lägga den i en villkorsgrupp.' : 'Klicka på "?" på en garderad match för att lägga den i en villkorsgrupp.'}</div>
                  )}
                  {pickerGroups.map(g => {
                    const removes = pickerPreview?.groups.find(x => x.colour === g.colour)?.removes;
                    const opts = Array.from({ length: g.n + 1 }, (_, k) => k);
                    const name = PICKER_GROUP_NAME[g.colour];
                    return (
                      <div key={g.colour} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <Swatch colour={GROUP_COLOUR[g.colour]} />
                        <b style={{ minWidth: 60 }}>{name}</b>
                        <span style={{ color: T.muted }}>matcher {g.matches.join(', ')}:</span>
                        <select style={fieldStyle} value={g.min_correct} aria-label={`${name}: minst antal rätt`}
                          onChange={e => setRange(g.colour, 0, Number(e.target.value))}>
                          {opts.map(k => <option key={k} value={k}>{k}</option>)}
                        </select>
                        –
                        <select style={fieldStyle} value={g.max_correct} aria-label={`${name}: högst antal rätt`}
                          onChange={e => setRange(g.colour, 1, Number(e.target.value))}>
                          {opts.map(k => <option key={k} value={k}>{k}</option>)}
                        </select>
                        <span>av {g.n} U-tecken rätt</span>
                        {removes != null && (removes === 0
                          ? <span style={{ color: T.amber, fontSize: 12 }}>tar inte bort något (samma som inget villkor)</span>
                          : <span style={{ color: T.muted, fontSize: 12 }}>utesluter {removes} rader i ramen</span>)}
                      </div>
                    );
                  })}
                  </div>
                  <div className="pk-stats-u" style={{ borderTop: `1px solid ${T.line}`, paddingTop: 10 }}>
                    {pickerPreviewErr ? (
                      <span role="alert" style={{ color: T.bad }}>{pickerPreviewErr}</span>
                    ) : pickerPreview ? (
                      <>
                        <div style={tnum}><b>{pickerPreview.kept}</b> rader ({sek(pickerPreview.kept)}) av en ram på {pickerPreview.frame_rows} rader
                          {pickerPreview.cut != null && (
                            <span style={{ color: T.muted }}>
                              {' '}· {pickerPreview.dropped_floor} {pickerCeiling != null
                                ? `utanför ${Math.round(pickerPreview.cut / 1000)}k–${Math.round(pickerCeiling / 0.6 / 1000)}k`
                                : `under gränsen ${Math.round(pickerPreview.cut / 1000)}k`}
                            </span>
                          )}
                          {' · '}P(13) <b>{pctSv(pickerPreview.p13, 3)}</b>
                          <span style={{ color: T.muted }}> (ramen {pctSv(pickerPreview.p13_frame, 3)})</span></div>
                        <div className="pk-line" title={pickerPreview.guarantee != null ? 'Viktat med matchernas chanser. Under 100 % bara när lägsta utdelningen stryker rader som dina villkor tillåter.' : undefined}>
                          {pickerPreview.guarantee != null && <>
                            När villkoren håller: 13 rätt i{' '}
                            <b style={{ color: guaranteeColour(pickerPreview.guarantee) }}>{pctSv(pickerPreview.guarantee)} av fallen</b>
                            {pickerPreview.guarantee < 0.745 && <span style={{ color: T.muted }}> — lägsta utdelningen, inte villkoren, tar bort de flesta raderna</span>}
                          </>}
                        </div>
                        <div style={tnum}>Beräknad 13-rättsutdelning: lägst <b>{sek(pickerPreview.min_dividend)}</b>
                          {' · '}median <b>{sek(pickerPreview.median_dividend)}</b>
                          {' · '}högst <b>{sek(pickerPreview.max_dividend)}</b></div>
                        <div style={{ color: T.muted, fontSize: 11 }}>Uppskattning från veckans pott och folket; P(13) räknas på matchernas chanser.</div>
                        {pickerBase && opened.current?.kind === picker.kind && <BeforeAfter was={pickerBase} now={pickerPreview} />}
                      </>
                    ) : (
                      <span style={{ color: T.muted }}>{pickerCost == null ? `${pickerRowsSoFarText ?? ''}. Välj minst ett tecken per match.` : 'räknar…'}</span>
                    )}
                  </div>
                </div>
              )}
              {picker.kind === 'payout' && (
                <div style={pickerPanel}>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                    <Field label="Max rader"
                      title="Det högsta antalet rader systemet får ha, vem som än satt tecknen. Upp till 25 % över lämnas orört; utöver det tas de högst betalande raderna bort tills så här många är kvar. Optimera siktar inom gränsen. Tomt = ingen gräns.">
                      <input inputMode="numeric" style={{ ...fieldStyle, width: 70 }} value={picker.cap} placeholder="200"
                        onChange={e => setPicker(p => p && { ...p, cap: e.target.value, capPrev: null })} />
                    </Field>
                    <Field label="Lägsta 13-utdelning" title="Varje rad inom dina tecken som beräknas ge minst detta spelas; inget annat.">
                      <input inputMode="numeric" style={{ ...fieldStyle, width: 90 }} value={picker.floor} placeholder="50000"
                        onChange={e => setPicker(p => p && { ...p, floor: e.target.value })} />
                    </Field>
                    <Field label="Gräns vid %"
                      title="Var raderna skärs, som andel av lägsta utdelningen. 100 = skarp gräns; 95 spelar även rader som beräknas ge upp till 5 % under den (de genererade P-systemens inställning).">
                      <input inputMode="numeric" style={{ ...fieldStyle, width: 52 }} value={picker.margin}
                        onChange={e => setPicker(p => p && { ...p, margin: e.target.value })} />
                    </Field>
                    <Field label="Minst spikar" title="Optimera lägger bara till garderingar så länge minst så här många spikar finns kvar. Dina egna tecken ändras inte.">
                      <select style={fieldStyle} value={picker.minSpikes}
                        onChange={e => setPicker(p => p && { ...p, minSpikes: Number(e.target.value) })}>
                        {SPIKE_OPTIONS.map(n => <option key={n} value={n}>{n}</option>)}
                      </select>
                    </Field>
                    <Field label="Högst spikar" title="Optimera lägger till garderingar tills högst så här många spikar finns kvar. Dina egna tecken ändras inte. Tomt = inget max.">
                      <select style={fieldStyle} value={picker.maxSpikes ?? ''}
                        onChange={e => setPicker(p => p && { ...p, maxSpikes: e.target.value === '' ? null : Number(e.target.value) })}>
                        <option value="">ingen</option>
                        {Array.from({ length: 13 }, (_, n) => n).map(n => <option key={n} value={n}>{n}</option>)}
                      </select>
                    </Field>
                    <button style={{ ...btn, height: 32 }} onClick={optimise} disabled={optBusy}
                      title="Behåll tecknen du satt; fyll i spik / halv- / helgardering på de orörda matcherna så att raderna över utdelningen hamnar nära max rader">
                      {optBusy ? 'optimerar…' : 'Optimera resten'}
                    </button>
                  </div>
                  {/* fixed slots (pk-*: a min-height on wide screens, index.css) so the panel keeps one height and its text stays put */}
                  <div className="pk-msg" role="status" style={{ fontSize: 12, color: picker.optMsg?.match(/^(optimerat|flyttat)/) ? T.good : T.amber }}>{picker.optMsg}</div>
                  <div className="pk-stats-p" style={{ borderTop: `1px solid ${T.line}`, paddingTop: 10 }}>
                    {pickerPreviewErr ? (
                      <span role="alert" style={{ color: T.bad }}>{pickerPreviewErr}</span>
                    ) : pickerPreview ? (
                      <>
                        <div style={tnum}><b>{pickerPreview.kept}</b> rader ({sek(pickerPreview.kept)}) av en ram på {pickerPreview.frame_rows} rader beräknas ge{' '}
                          {pickerPreview.ceiling_cut != null
                            ? <>mellan <b>{kShort(Math.round(pickerPreview.cut ?? 0))}</b> och <b>{sek(pickerPreview.ceiling_cut)}</b></>
                            : pickerPreview.cut ? <>minst <b>{kShort(Math.round(pickerPreview.cut))}</b></>
                            : <>vad som helst <span style={{ color: T.muted }}>(ingen lägsta utdelning)</span></>}
                          {' · '}P(13) <b>{pctSv(pickerPreview.p13, 3)}</b>
                          <span style={{ color: T.muted }}> (ramen {pctSv(pickerPreview.p13_frame, 3)})</span></div>
                        {pickerPreview.kept > 0 ? (
                          <div style={tnum}>Beräknad 13-rättsutdelning: lägst <b>{sek(pickerPreview.min_dividend)}</b>
                            {' · '}median <b>{sek(pickerPreview.median_dividend)}</b>
                            {' · '}högst <b>{sek(pickerPreview.max_dividend)}</b></div>
                        ) : (
                          <div style={{ color: T.amber }}>Den bästa raden inom de här tecknen beräknas ge {sek(pickerPreview.frame_max_dividend)}.</div>
                        )}
                        <div style={{ color: T.muted, fontSize: 11 }}>
                          13 rätt när resultatet ligger inom dina tecken och raden ger minst gränsen{pickerPreview.ceiling_cut != null ? ' och högst den övre gränsen' : ''}.
                          {' '}Uppskattning från veckans pott och folket; P(13) räknas på matchernas chanser.
                        </div>
                        {pickerBase && opened.current?.kind === picker.kind && <BeforeAfter was={pickerBase} now={pickerPreview} />}
                        <div className="pk-trim">
                        {(pickerPreview.trimmed ?? 0) > 0 && (() => {
                          const all = pickerPreview.above_cut ?? 0, cap = Number(picker.cap);
                          const low = pickerPreview.skip_low ?? 0, high = (pickerPreview.trimmed ?? 0) - low;
                          return (
                            <div style={{ color: T.amber, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
                              <span>
                                {all} rader ligger över lägsta utdelningen; <b>{pickerPreview.trimmed}</b> togs bort för att rymmas inom {cap}:
                                {low > 0 && <> de {low} lägst betalande ({sek(pickerPreview.asked_cut)} till {sek(pickerPreview.cut)})</>}
                                {low > 0 && high > 0 && ' och'}
                                {high > 0 && <> de {high} högst betalande ({sek(pickerPreview.ceiling_cut)} till {sek(pickerPreview.above_cut_max_dividend)})</>}.
                                {' '}P(13) {pctSv(pickerPreview.p13_untrimmed ?? 0, 3)} med dem; att behålla dem kräver
                                max rader <b>{all}</b> (+{Math.round((all / cap - 1) * 100)} % kostnad).
                              </span>
                              <WindowSlider total={all} size={pickerPreview.kept} offset={low}
                                onChange={v => setPicker(p => p && { ...p, skipLow: v })} />
                              <button style={{ ...btn, height: 32 }}
                                title={`Sätt max rader till ${all} så att varje rad över lägsta utdelningen spelas`}
                                onClick={() => setPicker(p => p && { ...p, capPrev: p.cap, cap: String(all) })}>
                                Behåll dem
                              </button>
                            </div>
                          );
                        })()}
                        {picker.capPrev != null && !(pickerPreview.trimmed ?? 0) && (
                          <div style={{ color: T.muted, display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
                            <span>Max rader höjt från {picker.capPrev} till {picker.cap}: varje rad över lägsta utdelningen spelas.</span>
                            <button style={{ ...btn, height: 32 }}
                              onClick={() => setPicker(p => p && { ...p, cap: p.capPrev ?? p.cap, capPrev: null })}>
                              Ångra
                            </button>
                          </div>
                        )}
                        </div>
                      </>
                    ) : (
                      <span style={{ color: T.muted }}>{pickerCost == null ? `${pickerRowsSoFarText ?? ''}. Välj minst ett tecken per match, eller tryck Optimera resten.` : 'räknar…'}</span>
                    )}
                  </div>
                </div>
              )}
              <div className="pk-err" role="alert" style={{ color: T.bad, fontSize: 13 }}>{pickerErr}</div>
              {(() => {
                const saveBlockedReason = roundStarted
                  ? 'omgången har startat: prova gärna, men det här kan inte sparas'
                  : pickerCost == null
                  ? 'välj minst ett tecken per match'
                  : picker.kind === 'payout' && pickerPreview?.kept === 0
                    ? 'ingen rad inom de här tecknen klarar lägsta utdelningen'
                  : (picker.kind === 'reduced' || picker.kind === 'payout') && pickerPreviewErr
                    ? pickerPreviewErr
                  : picker.kind === 'reduced' && pickerPreview?.kept === 0
                    ? 'villkoren lämnar inga rader'
                  : !pickerStructureOk && pickerRSpec
                    ? `nyckeln behöver exakt ${pickerRSpec.full} hel- och ${pickerRSpec.half} halvgarderingar (markera resten M)`
                    : !pickerDerivedName
                      ? 'kunde inte ta fram ett namn'
                      : null;
                const saveDisabled = pickerBusy || saveBlockedReason != null;
                return (
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap' }}>
                    {saveBlockedReason && <span style={{ fontSize: 12, color: T.amber }}>{saveBlockedReason}</span>}
                    <button style={btn} onClick={() => setPicker(null)} disabled={pickerBusy}>
                      Avbryt
                    </button>
                    {picker.editingId == null && !roundStarted && (
                      <>
                        <input style={{ ...fieldStyle, width: 190, height: 36 }} value={picker.draftName}
                          aria-label="Utkastets namn" placeholder={pickerDraftDefault} title="Utkastets namn (tomt = systemets namn)"
                          onChange={e => setPicker(p => p && { ...p, draftName: e.target.value })} />
                        <button style={btn} onClick={saveDraft} disabled={pickerBusy}
                          title="Behåll systemet som utkast, färdigt eller inte: inte spelat, inte rättat, raderas när omgången startar">
                          {picker.draftId != null ? 'Uppdatera utkast' : 'Spara som utkast'}
                        </button>
                      </>
                    )}
                    <button
                      style={saveDisabled ? { ...btnPrimary, opacity: 0.4, cursor: 'not-allowed' } : btnPrimary}
                      onClick={saveCustom} disabled={saveDisabled}>
                      {pickerBusy ? 'Sparar…' : 'Spara'}
                    </button>
                  </div>
                );
              })()}
            </Dialog>
          ))(<>
                {(picker.kind === 'reduced' || picker.kind === 'payout') && (() => {
                  const any = picker.autoSigns.length + picker.autoGroups.length + picker.autoRanges.length > 0;
                  return (
                    <button onClick={clearGenerated} disabled={!any}
                      title="Ångra det som Optimera resten fyllde i; behåll det du satt själv"
                      style={{ ...btn, height: 32, opacity: any ? 1 : 0.4, cursor: any ? 'pointer' : 'default' }}>
                      Rensa det genererade
                    </button>
                  );
                })()}
                <button onClick={clearAll} title="Rensa alla tecken, grupper, U-tecken och intervall"
                  style={{ ...btn, height: 32, color: T.bad }}>
                  Rensa allt
                </button>
          </>)}
          {/* Manual scoring (pending weeks): the fallback when the automatic scoring has not run */}
          {!scored && (
            <div style={{ ...card, overflow: 'hidden' }}>
              <button onClick={() => setScoreOpen(o => !o)} aria-expanded={scoreOpen}
                style={{ width: '100%', minHeight: 48, padding: '0 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                         background: 'transparent', border: 'none', color: T.text, cursor: 'pointer', font: `600 16px ${T.fontHead}` }}>
                <span>Rätta manuellt</span>
                <span style={{ fontFamily: T.fontBody, fontSize: 12, color: T.muted, fontWeight: 500 }}>{scoreOpen ? 'dölj' : 'visa'}</span>
              </button>
              {scoreOpen && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '0 16px 16px', fontSize: 13 }}>
                  <span style={{ color: T.muted }}>
                    Resultat och utdelningar från Svenska Spel ({info.scoreNight}). Veckan rättas annars automatiskt 4 timmar efter sista avspark.
                  </span>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span style={lblStyle}>Resultatrad</span>
                      <input style={{ ...scoreInput, width: 170, letterSpacing: 2 }} value={resultRow}
                        onChange={e => setResultRow(e.target.value)} placeholder="1X12211XX21X2" maxLength={13} />
                    </label>
                    {([['d13', '13 rätt'], ['d12', '12 rätt'], ['d11', '11 rätt'], ['d10', '10 rätt'], ['turnover', 'Omsättning']] as const).map(([k, name]) => (
                      <label key={k} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span style={lblStyle}>{name}</span>
                        <input style={{ ...scoreInput, width: 100 }} value={divs[k]}
                          onChange={e => setDivs(prev => ({ ...prev, [k]: e.target.value }))}
                          placeholder={k === 'turnover' ? 'valfritt' : 'kr/rad'} />
                      </label>
                    ))}
                    <button style={btnPrimary} onClick={submitScore}>Rätta veckan</button>
                  </div>
                  <span style={{ color: T.muted, fontSize: 12 }}>
                    Utdelningar i kr per vinnande rad och nivå. En nivå utan vinnare (eller under 15 kr) = 0.
                  </span>
                </div>
              )}
            </div>
          )}
        </>
      )}
      {statsOf != null && detail && <MatchStats matches={detail.matches} at={statsOf} onMove={setStatsOf} onClose={() => setStatsOf(null)} />}
    </div>
  );
}
