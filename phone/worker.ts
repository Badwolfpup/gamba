import { answer, type Job } from '../engine/jobs'
self.onmessage = (e: MessageEvent<{ id: number; job: Job }>) => self.postMessage(answer(e.data.id, e.data.job))
