// Two versions of the same round, from two devices, made into one. The order of the two never matters, and
// merging twice changes nothing.
import { frameOf, GENERATED, scoreCoupon } from './systems'
import { firstKickoff, type Coupon, type Draft, type Round } from './types'

const later = (a: string | null | undefined, b: string | null | undefined) => (a ?? '') > (b ?? '')
const newest = <T>(a: T, b: T, at: (x: T) => string | null | undefined): T =>
  later(at(a), at(b)) ? a : later(at(b), at(a)) ? b : JSON.stringify(a) >= JSON.stringify(b) ? a : b

const ownName = (c: Coupon) => {
  const n = Object.values(frameOf(c)).map((s) => s.length), kind = c.reduction ? (c.reduction.kind === 'payout' ? 'P' : 'U') : 'M'
  return `${kind}${n.filter((x) => x === 3).length}-${n.filter((x) => x === 2).length}-${c.cost}`
}

export function mergeRounds(a: Round, b: Round): Round {
  const start = firstKickoff(a), inTime = (at: string | null) => !!at && Date.parse(at) < start
  // after the first kickoff the round is what it was: a later change of folket, signs or systems does not count
  const at = (x: Round) => (inTime(x.updated_at) ? x.updated_at : ''), base = newest(a, b, at), other = base === a ? b : a
  const gone: Record<string, string> = { ...a.gone }
  for (const [id, t] of Object.entries(b.gone)) if (later(t, gone[id])) gone[id] = t

  const byId = new Map<string, Coupon>()
  for (const c of [...a.coupons, ...b.coupons]) {
    const x = byId.get(c.id)
    if (!x) { byId.set(c.id, c); continue }
    const content = newest(x, c, (y) => y.changed_at), lock = newest(x, c, (y) => y.locked_at)
    byId.set(c.id, { ...content, locked: lock.locked, locked_at: lock.locked_at })
  }
  const all = [...byId.values()].filter((c) => !later(gone[c.id], c.changed_at)), own = all.filter((c) => c.is_custom)
  const set = newest(a, b, (x) => (inTime(x.generated_at) ? x.generated_at : '')), inSet = new Set(set.coupons.map((c) => c.id)), generated: Coupon[] = []
  for (const system of new Set(all.filter((c) => !c.is_custom).map((c) => c.system))) {
    const these = all.filter((c) => !c.is_custom && c.system === system), locked = these.filter((c) => c.locked).sort((x, y) => (later(x.locked_at, y.locked_at) || (x.locked_at === y.locked_at && x.id > y.id) ? -1 : 1))
    if (!locked.length) { const c = these.find((x) => inSet.has(x.id)); if (c) generated.push(c); continue }
    generated.push(locked[0])
    // played on both, but not the same rows: both were played, so the second is kept as an own system
    for (const c of locked.slice(1)) own.push({ ...c, is_custom: true, kind: c.reduction ? c.reduction.kind : 'mathematical', system: ownName(c) })
  }
  const names = new Map<string, number>()
  own.sort((x, y) => (x.created_at < y.created_at || (x.created_at === y.created_at && x.id < y.id) ? -1 : 1))
  const named = own.map((c) => { const plain = c.system.replace(/ \(\d+\)$/, ''), n = (names.get(plain) ?? 0) + 1; names.set(plain, n); return n === 1 && plain === c.system ? c : { ...c, system: n === 1 ? plain : `${plain} (${n})` } })
  const rank = (c: Coupon) => { const i = GENERATED.indexOf(c.system); return i < 0 ? GENERATED.length : i }

  const drafts = new Map<string, Draft>()
  for (const d of [...a.drafts, ...b.drafts]) { const x = drafts.get(d.id); drafts.set(d.id, x ? newest(x, d, (y) => y.updated_at) : d) }
  const result = a.result && b.result ? newest(a.result, b.result, (x) => x.at) : a.result ?? b.result
  const out: Round = { ...base, gone, result, turnover: base.turnover ?? other.turnover, generated_at: set.generated_at, notes: set.notes,
    updated_at: later(a.updated_at, b.updated_at) ? a.updated_at : b.updated_at,
    matches: base.matches.map((m) => { const o = other.matches.find((x) => x.match_idx === m.match_idx); return o?.live && (!m.live || later(o.live.updated_at, m.live.updated_at)) ? { ...m, live: o.live } : m }),
    coupons: [...generated.sort((x, y) => rank(x) - rank(y) || (x.system < y.system ? -1 : 1)), ...named],
    drafts: [...drafts.values()].filter((d) => !later(gone[d.id], d.updated_at)).sort((x, y) => (x.id < y.id ? -1 : 1)) }
  if (result) out.coupons = out.coupons.map((c) => { const x = { ...c }; scoreCoupon(out, x); return x })
  return out
}

/** Short text that differs when the round does. */
export function digest(r: Round): string {
  const sorted = (x: unknown): unknown => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1)).map(([k, v]) => [k, sorted(v)])) : x)
  const s = JSON.stringify(sorted(r))
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677) }
  return `${s.length.toString(36)}-${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}`
}
