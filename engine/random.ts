// Seeded random numbers, so the same round always gives the same systems on every device (mulberry32).
export type Random = ReturnType<typeof random>
export function random(seed: number) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const below = (n: number) => Math.floor(next() * n)
  return {
    next, below,
    choice: <T>(list: readonly T[]): T => list[below(list.length)],
    two: <T>(list: readonly T[]): [T, T] => { const i = below(list.length), j = below(list.length - 1); return [list[i], list[j >= i ? j + 1 : j]] },
  }
}
