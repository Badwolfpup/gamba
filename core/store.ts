// The rounds on disk: one JSON file each, read once and kept in memory, written one at a time.
import { FORMAT, isGame, Refusal, type Files, type Game, type Round } from './types'

const FOLDER = 'omgangar'
const pathOf = (game: Game, date: string) => `${FOLDER}/${game}/${date}.json`
export const DATE = /^\d{4}-\d\d-\d\d$/

export class Store {
  private rounds = new Map<string, Round>()
  private ready: Promise<void> | null = null
  private turn: Promise<unknown> = Promise.resolve()
  /** Rounds that could not be read: left alone on disk, and told to the user. */
  readonly broken: string[] = []
  constructor(private files: Files, private changed: () => void) {}

  private load(): Promise<void> {
    return (this.ready ??= (async () => {
      for (const game of ['stryktipset', 'europatipset'] as const) {
        const names = (await this.files.list(`${FOLDER}/${game}`)).filter((n) => DATE.test(n.replace(/\.json$/, '')) && n.endsWith('.json'))
        await Promise.all(names.map(async (n) => {
          try {
            const r = JSON.parse((await this.files.read(`${FOLDER}/${game}/${n}`)) ?? '') as Round
            if (r.format > FORMAT || !Array.isArray(r.matches) || !isGame(r.game)) throw new Error('nyare format')
            this.rounds.set(`${r.game} ${r.date}`, r)
          } catch { this.broken.push(`${game} ${n}`) }
        }))
      }
    })())
  }
  /** Newest first. */
  async list(game?: Game): Promise<Round[]> {
    await this.load()
    return [...this.rounds.values()].filter((r) => !game || r.game === game).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  }
  async find(game: Game, date: string): Promise<Round | null> { await this.load(); return this.rounds.get(`${game} ${date}`) ?? null }
  async get(game: Game, date: string): Promise<Round> {
    const r = await this.find(game, date)
    if (!r) throw new Refusal(404, `Omgången ${date} finns inte.`)
    return r
  }
  /** Changes a round and saves it. `change` works on a copy: when it throws, nothing has happened. */
  update<T>(game: Game, date: string, change: (r: Round) => T): Promise<T> {
    return this.queue(async () => {
      const copy = structuredClone(await this.get(game, date)), out = change(copy)
      await this.save(copy)
      return out
    })
  }
  /** A round from elsewhere, merged with the one here if there is one. */
  merge(r: Round, merge: (a: Round, b: Round) => Round): Promise<void> {
    return this.queue(async () => { const there = this.rounds.get(`${r.game} ${r.date}`); await this.save(there ? merge(there, r) : r) })
  }
  private async save(r: Round): Promise<void> {
    const key = `${r.game} ${r.date}`
    if (this.broken.includes(`${r.game} ${r.date}.json`)) throw new Refusal(409, `Filen för ${r.date} gick inte att läsa och skrivs inte över.`)
    await this.files.write(pathOf(r.game, r.date), JSON.stringify(r))
    this.rounds.set(key, r)
    this.changed()
  }
  private queue<T>(f: () => Promise<T>): Promise<T> {
    const next = this.turn.then(() => this.load()).then(f)
    this.turn = next.catch(() => {})
    return next
  }
  async couponRound(id: string): Promise<Round> {
    await this.load()
    for (const r of this.rounds.values()) if (r.coupons.some((c) => c.id === id)) return r
    throw new Refusal(404, 'Systemet finns inte.')
  }
  async draftRound(id: string): Promise<Round> {
    await this.load()
    for (const r of this.rounds.values()) if (r.drafts.some((d) => d.id === id)) return r
    throw new Refusal(404, 'Utkastet finns inte (omgången kan ha startat).')
  }
}

/** A small settings file of its own. */
export class Setting<T extends object> {
  private value: T | null = null
  constructor(private files: Files, private path: string, private first: T) {}
  async get(): Promise<T> {
    if (!this.value) { try { this.value = { ...this.first, ...(JSON.parse((await this.files.read(this.path)) ?? '{}') as T) } } catch { this.value = this.first } }
    return this.value
  }
  async set(v: T): Promise<void> { this.value = v; await this.files.write(this.path, JSON.stringify(v, null, 1)) }
}
