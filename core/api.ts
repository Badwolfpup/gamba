// The addresses the page asks, the same on the computer and on the phone.
import type { GroupInput } from '../engine/frame'
import { MIN_SPIKES, structureRules } from '../engine/frame'
import { OUTCOMES, type Sign } from '../engine/payout'
import { PCAPS } from '../engine/psystem'
import { CAPS } from '../engine/usystem'
import type { App, RoundSigns } from './app'
import { leagueKind } from './names'
import { DATE } from './store'
import { buildOwn, conditions, couponOf, fixedOf, hitsOf, inputs, LABELS, marginOf, payoutEstimate, previewOwn, rowNow, rowsOfCoupon, signsOf, type OwnSystem } from './systems'
import { isGame, newId, nowIso, Refusal, started, type Coupon, type Draft, type Game, type Round } from './types'

export type Request = { method: string; path: string; query: URLSearchParams; body: unknown }
export type Response = { status: number; body: unknown; text?: string; file?: string }
const TIERS = ['13', '12', '11', '10'] as const
/** Cup and international matches from which a round is counted by itself in the statistics. */
const SPECIAL = 3
const ok = (body: unknown): Response => ({ status: 200, body })

const pickOut = (c: Pick<Coupon, 'picks'>) => c.picks
function couponOut(r: Round, c: Coupon) {
  const s = c.score, picks = pickOut(c)
  return { id: c.id, system_type: c.system, system_label: LABELS[c.system] ?? c.system, is_custom: c.is_custom, custom_kind: c.kind, locked: c.locked, created_at: c.created_at,
    total_rows: c.cost, total_cost: c.cost, correct_count: s?.correct_count ?? null, winnings: s?.winnings ?? null,
    hits_13: s?.hits_13 ?? null, hits_12: s?.hits_12 ?? null, hits_11: s?.hits_11 ?? null, hits_10: s?.hits_10 ?? null,
    reduction: c.reduction, picks, conditions: conditions(r, picks, c.rows, c.reduction), payout_est: payoutEstimate(r, c) }
}
function week(r: Round) {
  const now = rowNow(r), d = r.result?.dividends
  return {
    week: { coupon_date: r.date, status: r.result ? 'scored' : 'pending', result_row: r.result?.row ?? null, notes: r.notes, draw: r.draw, closes: r.closes, folket_refreshed_at: r.folket_at,
      dividends: Object.fromEntries(TIERS.map((t) => [t, d?.[t] ?? null])), turnover: r.turnover, row_now: now.row, row_projection: now.projection,
      turnover_est: r.pool.turnover_est ?? null, turnover_rule: r.pool.turnover_rule ?? null, pick_signs: r.pick_signs },
    matches: r.matches.map(({ model, own: _, ...m }) => ({ ...m, blend: model, final_result: r.result?.row[m.match_idx - 1] ?? null })),
    coupons: [...r.coupons].sort((a, b) => a.cost - b.cost).map((c) => couponOut(r, c)),
  }
}

