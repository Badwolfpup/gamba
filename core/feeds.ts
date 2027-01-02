// Svenska Spel's open feeds: the draw, the forecast and the result (gamba: fetch_stryktipset.py, fetch_livescores.py).
import type { Probs, Sign } from '../engine/payout'
import type { Dividends } from '../engine/score'
import { leagueCode, teamName } from './names'
import { drawLeagues, estimateTurnover } from './turnover'
import { Refusal, type Game, type Host, type Live, type Odds, type Pool } from './types'

const API = 'https://api.spela.svenskaspel.se/draw/1'
const PRODUCT: Record<Game, { id: number; guarantee: number }> = { stryktipset: { id: 1, guarantee: 10_000_000 }, europatipset: { id: 2, guarantee: 0 } }
/** The 13-pool's share of the turnover, in every week without extra money. */
export const POOL_13: Record<Game, number> = { stryktipset: 0.26, europatipset: 0.2535 }

type Three = { one?: string; x?: string; two?: string } | null
export type FeedMatch = {
  participants?: { type: string; name?: string }[]; league?: { name?: string; country?: { isoCode?: string } | null }; matchStart?: string
  sportEventStatus?: string; status?: string; statusTime?: string
  result?: { sportEventResultType?: string; home?: string | number | null; away?: string | number | null }[]
}
export type Draw = { drawNumber: number; regCloseTime: string; currentNetSale?: string; drawEvents: { eventNumber: number; match: FeedMatch; svenskaFolket?: Three; odds?: Three; startOdds?: Three }[] }

