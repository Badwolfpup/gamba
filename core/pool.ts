// Jobs dealt over a few workers. The same on the computer (worker_threads) and on the phone (Web Workers).
import type { Answer, Job, Reply } from '../engine/jobs'
import { Refusal } from './types'

type Hand = { post(message: { id: number; job: Job }): void; stop(): void }
type Task = { id: number; job: Job; tag?: string; done(x: unknown): void; fail(e: Error): void }
/** The answer to a job a newer one has replaced. */
export const REPLACED = 'Ersatt av en nyare beräkning.'

export class WorkerPool {
  private queue: Task[] = []
  private hands: { hand: Hand; task: Task | null }[] = []
  private next = 0
  constructor(private size: number, private make: (heard: (r: Reply) => void, broke: (e: Error) => void) => Hand) {}

  run<J extends Job>(job: J, tag?: string): Promise<Answer<J>> {
    if (tag) this.cancel(tag)
    return new Promise<unknown>((done, fail) => { this.queue.push({ id: ++this.next, job, tag, done, fail }); this.deal() }) as Promise<Answer<J>>
  }
  private cancel(tag: string) {
    for (const t of this.queue.filter((x) => x.tag === tag)) t.fail(new Refusal(409, REPLACED))
    this.queue = this.queue.filter((x) => x.tag !== tag)
    for (const h of this.hands.filter((x) => x.task?.tag === tag)) { h.hand.stop(); this.hands.splice(this.hands.indexOf(h), 1); h.task!.fail(new Refusal(409, REPLACED)) }
  }
  private deal() {
    while (this.queue.length) {
      let h = this.hands.find((x) => !x.task)
      if (!h) {
        if (this.hands.length >= this.size) return
        const mine: { hand: Hand; task: Task | null } = { hand: null!, task: null }
        mine.hand = this.make((r) => {
          const t = mine.task
          if (!t || t.id !== r.id) return
          mine.task = null
          if (r.ok) t.done(r.result); else t.fail(r.expected ? new Refusal(400, r.error) : new Error(r.error))
          this.deal()
        }, (e) => {
          const at = this.hands.indexOf(mine)
          if (at >= 0) this.hands.splice(at, 1)
          mine.hand.stop(); mine.task?.fail(e); mine.task = null
          this.deal()
        })
        this.hands.push((h = mine))
      }
      h.task = this.queue.shift()!
      h.hand.post({ id: h.task.id, job: h.task.job })
    }
  }
  stop() { for (const h of this.hands) h.hand.stop(); this.hands = []; this.queue = [] }
}