function summary(rounds: Round[], kind: string) {
  const special = new Set(rounds.filter((r) => r.matches.filter((m) => ['cup', 'international'].includes(leagueKind(m.league) ?? '')).length >= SPECIAL).map((r) => r.date))
  const scored = rounds.filter((r) => r.result), used = kind === 'all' ? rounds : rounds.filter((r) => special.has(r.date) === (kind === 'special'))
  type Row = { coupon_date: string; name: string; best_hit: number; cost: number; winnings: number }
  type Sys = { key: string; label: string; n_scored: number; n_pending: number; cost: number; winnings: number; hits: Record<string, number>; paid: number; best: { coupon_date: string; net: number; name: string } | null; coupons: Row[] | null }
  const systems = new Map<string, Sys>(), coupons: (Row & { key: string; result_row: string; dividend_13: number | null })[] = [], cents = (x: number) => Math.round(x * 100) / 100
  for (const r of used) for (const c of [...r.coupons].sort((a, b) => Number(b.is_custom) - Number(a.is_custom) || a.cost - b.cost)) {
    const key = c.is_custom ? 'custom' : c.system
    let s = systems.get(key)
    if (!s) systems.set(key, (s = { key, label: key === 'custom' ? 'Mina system' : LABELS[key] ?? key, n_scored: 0, n_pending: 0, cost: 0, winnings: 0, hits: { 13: 0, 12: 0, 11: 0, 10: 0 }, paid: 0, best: null, coupons: key === 'custom' ? [] : null }))
    if (!r.result || !c.score) { s.n_pending++; continue }
    const row: Row = { coupon_date: r.date, name: c.system, best_hit: c.score.correct_count, cost: c.cost, winnings: c.score.winnings }, net = row.winnings - row.cost
    s.n_scored++; s.cost += row.cost; s.winnings += row.winnings; if (row.winnings > 0) s.paid++
    for (const t of TIERS) s.hits[t] += c.score[`hits_${t}`]
    if (!s.best || net > s.best.net) s.best = { coupon_date: r.date, net: cents(net), name: c.system }
    s.coupons?.push(row)
    coupons.push({ ...row, key, result_row: r.result.row, dividend_13: r.result.dividends['13'] ?? null })
  }
  const order = ['m7h', 'm3f3h', 'm10h', 'u200', 'u500', 'u1000', 'p200', 'p500', 'p1000', 'custom'], money = (cost: number, won: number) => ({ cost: cents(cost), winnings: cents(won), net: cents(won - cost), roi: cost ? (won - cost) / cost : null })
  const out = [...systems.values()].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)).map((s) => ({ ...s, ...money(s.cost, s.winnings) })), sum = (f: (s: Sys) => number) => out.reduce((n, s) => n + f(s), 0)
  return { kind, weeks: { normal: scored.filter((r) => !special.has(r.date)).length, special: scored.filter((r) => special.has(r.date)).length }, special_min: SPECIAL, systems: out, coupons,
    totals: { ...money(sum((s) => s.cost), sum((s) => s.winnings)), n_scored: sum((s) => s.n_scored), n_pending: sum((s) => s.n_pending) } }
}

function roundSigns(b: Partial<RoundSigns>): RoundSigns {
  const f = signsOf(b.fixed_signs ?? {}, false), nums = (x?: number[]) => [...new Set((x ?? []).map(Number))].sort((x, y) => x - y)
  const math = nums(b.fixed_math), group = nums(b.fixed_group)
  for (const i of math) if ((f[i] ?? '').length < 2) throw new Refusal(400, `Match ${i}: en matematisk gardering behöver två eller tre tecken.`)
  for (const i of group) {
    if ((f[i] ?? '').length < 2) throw new Refusal(400, `Match ${i}: U behöver två eller tre tecken.`)
    if (math.includes(i)) throw new Refusal(400, `Match ${i} kan inte ha både M och U.`)
  }
  const picks = signsOf(b.pick_signs ?? {}, false)
  for (const [i, s] of Object.entries(picks)) if (s.length !== 1 || !group.includes(Number(i)) || !f[Number(i)].includes(s)) throw new Refusal(400, `Match ${i}: U-tecknet ska vara ett av matchens tecken, med U ibockat.`)
  return { fixed_signs: Object.fromEntries(Object.entries(f)), fixed_math: math, fixed_group: group, pick_signs: Object.fromEntries(Object.entries(picks)) as Record<string, Sign> }
}
const open = (r: Round) => { if (r.result) throw new Refusal(400, 'Omgången är redan rättad.'); if (started(r)) throw new Refusal(400, 'Omgången har startat, så systemen är låsta.') }
const unlocked = (c: Coupon) => { if (c.locked) throw new Refusal(400, `${c.system} är markerat som spelat. Ta bort markeringen först.`) }
const purge = (r: Round) => { if (started(r) && r.drafts.length) { const at = nowIso(); for (const d of r.drafts) r.gone[d.id] = at; r.drafts = [] } }