export const number = (s: unknown): number | null => {
  if (s === null || s === undefined || s === '') return null
  const n = Number(String(s).replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : null
}
const json = async <T>(host: Host, url: string) => JSON.parse(await host.get(url)) as T

export async function fetchDraw(host: Host, game: Game, draw?: number | null): Promise<Draw> {
  if (draw) { const d = await json<{ draw?: Draw } & Draw>(host, `${API}/${game}/draws/${draw}`); return d.draw ?? d }
  const open = (await json<{ draws?: Draw[] }>(host, `${API}/${game}/draws`)).draws?.[0]
  if (!open) throw new Refusal(404, 'Ingen öppen omgång just nu.')
  return open
}

export type SlateMatch = { match_idx: number; home: string; away: string; feed: [string, string]; league: string; kickoff_utc: string | null; folket: Probs; odds: Odds }
export type Slate = { date: string; draw: number; closes: string; sale: number | null; matches: SlateMatch[] }

const three = <T>(v: Three | undefined, f: (x: number | null) => T): Record<Sign, T> => ({ 1: f(number(v?.one)), X: f(number(v?.x)), 2: f(number(v?.two)) })

export function slateOf(draw: Draw, ownNames: Record<string, string>): Slate {
  const matches = [...draw.drawEvents].sort((a, b) => a.eventNumber - b.eventNumber).map((e): SlateMatch => {
    const name = (t: string) => e.match.participants?.find((p) => p.type === t)?.name?.trim() || '?', feed: [string, string] = [name('home'), name('away')]
    return { match_idx: e.eventNumber, home: teamName(feed[0], ownNames), away: teamName(feed[1], ownNames), feed, league: leagueCode(e.match.league),
      kickoff_utc: e.match.matchStart ? new Date(e.match.matchStart).toISOString() : null,
      folket: three(e.svenskaFolket, (x) => (x ?? 0) / 100), 
      // the opening odds until there are others
      odds: three(e.odds?.one && e.odds.x && e.odds.two ? e.odds : e.startOdds, (x) => x) }
  })
  if (matches.length !== 13) throw new Refusal(409, `Omgången har ${matches.length} matcher, inte 13. Är den färdigpublicerad?`)
  return { date: draw.regCloseTime.slice(0, 10), draw: draw.drawNumber, closes: draw.regCloseTime, sale: number(draw.currentNetSale), matches }
}

/** The published figure is the pool only when it is more than what a lone winner is guaranteed. */
export function pool13(game: Game, jackpot: number | null, guaranteed: number | null, turnover: number): [number, 'published' | 'share'] {
  return jackpot && (guaranteed === null || jackpot > guaranteed * 1.001) ? [jackpot, 'published'] : [POOL_13[game] * turnover, 'share']
}

export async function fetchPool(host: Host, game: Game, draw: Draw): Promise<Pool> {
  const sale = number(draw.currentNetSale) ?? 0
  let jackpot: number | null = null, guaranteed: number | null = null, text: string | null = null
  try {
    // the draw feed has no jackpot; the site's own menu data does
    const page = await host.get(`https://spela.svenskaspel.se/${game}`)
    const m = new RegExp(`"jackpot":\\[\\{"productId":${PRODUCT[game].id},(.*?)\\}\\]`).exec(page)
    const j = m && (JSON.parse(`{${m[1]}}`) as Record<string, unknown>)
    if (j && String(j.drawNumber) === String(draw.drawNumber)) {
      jackpot = number(j.jackpotAmount); guaranteed = number(j.guaranteedJackpotAmount)
      text = [j.jackpotAmountString, j.description].filter(Boolean).join(' · ').replace(/single winner guaranteed/i, 'garanterat till en ensam vinnare')
    }
  } catch { /* without it: the usual share of the turnover */ }
  const published = pool13(game, jackpot, guaranteed, 1)[1] === 'published' ? jackpot : null
  const model = estimateTurnover(game, drawLeagues(draw), draw.regCloseTime, published, POOL_13[game])
  let previous: number | null = null
  if (!model) {
    // summer: what the last draw closing on the same weekday sold for
    const day = new Date(draw.regCloseTime.slice(0, 10)).getUTCDay()
    for (let k = 1; k < 9 && previous === null; k++) {
      try {
        const r = (await json<{ result?: { regCloseTime?: string; currentNetSale?: string } }>(host, `${API}/${game}/draws/${draw.drawNumber - k}/result`)).result
        if (r?.regCloseTime && new Date(r.regCloseTime.slice(0, 10)).getUTCDay() === day) previous = number(r.currentNetSale)
      } catch { /* the one before, then */ }
    }
  }
  const turnover_est = model ? Math.max(sale, model.turnover) : Math.max(sale, previous ?? 0) || 30_000_000, [pool_13, pool_source] = pool13(game, jackpot, guaranteed, turnover_est)
  return { turnover_est, turnover_rule: model ? 'model' : 'previous draw', prev_draw_turnover: previous, turnover_so_far: sale, pool_13, pool_source,
    jackpot, jackpot_is_guaranteed: guaranteed !== null, jackpot_text: text, guaranteed_single: guaranteed ?? PRODUCT[game].guarantee }
}

export type Forecast = { row: string; tiers: Record<string, { value: number; winners: number }>; updated: string | null; state: string | null }
/** "If it ended now": a match not begun counts as a draw. */
export async function fetchForecast(host: Host, game: Game, draw: number): Promise<Forecast | null> {
  type F = { forecastResult?: { drawResults?: { eventNumber: number; outcome?: string }[]; winresult?: { winDiv: number; winValue?: string; winners?: number }[]; time?: string; drawStateText?: string } }
  const f = (await json<F>(host, `${API}/${game}/draws/forecast/${draw}`)).forecastResult ?? {}, events = [...(f.drawResults ?? [])].sort((a, b) => a.eventNumber - b.eventNumber)
  if (events.length !== 13) return null
  const tiers: Forecast['tiers'] = {}
  for (const w of f.winresult ?? []) if (w.winDiv >= 1 && w.winDiv <= 4) tiers[String(14 - w.winDiv)] = { value: number(w.winValue) ?? 0, winners: Number(w.winners ?? 0) }
  return { row: events.map((e) => e.outcome || 'X').join(''), tiers, updated: f.time ?? null, state: f.drawStateText ?? null }
}

export type Official = { row: string; dividends: Dividends; turnover: number | null; scores: Record<number, [number, number]> }
/** The settled result; null while an outcome or the dividends are missing. */
export async function fetchResult(host: Host, game: Game, draw: number): Promise<Official | null> {
  type R = { result?: { events?: { eventNumber: number; outcome?: string; outcomeScore?: { home?: unknown; away?: unknown } }[]; distribution?: { winDiv: number; amount?: string; winners?: number }[]; currentNetSale?: string } }
  const r = (await json<R>(host, `${API}/${game}/draws/${draw}/result`)).result ?? {}, events = [...(r.events ?? [])].sort((a, b) => a.eventNumber - b.eventNumber)
  if (events.length !== 13 || events.some((e) => !e.outcome)) return null
  const by = new Map((r.distribution ?? []).map((d) => [d.winDiv, d]))
  if ([0, 1, 2, 3].some((k) => !by.has(k))) return null
  const pay = (k: number) => (Number(by.get(k)!.winners ?? 0) > 0 ? number(by.get(k)!.amount) ?? 0 : 0)
  return { row: events.map((e) => e.outcome).join(''), dividends: { 13: pay(0), 12: pay(1), 11: pay(2), 10: pay(3) }, turnover: number(r.currentNetSale),
    scores: Object.fromEntries(events.flatMap((e) => { const h = number(e.outcomeScore?.home), a = number(e.outcomeScore?.away); return h === null || a === null ? [] : [[e.eventNumber, [h, a]]] })) }
}

const NOT_STARTED = new Set(['NotStarted', 'AboutToStart', 'Delayed', 'Undefined'])
/** Past 90 minutes the coupon counts the full-time score, not the running one. */
const AFTER_90 = new Set(['AwaitingExtraTime', 'ExtraTime', 'ExtraTimeHalftime', 'AwaitingPenalties', 'Penalties'])
const CALLED_OFF = new Set(['Postponed', 'Cancelled', 'Abandoned'])
const PAUSE: Record<string, string> = { Halftime: 'HT', Pause: 'Pause', Interrupted: 'Interrupted', Penalties: 'Pens', ExtraTime: 'ET' }

function minute(status: string, since: number, now: number): string | null {
  const base = status === 'FirstHalf' ? 0 : status === 'SecondHalf' ? 45 : -1
  if (base < 0 || !Number.isFinite(since)) return null
  const played = Math.max(1, Math.floor((now - since) / 60_000) + 1)
  return played > 45 ? `${base + 45}+${played - 45}'` : `${base + played}'`
}

/** A match of the feed as the live cell; null before kickoff. */
export function liveOf(m: FeedMatch, now = Date.now()): Live | null {
  const status = m.sportEventStatus ?? 'Undefined'
  if (NOT_STARTED.has(status)) return null
  const ended = status.startsWith('Ended'), of = (t: string) => m.result?.find((r) => r.sportEventResultType === t)
  const score = AFTER_90.has(status) || (ended && status !== 'Ended') ? of('Fulltime') ?? of('Current') : of('Current') ?? of('Fulltime')
  const home = number(score?.home), away = number(score?.away), cell = { description: m.status ?? status, updated_at: new Date(now).toISOString() }
  if (CALLED_OFF.has(status)) return { ...cell, state: 'post', detail: status, home_score: home, away_score: away }
  if (ended) return { ...cell, state: 'post', detail: 'FT', home_score: home, away_score: away }
  const since = Date.parse(m.statusTime ?? (status === 'FirstHalf' ? m.matchStart ?? '' : ''))
  return { ...cell, state: 'in', detail: PAUSE[status] ?? minute(status, since, now) ?? status, home_score: home ?? 0, away_score: away ?? 0 }
}
