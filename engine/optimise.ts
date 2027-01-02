// The greedy U-system optimiser: the editor's Optimise, and the start of every generated U-system
// (gamba: optimise_custom in stryktipset_reduce.py).
import { band, baseSign, COLOURS, evaluateCustom, floorCut, halfGuard, MAX_FRAME, uSign, type Colour, type CustomStats, type Frame, type Group, type GroupInput, type Rules } from './frame'
import { rowDividend, SystemError, type MatchInput, type Pool } from './payout'
import { allowedRanges, chooseRanges, fold, type Choice, type Fold, type Range } from './ranges'

const MIN_GAIN = 0.01, MAX_STEPS = 16, REFINE_PASSES = 4, EXHAUSTIVE = 10_000_000, SELECT = 2_000_000

type Level = 'spike' | 'half' | 'full'
type Levels = Record<number, Level>
/** match -> 0 mathematical, 1.. the open user groups, then the auto groups */
type Placement = Map<number, number>
type State = { choice: Choice; levels: Levels; assign: Placement; soft: number; frame: Frame }
type Rank = [number, number, number, number]

export type OptimiseOptions = {
  floor?: number | null; ceiling?: number | null; undecided?: number[]; minGuarantee?: number | null
  noSpike?: number[]; noGroup?: Iterable<number>; mustGroup?: Set<number>; rules?: Rules | null
}
export type OptimiseResult =
  | { fits: true; frame: Frame; groups: Group[]; stats: CustomStats; placed: Record<string, Colour | null> }
  | { fits: false; reason: 'cap'; min_rows: number | null; frame: Frame }
  | { fits: false; reason: 'spikes'; frame: Frame }
  | { fits: false; reason: 'guarantee'; best_guarantee: number; frame: Frame; closest: { frame: Frame; groups: Group[] } | null }

const above = (a: Rank, b: Rank) => { for (let k = 0; k < 4; k++) if (a[k] !== b[k]) return a[k] > b[k]; return false }
const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d
/** The first of the highest. */
function top<T>(list: T[], rank: (x: T) => Rank): T {
  let out = list[0], r = rank(out)
  for (const x of list.slice(1)) { const y = rank(x); if (above(y, r)) { out = x; r = y } }
  return out
}

/** Every way to place k guards; auto groups are alike, so a new one is only opened as the next unused. */
export function* placements(k: number, nUser: number, nAuto: number): Generator<number[]> {
  const acc: number[] = []
  function* rec(used: number): Generator<number[]> {
    if (acc.length === k) { yield acc; return }
    for (let c = 0; c < 1 + nUser + Math.min(used + 1, nAuto); c++) {
      acc.push(c); yield* rec(c > nUser ? Math.max(used, c - nUser) : used); acc.pop()
    }
  }
  yield* rec(0)
}
export function countPlacements(k: number, nUser: number, nAuto: number): number {
  let ways = [1]
  for (; k > 0; k--) {
    const next: number[] = []
    ways.forEach((w, used) => {
      next[used] = (next[used] ?? 0) + w * (1 + nUser + Math.min(used, nAuto))
      if (used < nAuto) next[used + 1] = (next[used + 1] ?? 0) + w
    })
    ways = next
  }
  return ways.reduce((a, b) => a + b, 0)
}

/** An auto group that rules nothing out is no condition; one that leaves no choice is a narrower frame. */
export function tidyGroups(frameIn: Frame, groups: Group[], free: readonly Colour[]): { frame: Frame; groups: Group[] } {
  const frame = { ...frameIn }, out: Group[] = []
  for (const g of groups) {
    const { min_correct: lo, max_correct: hi, n } = g
    if (g.auto && lo === 0 && hi === n) continue
    if (g.auto && lo === hi && (lo === 0 || lo === n)) {
      for (const i of g.matches) frame[i] = lo === n ? g.base[i] : [...frame[i]].filter((o) => o !== g.base[i]).join('')
      continue
    }
    out.push({ ...g })
  }
  out.filter((g) => g.auto).forEach((g, k) => { g.colour = free[k] })
  return { frame, groups: out }
}