type SliderSettings = { system: string; floor: number; min_guarantee?: number | null; min_spikes?: number | null; max_spikes?: number | null; ceiling_x?: number | null }
async function rebuilt(app: App, r: Round, s: SliderSettings) {
  const p = s.system in PCAPS
  if (!p && !(s.system in CAPS)) throw new Refusal(400, `Okänt system: ${s.system}`)
  if (p ? !(s.floor > 0) : !(s.floor >= 0)) throw new Refusal(400, 'Ett P-system behöver en lägsta utdelning.')
  if (s.ceiling_x && s.ceiling_x < 2) throw new Refusal(400, 'Högsta utdelningen måste vara minst dubbla den lägsta.')
  return app.host.run({ kind: 'system', system: s.system, game: r.game, pool: r.pool, matches: inputs(r, true),
    options: { fixed: fixedOf(r), fixedMath: r.fixed_math, fixedGroup: r.fixed_group, floor: s.floor, minGuarantee: s.min_guarantee ?? undefined, minSpikes: s.min_spikes ?? MIN_SPIKES, maxSpikes: s.max_spikes, ceilingX: s.ceiling_x || null } }, 'systemet')
}
const draftIn = (b: Partial<Draft>) => {
  const name = String(b.name ?? '').trim().slice(0, 100)
  if (!name || !b.state || typeof b.state !== 'object') throw new Refusal(400, 'Utkastet saknar namn eller innehåll.')
  return { name, kind: String(b.kind ?? 'mathematical'), state: b.state, updated_at: nowIso() }
}
const free = (r: Round, name: string, but?: string) => { if (r.coupons.some((c) => c.system === name && c.id !== but)) throw new Refusal(400, `Det finns redan ett system som heter ${name} i omgången.`) }

