// Exact scoring of a system against a result row (gamba: stryktipset_scorer.py).
export type Hits = { hits_13: number; hits_12: number; hits_11: number; hits_10: number; correct_count: number; winning_rows: number }
export type Dividends = Partial<Record<'13' | '12' | '11' | '10', number | null>>

const result = (rowsWith: number[]): Hits => {
  const at = (k: number) => rowsWith[k] ?? 0
  let best = 0
  rowsWith.forEach((n, k) => { if (n > 0) best = k })
  return { hits_13: at(13), hits_12: at(12), hits_11: at(11), hits_10: at(10), correct_count: best, winning_rows: at(13) + at(12) + at(11) + at(10) }
}
/** Every combination of the signs, by polynomial. */
export function scoreFrame(frame: Record<number, string>, row: string): Hits {
  let poly = [1]
  for (let i = 1; i <= 13; i++) {
    const c = frame[i].includes(row[i - 1]) ? 1 : 0, w = frame[i].length - c, next = new Array<number>(poly.length + 1).fill(0)
    poly.forEach((n, k) => { next[k] += n * w; next[k + 1] += n * c })
    poly = next
  }
  return result(poly)
}
export function scoreRows(rows: string[], row: string): Hits {
  const n = new Array<number>(14).fill(0)
  for (const r of rows) { let c = 0; for (let i = 0; i < 13; i++) if (r[i] === row[i]) c++; n[c]++ }
  return result(n)
}
export const winnings = (h: Hits, d: Dividends) =>
  Math.round(100 * (h.hits_13 * (d['13'] ?? 0) + h.hits_12 * (d['12'] ?? 0) + h.hits_11 * (d['11'] ?? 0) + h.hits_10 * (d['10'] ?? 0))) / 100
