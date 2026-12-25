import { parentPort, workerData } from 'node:worker_threads'
import { mailFiles, parseEmail } from './email.ts'
import type { Job } from './large.ts'

const job = workerData as Job
const read = job.op === 'mail' ? await parseEmail(job.raw, job.fields) : await mailFiles(job.raw)
// oxlint-disable-next-line unicorn/require-post-message-target-origin
parentPort?.postMessage({ read })