async function route(app: App, q: Request): Promise<Response> {
  const parts = q.path.replace(/^\/api\//, '').split('/').map(decodeURIComponent), { store } = app, B = (q.body ?? {}) as Record<string, never>, on = `${q.method} ${parts[1] ?? parts[0]}`
  if (parts[0] === 'data_status') { if (q.method === 'POST') await app.results.refresh(undefined, true); return ok(await app.results.status()) }
  if (parts[0] !== 'stryktipset') throw new Refusal(404, 'Finns inte.')
  const g = q.query.get('game') ?? 'stryktipset'
  if (!isGame(g)) throw new Refusal(400, 'Okänt spel.')
  const game: Game = g

  switch (on) {
    case 'GET weeks': return ok({ broken: store.broken, weeks: (await store.list(game)).map((r) => ({ coupon_date: r.date, status: r.result ? 'scored' : 'pending', result_row: r.result?.row ?? null,
      best_hit: r.result ? r.coupons.reduce((n, c) => Math.max(n, c.score?.correct_count ?? 0), 0) : null, cost: r.coupons.reduce((n, c) => n + c.cost, 0),
      winnings: r.result ? r.coupons.reduce((n, c) => n + (c.score?.winnings ?? 0), 0) : null })) })
    case 'GET summary': return ok(summary(await store.list(game), q.query.get('kind') ?? 'all'))
    case 'GET next':
      if (parts[2] === 'status') return ok(app.jobs[game] ?? { state: 'idle' })
      try { return ok({ ...(await app.preview(game)), job: app.jobs[game] ?? null }) } catch (e) { if (e instanceof Refusal && e.status === 404) return ok({ open: false, reason: e.message }); throw e }
    case 'POST next': return ok(await app.open(game, Number(B.draw), !!B.exception, roundSigns(B), Array.isArray(B.absent) ? (B.absent as unknown[]).map(String) : []))
    case 'GET stats': {
      const s = (k: string) => q.query.get(k) ?? ''
      if (parts[2] !== 'match') return ok(await app.stats(s('league'), s('home'), s('away')))
      if (!/^[a-z0-9._]+$/.test(s('slug')) || !/^\d+$/.test(s('id'))) throw new Refusal(400, 'Okänd match.')
      return ok(await app.espn.detail(s('slug'), s('id')))
    }
    case 'GET names': return ok((await app.names.get()).names)
    case 'PUT names': {
      const { name, team } = B as unknown as { name: string; team: string | null }, names = { ...(await app.names.get()).names }
      if (typeof name !== 'string' || !name) throw new Refusal(400, 'Namnet saknas.')
      if (team) names[name] = team; else delete names[name]
      await app.names.set({ names })
      return ok({ ok: true })
    }
  }
  if (parts[1] === 'coupon') {
    const id = parts[2], r = await store.couponRound(id), c = r.coupons.find((x) => x.id === id)!
    if (parts[3] === 'lock' && q.method === 'PUT') {
      await store.update(r.game, r.date, (x) => { const y = x.coupons.find((z) => z.id === id)!; y.locked = !!B.locked; y.locked_at = nowIso() })
      return ok({ ok: true, coupon_id: id, locked: !!B.locked })
    }
    if (parts[3] === 'rows') {
      const rows = rowsOfCoupon(c), title = r.game[0].toUpperCase() + r.game.slice(1)
      if (q.query.get('format') !== 'svs') return { status: 200, body: null, text: `${rows.join('\n')}\n` }
      return { status: 200, body: null, text: `${[title, ...rows.map((x) => `E,${[...x].join(',')}`)].join('\r\n')}\r\n`, file: `${r.game}_${r.date}_${c.system.replace(/[^\p{L}\p{N}_-]/gu, '_')}.txt` }
    }
  }
  if (parts[1] === 'custom') {
    const id = parts[2], r = await store.couponRound(id), c = r.coupons.find((x) => x.id === id)!
    if (!c.is_custom) throw new Refusal(404, 'Det egna systemet finns inte.')
    open(r); unlocked(c)
    if (q.method === 'DELETE') { await store.update(r.game, r.date, (x) => { x.coupons = x.coupons.filter((y) => y.id !== id); x.gone[id] = nowIso() }); return ok({ ok: true }) }
    const own = buildOwn(r, B as unknown as OwnSystem), at = nowIso()
    await store.update(r.game, r.date, (x) => { free(x, own.system, id); Object.assign(x.coupons.find((y) => y.id === id)!, own, { created_at: at, changed_at: at }) })
    return ok({ ok: true, coupon_id: id, total_rows: own.cost, total_cost: own.cost })
  }
  if (parts[1] === 'drafts') {
    const id = parts[2], r = await store.draftRound(id)
    await store.update(r.game, r.date, (x) => {
      if (q.method === 'DELETE') { x.drafts = x.drafts.filter((d) => d.id !== id); x.gone[id] = nowIso(); return }
      if (started(x)) throw new Refusal(400, 'Omgången har startat, så utkast sparas inte längre.')
      Object.assign(x.drafts.find((d) => d.id === id)!, draftIn(B))
    })
    return ok({ id, ok: true })
  }
  if (parts[1] !== 'week' || !DATE.test(parts[2] ?? '')) throw new Refusal(404, 'Finns inte.')
  const date = parts[2], what = [q.method, ...parts.slice(3)].join(' '), r = await store.get(game, date)
  switch (what) {
    case 'GET': return ok(week(r))
    case 'POST refresh': return ok(await app.refresh(game, date))
    case 'PUT round_signs': { const s = roundSigns(B); return ok({ ...(await app.refresh(game, date, s)), ...s }) }
    case 'GET reduce': {
      const n = (k: string) => (q.query.get(k) ? Number(q.query.get(k)) : null)
      const b = await rebuilt(app, r, { system: q.query.get('system') ?? '', floor: n('floor') ?? 0, min_guarantee: n('min_guarantee'), min_spikes: n('min_spikes'), max_spikes: n('max_spikes'), ceiling_x: n('ceiling_x') })
      return ok(couponOut(r, couponOf(b)))
    }
    case 'POST reduce apply': {
      open(r)
      const s = B as unknown as SliderSettings, old = r.coupons.find((c) => !c.is_custom && c.system === s.system)
      if (!old) throw new Refusal(404, `Omgången har inget ${s.system}.`)
      unlocked(old)
      const c = couponOf(await rebuilt(app, r, s))
      await store.update(game, date, (x) => { open(x); const k = x.coupons.findIndex((y) => !y.is_custom && y.system === s.system); unlocked(x.coupons[k]); x.coupons[k] = c; x.generated_at = c.created_at })
      return ok({ ok: true, coupon_id: c.id, rows: c.cost, floor: c.reduction?.floor ?? 0, p13: c.reduction?.p13, min_dividend: c.reduction?.min_dividend, guarantee: c.reduction?.guarantee ?? null })
    }
    case 'GET live_value': {
      if (r.result || !started(r) || !r.draw) return ok({ live: false })
      const f = await app.forecast(r).catch(() => null)
      if (!f) return ok({ live: false, reason: 'Svenska Spels prognos är inte tillgänglig.' })
      return ok({ live: true, draw: r.draw, row: f.row, state: f.state, updated: f.updated, tiers: f.tiers, coupons: Object.fromEntries(r.coupons.map((c) => {
        const h = hitsOf(c, f.row), tiers: Record<string, { rows: number; winnings: number | null }> = {}
        let won = 0, unknown = false
        for (const t of TIERS) {
          const rows = h[`hits_${t}`], tier = f.tiers[t] ?? { value: 0, winners: 0 }, lone = rows > 0 && !tier.winners && !tier.value
          tiers[t] = { rows, winnings: lone ? null : Math.round(rows * tier.value * 100) / 100 }
          won += tiers[t].winnings ?? 0; unknown ||= lone
        }
        return [c.id, { tiers, winnings: won, cost: c.cost, net: won - c.cost, unknown, best: h.correct_count }]
      })) })
    }
    case 'POST score': {
      const row = String(B.result_row ?? '').toUpperCase().replace(/\s/g, '')
      if (row.length !== 13 || [...row].some((o) => !OUTCOMES.includes(o as Sign))) throw new Refusal(400, 'Resultatraden måste vara 13 tecken 1 / X / 2.')
      if (!started(r)) throw new Refusal(400, 'Omgången har inte startat.')
      const pay = (t: string) => Number(B[`dividend_${t}`] ?? 0) || 0
      return ok(await app.score(game, date, { row, dividends: { 13: pay('13'), 12: pay('12'), 11: pay('11'), 10: pay('10') } }, B.turnover == null ? null : Number(B.turnover)))
    }
    case 'POST custom': {
      open(r)
      const own = buildOwn(r, B as unknown as OwnSystem), at = nowIso(), c: Coupon = { id: newId(), is_custom: true, locked: false, locked_at: null, created_at: at, changed_at: at, score: null, ...own }
      await store.update(game, date, (x) => { free(x, c.system); x.coupons.push(c) })
      return ok({ ok: true, coupon_id: c.id, total_rows: c.cost, total_cost: c.cost })
    }
    case 'POST custom preview': { const { rows: _, ...stats } = previewOwn(r, B as unknown as OwnSystem); return ok(stats) }
    case 'POST custom optimise': {
      const b = B as unknown as OwnSystem & { undecided?: number[]; cap: number }, fixed = signsOf(b.picks, false), round = { game, pool: r.pool, matches: inputs(r) }
      const out = b.kind === 'payout'
        ? await app.host.run({ kind: 'optimise-payout', ...round, fixed, cap: b.cap, floor: b.floor ?? 0, margin: marginOf(b.margin), minSpikes: b.min_spikes ?? null, maxSpikes: b.max_spikes ?? null }, 'editorn')
        : await app.host.run({ kind: 'optimise', ...round, fixed, groups: (b.groups ?? []) as GroupInput[], cap: b.cap, floor: b.floor ?? null, ceiling: b.ceiling ?? null, undecided: b.undecided ?? [],
          minGuarantee: b.min_guarantee ?? null, rules: structureRules(b.cap, b.min_spikes, b.max_spikes) }, 'editorn')
      return ok({ ...out, frame: Object.fromEntries(Object.entries(out.frame).map(([i, s]) => [i, [...s]])) })
    }
    case 'GET drafts':
      if (started(r) && r.drafts.length) await store.update(game, date, purge)
      return ok([...(await store.get(game, date)).drafts].sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1)))
    case 'POST drafts': {
      const d: Draft = { id: newId(), ...draftIn(B) }
      await store.update(game, date, (x) => { if (started(x)) throw new Refusal(400, 'Omgången har startat, så utkast sparas inte längre.'); x.drafts.push(d) })
      return ok({ id: d.id })
    }
  }
  throw new Refusal(404, 'Finns inte.')
}

export async function handle(app: App, q: Request): Promise<Response> {
  try { return await route(app, q) } catch (e) {
    if (e instanceof Refusal) return { status: e.status, body: { detail: e.message } }
    console.error(e)
    return { status: 502, body: { detail: e instanceof TypeError && /fetch/i.test(e.message) ? 'Ingen kontakt med nätet.' : `Något gick fel: ${(e as Error).message}` } }
  }
}
