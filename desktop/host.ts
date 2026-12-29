// What the core needs of a computer: files, the network, and workers for the heavy jobs.
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { dirname, join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { Refusal, type Files, type Host } from '../core/types'
import { WorkerPool } from '../core/pool'

export function filesIn(root: string): Files {
  const missing = <T>(e: NodeJS.ErrnoException, instead: T): T => { if (e.code === 'ENOENT') return instead; throw e }
  let n = 0
  return {
    read: (p) => readFile(join(root, p), 'utf8').catch((e) => missing(e, null)),
    list: (p) => readdir(join(root, p)).catch((e) => missing(e, [])),
    remove: (p) => rm(join(root, p), { force: true }),
    async write(p, text) {
      const to = join(root, p), half = `${to}.${process.pid}-${++n}.tmp`
      await mkdir(dirname(to), { recursive: true })
      await writeFile(half, text)
      // a virus scanner or a sync program may hold the old file for a moment
      for (let k = 0; ; k++) try { await rename(half, to); return } catch (e) { if (k === 9) { await rm(half, { force: true }); throw e } await new Promise((r) => setTimeout(r, 40 * (k + 1))) }
    },
  }
}

export async function get(url: string): Promise<string> {
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(30_000) }).catch(() => { throw new Refusal(503, `Ingen kontakt med ${new URL(url).hostname}.`) })
  if (!r.ok) throw new Refusal(502, `${new URL(url).hostname} svarade ${r.status}.`)
  return r.text()
}

export function desktopHost(root: string, workerFile: string, changed?: () => void): Host & { stop(): void } {
  const pool = new WorkerPool(Math.max(1, Math.min(6, availableParallelism() - 2)), (heard, broke) => {
    const w = new Worker(workerFile)
    w.on('message', heard); w.on('error', broke)
    return { post: (m) => w.postMessage(m), stop: () => void w.terminate() }
  })
  return { files: filesIn(root), get, run: (job, tag) => pool.run(job, tag), changed, stop: () => pool.stop() }
}
