// Dixon-Coles in TypeScript: the same likelihood as dixon_coles.py (time decay 0.002/day, xG blend 0.5
// where a match has xG, shrink 1, one home advantage per league), fitted with plain L-BFGS.
export type Matches = {
  teams: string[]; leagues: string[]
  d: number[]; h: number[]; a: number[]; l: number[]; hg: number[]; ag: number[]
  hx: (number | null)[]; ax: (number | null)[]
}
export type Model = { p: Float64Array; teams: Map<string, number>; leagues: Map<string, number>; nTeams: number; iterations: number; seen: Set<number> }
type Vec = Float64Array<ArrayBufferLike>

const XI = 0.002, SHRINK = 1, MAX_GOALS = 10

export function fit(m: Matches): Model {
  const n = m.d.length, nT = m.teams.length, nL = m.leagues.length, A = 2 + nL, B = A + nT, N = B + nT
  const last = m.d.reduce((x, y) => Math.max(x, y), 0)
  const w = new Float64Array(n), HG = new Float64Array(n), AG = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    w[i] = Math.exp(-XI * (last - m.d[i]))
    const hx = m.hx[i], ax = m.ax[i], xg = hx != null && ax != null
    HG[i] = xg ? (m.hg[i] + hx) / 2 : m.hg[i]
    AG[i] = xg ? (m.ag[i] + ax) / 2 : m.ag[i]
  }
  const f = (p: Vec, g: Vec): number => {
    g.fill(0)
    const rho = p[0], mu = p[1]
    let nll = 0
    for (let i = 0; i < n; i++) {
      const h = m.h[i], a = m.a[i], l = 2 + m.l[i], x = m.hg[i], y = m.ag[i]
      const lh = mu + p[A + h] + p[B + a] + p[l], la = mu + p[A + a] + p[B + h], eh = Math.exp(lh), ea = Math.exp(la)
      let t = 1, dr = 0, dh = 0, da = 0
      if (x === 0 && y === 0) { t = 1 - eh * ea * rho; dr = -eh * ea; dh = da = -eh * ea * rho }
      else if (x === 0 && y === 1) { t = 1 + eh * rho; dr = eh; dh = eh * rho }
      else if (x === 1 && y === 0) { t = 1 + ea * rho; dr = ea; da = ea * rho }
      else if (x === 1 && y === 1) { t = 1 - rho; dr = -1 }
      // outside the formula's range (a correction factor of 0 or less): the line search takes a shorter step
      if (!(t > 0)) return Infinity
      nll -= w[i] * (HG[i] * lh - eh + AG[i] * la - ea + Math.log(t))
      const gh = -w[i] * (HG[i] - eh + dh / t), ga = -w[i] * (AG[i] - ea + da / t)
      g[0] -= (w[i] * dr) / t; g[1] += gh + ga; g[l] += gh
      g[A + h] += gh; g[B + a] += gh; g[A + a] += ga; g[B + h] += ga
    }
    for (let j = A; j < N; j++) { nll += SHRINK * p[j] * p[j]; g[j] += 2 * SHRINK * p[j] }
    return nll
  }
  const dot = (a: Vec, b: Vec) => { let s = 0; for (let j = 0; j < N; j++) s += a[j] * b[j]; return s }
  let x: Vec = new Float64Array(N)
  x[0] = -0.13; x[1] = 0.1; x.fill(0.25, 2, A)
  let g: Vec = new Float64Array(N), fx = f(x, g), it = 0, done = false
  const S: Vec[] = [], Y: Vec[] = [], R: number[] = []
  while (!done) {
    if (++it > 1000) throw new Error('Träningen blev inte klar')
    const q: Vec = Float64Array.from(g), al: number[] = []
    for (let i = S.length - 1; i >= 0; i--) { al[i] = dot(S[i], q) * R[i]; for (let j = 0; j < N; j++) q[j] -= al[i] * Y[i][j] }
    const k = S.length - 1, scale = k < 0 ? 1 / Math.max(1, Math.sqrt(dot(g, g))) : 1 / (R[k] * dot(Y[k], Y[k]))
    for (let j = 0; j < N; j++) q[j] *= scale
    for (let i = 0; i <= k; i++) { const b = dot(Y[i], q) * R[i]; for (let j = 0; j < N; j++) q[j] += S[i][j] * (al[i] - b) }
    const slope = -dot(g, q)
    let step = 1, x2: Vec = x, f2 = Infinity
    const g2: Vec = new Float64Array(N)
    for (let t = 0; ; t++) {
      if (t === 40) throw new Error('Träningen fastnade')
      x2 = x.map((v, j) => v - step * q[j])
      f2 = f(x2, g2)
      if (f2 <= fx + 1e-4 * step * slope) break
      step /= 2
    }
    const s = x2.map((v, j) => v - x[j]), y = g2.map((v, j) => v - g[j]), sy = dot(s, y)
    if (sy > 1e-12) { S.push(s); Y.push(y); R.push(1 / sy); if (S.length > 10) { S.shift(); Y.shift(); R.shift() } }
    done = (fx - f2) / Math.max(Math.abs(fx), 1) < 1e-9
    x = x2; g = g2; fx = f2
  }
  return { p: x, nTeams: nT, iterations: it, seen: new Set([...m.h, ...m.a]),
    teams: new Map(m.teams.map((t, i) => [t, i])), leagues: new Map(m.leagues.map((t, i) => [t, i])) }
}

/** 1 / X / 2, or null for a team the model has not seen. */
export function predict(m: Model, home: string, away: string, league: string): [number, number, number] | null {
  const h = m.teams.get(home), a = m.teams.get(away), l = m.leagues.get(league), { p } = m
  if (h === undefined || a === undefined || l === undefined || !m.seen.has(h) || !m.seen.has(a)) return null
  const A = 2 + m.leagues.size, B = A + m.nTeams, rho = p[0]
  const eh = Math.exp(p[1] + p[A + h] + p[B + a] + p[2 + l]), ea = Math.exp(p[1] + p[A + a] + p[B + h])
  const out: [number, number, number] = [0, 0, 0]
  let ph = Math.exp(-eh)
  for (let i = 0; i <= MAX_GOALS; i++) {
    let pa = Math.exp(-ea)
    for (let j = 0; j <= MAX_GOALS; j++) {
      const tau = i > 1 || j > 1 ? 1 : i ? (j ? 1 - rho : 1 + ea * rho) : j ? 1 + eh * rho : 1 - eh * ea * rho
      out[i > j ? 0 : i === j ? 1 : 2] += Math.max(ph * pa * tau, 0)
      pa *= ea / (j + 1)
    }
    ph *= eh / (i + 1)
  }
  const sum = out[0] + out[1] + out[2]
  return [out[0] / sum, out[1] / sum, out[2] / sum]
}
