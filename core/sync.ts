// Two devices with the same rounds. The phone asks, the computer answers: first what each has (a digest per round), then
// the rounds that differ, a few at a time. The computer merges the phone's into its own and gives back the result.
import type { App } from './app'
import { digest, mergeRounds } from './merge'
import { FORMAT, isGame, type Round } from './types'

type Names = Record<string, string>
export type State = { format: number; rounds: Record<string, string>; names: Names }
export type Exchange = { rounds: Round[]; want: string[]; names: Names }
export type Ask = <T>(path: string, body?: unknown) => Promise<T>

const known = new WeakMap<Round, string>()
const digestOf = (r: Round) => { let d = known.get(r); if (!d) known.set(r, (d = digest(r))); return d }
const keyOf = (r: Round) => `${r.game} ${r.date}`
const AT_ONCE = 6

export async function stateOf(app: App): Promise<State> {
  return { format: FORMAT, rounds: Object.fromEntries((await app.store.list()).map((r) => [keyOf(r), digestOf(r)])), names: (await app.names.get()).names }
}
async function takeNames(app: App, theirs: Names) {
  const own = (await app.names.get()).names, all = { ...theirs, ...own }
  if (Object.keys(all).length > Object.keys(own).length) await app.names.set({ names: all })
}
async function take(app: App, r: Round): Promise<void> {
  if (!isGame(r.game) || !Array.isArray(r.matches) || !Array.isArray(r.coupons) || r.format > FORMAT) throw new Error('Omgången gick inte att läsa.')
  await app.store.merge(r, mergeRounds)
}

/** The computer's side of an exchange. */
export async function answerExchange(app: App, x: Exchange): Promise<{ rounds: Round[] }> {
  await takeNames(app, x.names)
  for (const r of x.rounds) await take(app, r)
  const keys = new Set([...x.want, ...x.rounds.map(keyOf)])
  return { rounds: (await app.store.list()).filter((r) => keys.has(keyOf(r))) }
}

/** The phone's side. Answers how many rounds differed. */
export async function syncWith(app: App, ask: Ask): Promise<number> {
  const theirs = await ask<State>('lage'), own = await stateOf(app)
  if (theirs.format !== FORMAT) throw new Error(theirs.format > FORMAT ? 'Uppdatera appen på telefonen först.' : 'Uppdatera programmet på datorn först.')
  await takeNames(app, theirs.names)
  const differ = [...new Set([...Object.keys(own.rounds), ...Object.keys(theirs.rounds)])].filter((k) => own.rounds[k] !== theirs.rounds[k]).sort().reverse()
  const names = (await app.names.get()).names, namesDiffer = Object.keys(names).some((k) => !(k in theirs.names))
  for (let i = 0; i < differ.length || (i === 0 && namesDiffer); i += AT_ONCE) {
    const keys = differ.slice(i, i + AT_ONCE), mine = (await app.store.list()).filter((r) => keys.includes(keyOf(r)))
    for (const r of (await ask<{ rounds: Round[] }>('byt', { rounds: mine, want: keys, names } satisfies Exchange)).rounds) await take(app, r)
  }
  return differ.length
}