export function optimiseCustom(matches: MatchInput[], pool: Pool, fixed: Frame, groupsIn: GroupInput[], cap: number, o: OptimiseOptions = {}): OptimiseResult {
  const { floor, ceiling, rules } = o, minG = o.minGuarantee || null
  const by = new Map(matches.map((m) => [m.match_idx, m])), all = matches.map((m) => m.match_idx).sort((a, b) => a - b)
  const free = all.filter((i) => !(i in fixed)), noSpike = new Set(o.noSpike ?? []), noGroup = new Set(o.noGroup ?? [])
  const undecided = [...(o.undecided ?? [])].map(Number).sort((a, b) => a - b)
  if (!(cap >= 1 && cap <= MAX_FRAME)) throw new SystemError(`Max rader måste vara 1–${MAX_FRAME.toLocaleString('sv-SE')}`)
  for (const i of undecided) {
    if ((fixed[i] ?? '').length < 2) throw new SystemError(`Match ${i}: bara en gardering kan lämnas åt programmet`)
    if (groupsIn.some((g) => g.matches.map(Number).includes(i))) throw new SystemError(`Match ${i} ligger både i en grupp och lämnad åt programmet`)
  }
  const user = groupsIn.filter((g) => g.matches.length), freeColours = COLOURS.filter((c) => !user.some((g) => g.colour === c))
  const openUser = user.flatMap((g, k) => (g.fixed_range ? [] : [k])), nUser = openUser.length, nAuto = freeColours.length, nSlots = 1 + nUser + nAuto
  const userSign: Record<number, string> = {}
  for (const g of user) for (const i of g.matches) userSign[i] = g.base?.[i] ?? ''
  const cut = floor ? floorCut(floor) : 0, inBand = band(pool, floor, ceiling)
  const nearness = cut ? (q: number) => Math.min(rowDividend(pool, q) / cut, 1) : undefined

  const frameOf = (lv: Levels): Frame => {
    const f: Frame = {}
    for (const i of all) { const m = by.get(i)!; f[i] = i in fixed ? fixed[i] : lv[i] === 'spike' ? baseSign(m) : lv[i] === 'half' ? halfGuard(m) : '1X2' }
    return f
  }
  const sizeOf = (f: Frame) => all.reduce((n, i) => n * f[i].length, 1), spikesOf = (f: Frame) => all.filter((i) => f[i].length === 1).length
  const placeable = (lv: Levels) => [...undecided, ...free.filter((i) => lv[i] !== 'spike' && !noGroup.has(i))].sort((a, b) => a - b)

  /** The starting placement: with rules, the biggest crowd favourites dealt over as few groups as hold them. */
  const split = (lv: Levels): Placement => {
    const items = placeable(lv), f = frameOf(lv)
    if (!rules) return new Map(items.map((i) => [i, nAuto === 0 ? 0 : 1 + nUser + (f[i].length === 2 || nAuto === 1 ? 0 : 1)]))
    const out: Placement = new Map(items.map((i) => [i, 0])), k = Math.min(nAuto, Math.ceil(items.length / rules.max_group))
    const fav = (i: number) => Math.max(...Object.values(by.get(i)!.folket))
    ;[...items].sort((a, b) => fav(b) - fav(a)).slice(0, k * rules.max_group).forEach((i, at) => out.set(i, 1 + nUser + (at % k)))
    return out
  }
  const spikesOk = (lv: Levels) => rules?.max_spikes == null || spikesOf(frameOf(lv)) <= rules.max_spikes
  const withinLimits = (lv: Levels) => { if (!rules) return true; const f = frameOf(lv); return sizeOf(f) <= rules.max_frame && spikesOf(f) >= rules.min_spikes }

  let lastKey = '', last: Fold | null = null, lastFrame: Frame = {}
  const foldOf = (lv: Levels) => {
    const frame = frameOf(lv), key = all.map((i) => frame[i]).join()
    if (key !== lastKey) {
      const signs: Record<number, string> = {}
      for (const i of all) signs[i] = userSign[i] ?? uSign(by.get(i)!, frame[i])
      lastKey = key; lastFrame = frame
      last = sizeOf(frame) > MAX_FRAME ? null : fold(matches, frame, signs, inBand, nearness)
    }
    return last
  }

  /** The groups a placement makes: members per group, the user's first. */
  const members = (assign: Placement) => {
    const g = user.map((x) => x.matches.map(Number)), autos: number[][] = freeColours.map(() => [])
    for (const [i, s] of assign) if (s > nUser) autos[s - nUser - 1].push(i); else if (s > 0) g[openUser[s - 1]].push(i)
    return { user: g, autos: autos.filter((a) => a.length) }
  }
  const slot = new Int8Array(13), must = [...(o.mustGroup ?? [])]
  const evaluate = (lv: Levels, assign: Placement, g = minG): State | null => {
    const m = members(assign), lists = [...m.user, ...m.autos]
    // a guard that must lie in a group needs company there; alone only while it is the only guard, which growing the frame mends
    if (assign.size > 1 && must.some((i) => !lists.some((x) => x.length > 1 && x.includes(i)))) return null
    if (rules && lists.some((x, k) => x.length > Math.max(rules.max_group, user[k]?.matches.length ?? 0))) return null
    const f = foldOf(lv)
    if (!f) return null
    slot.fill(-1)
    lists.forEach((x, k) => { for (const i of x) { const at = f.guards.indexOf(i); if (at < 0) throw new SystemError(`Match ${i} är en spik och kan inte ligga i en grupp`); slot[at] = k } })
    const options = lists.map((x, k): Range[] => {
      const u = user[k]
      if (u?.fixed_range) return [[u.min_correct ?? 0, u.max_correct ?? x.length]]
      return allowedRanges(x.length, !!rules, !!u || x.some((i) => i in fixed || noSpike.has(i)))
    })
    return { choice: chooseRanges(f, slot, lists.map((x) => x.length), options, cap, g), levels: lv, assign, soft: f.soft, frame: lastFrame }
  }
  const rank = (st: State | null): Rank => {
    if (!st || !st.choice.capOk) return [-1, 0, 0, 0]
    const c = st.choice
    return c.fits ? [1, round(c.p13, 12), -c.rows, st.soft] : [0, round(c.reach, 9), round(c.free, 12), st.soft]
  }
  const ok = (st: State | null): st is State => rank(st)[0] >= 0
  const groupsOf = (st: State, ranges: readonly Range[]): Group[] => {
    const m = members(st.assign), make = (matches: number[], colour: Colour, r: Range, extra: Partial<Group>): Group => ({
      colour, matches: [...matches].sort((a, b) => a - b), base: Object.fromEntries(matches.map((i) => [i, userSign[i] ?? uSign(by.get(i)!, st.frame[i])])),
      n: matches.length, min_correct: r[0], max_correct: r[1], ...extra })
    return [...m.user.map((x, k) => make(x, user[k].colour as Colour, ranges[k], user[k].fixed_range ? { fixed_range: true } : {})),
      ...m.autos.map((x, k) => make(x, freeColours[k], ranges[user.length + k], { auto: true }))]
  }

  /** Move one guard at a time to the place that raises the result most. */
  const refine = (st: State): State => {
    for (let pass = 0; pass < REFINE_PASSES; pass++) {
      let moved = false
      for (const i of [...st.assign.keys()].sort((a, b) => a - b)) for (let s = 0; s < nSlots; s++) {
        if (s === st.assign.get(i)) continue
        const trial = evaluate(st.levels, new Map(st.assign).set(i, s))
        if (trial && above(rank(trial), rank(st))) { st = trial; moved = true }
      }
      if (!moved) break
    }
    return st
  }

  /** Grow the frame one guard at a time; the frames on the way, fewest guards first. */
  const grow = (g: number | null, spikesFirst = false): { path: Levels[]; state: State | null } => {
    let lv: Levels = Object.fromEntries(free.map((i) => [i, noSpike.has(i) ? 'half' : 'spike'])), cur = evaluate(lv, split(lv), g)
    const path = [lv]
    for (let step = 0; step < MAX_STEPS; step++) {
      const over = spikesFirst && !spikesOk(lv), list: State[] = []
      for (const i of free) {
        if (lv[i] === 'full' || (over && lv[i] !== 'spike')) continue
        const trial: Levels = { ...lv, [i]: lv[i] === 'spike' ? 'half' : 'full' }
        if (!withinLimits(trial)) continue
        const st = evaluate(trial, split(trial), g)
        if (ok(st)) list.push(st)
      }
      if (!list.length) break
      const st = top(list, rank)
      if (spikesOk(lv)) {
        if (cur?.choice.fits ? !st.choice.fits || st.choice.p13 < cur.choice.p13 * (1 + MIN_GAIN) : !above(rank(st), rank(cur))) break
      }
      lv = st.levels; cur = st; path.push(lv)
    }
    return { path, state: cur }
  }

  const start: Levels = Object.fromEntries(free.map((i) => [i, noSpike.has(i) ? 'half' : 'spike'])), first = evaluate(start, split(start), null)
  if (!ok(first)) return { fits: false, reason: 'cap', min_rows: (first as State | null)?.choice.minRows ?? null, frame: frameOf(start) }
  const seen = new Set<string>(), path: Levels[] = [], add = (list: Levels[]) => { for (const lv of list) { const k = free.map((i) => lv[i]).join(); if (!seen.has(k)) { seen.add(k); path.push(lv) } } }
  const plain = grow(null)
  let state = plain.state!
  add(plain.path)
  if (minG) add(grow(minG).path)
  if (!path.some(spikesOk)) {
    const s = grow(null, true)
    if (!minG) state = s.state!
    add(s.path)
    if (minG) add(grow(minG, true).path)
  }

  let candidates: State[]
  if (minG) {
    const starts = (lv: Levels): State[] => {
      const items = placeable(lv), tries: Placement[] = [split(lv), new Map(items.map((i) => [i, 0]))]
      if (nAuto && items.length > 1) tries.push(new Map(items.map((i) => [i, 1 + nUser])))
      return tries.map((a) => evaluate(lv, a)).filter(ok)
    }
    const found: { full: State; greedy: State }[] = []
    for (const lv of path) {
      if (!spikesOk(lv)) continue
      const refined = starts(lv).map(refine), greedy = refined.length ? top(refined, rank) : null
      const items = placeable(lv), rows = sizeOf(frameOf(lv))
      let full: State | null = null
      if (items.length && countPlacements(items.length, nUser, nAuto) * rows <= SELECT) {
        for (const ch of placements(items.length, nUser, nAuto)) {
          const st = evaluate(lv, new Map(items.map((i, k) => [i, ch[k]])))
          if (ok(st) && (!full || above(rank(st), rank(full)))) full = st
        }
      }
      full ??= greedy
      if (full) found.push({ full, greedy: greedy ?? full })
    }
    if (!found.length) return { fits: false, reason: 'spikes', frame: state.frame }
    const best = top(found, (f) => rank(f.full))
    const others = found.map((f, k) => ({ f, k })).sort((a, b) => (above(rank(a.f.greedy), rank(b.f.greedy)) ? -1 : above(rank(b.f.greedy), rank(a.f.greedy)) ? 1 : a.k - b.k))
    candidates = [best.full, ...others.slice(0, 2).filter((x) => x.f !== best).map((x) => x.f.greedy)]
  } else {
    if (!spikesOk(state.levels)) return { fits: false, reason: 'spikes', frame: state.frame }
    candidates = [state]
  }

  const place = (st: State): State => {
    const items = placeable(st.levels)
    if (items.length && countPlacements(items.length, nUser, nAuto) * sizeOf(st.frame) <= EXHAUSTIVE) {
      let best = st
      for (const ch of placements(items.length, nUser, nAuto)) {
        const x = evaluate(st.levels, new Map(items.map((i, k) => [i, ch[k]])))
        if (x && above(rank(x), rank(best))) best = x
      }
      return best
    }
    if (!items.length || minG) return st
    const from = [st], one = nAuto && items.length > 1 ? evaluate(st.levels, new Map(items.map((i) => [i, 1 + nUser]))) : null
    if (ok(one)) from.push(one)
    return top(from.map(refine), rank)
  }
  state = top(candidates.map(place), rank)

  if (!state.choice.fits) {
    const c = state.choice
    return { fits: false, reason: 'guarantee', best_guarantee: c.reach, frame: state.frame,
      closest: c.reachRanges.length || c.free > 0 ? tidyGroups(state.frame, groupsOf(state, c.reachRanges), freeColours) : null }
  }
  const { frame, groups } = tidyGroups(state.frame, groupsOf(state, state.choice.ranges), freeColours)
  const stats = evaluateCustom(matches, pool, frame, groups, floor, ceiling)
  return { fits: true, frame, groups: stats.groups, stats,
    placed: Object.fromEntries(undecided.map((i) => [i, stats.groups.find((g) => g.matches.includes(i))?.colour ?? null])) }
}
