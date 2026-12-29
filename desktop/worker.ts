import { parentPort } from 'node:worker_threads'
import { answer, type Job } from '../engine/jobs'
parentPort!.on('message', ({ id, job }: { id: number; job: Job }) => parentPort!.postMessage(answer(id, job)))
