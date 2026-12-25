import { parentPort, workerData } from 'node:worker_threads'
import { stripQuoted } from '../text.ts'
import { mailFiles, parseEmail } from './email.ts'
import type { Job } from './large.ts'

const job = workerData as Job
const read = job.op === 'mail' ? await parseEmail(job.raw, job.fields) : job.op === 'files' ? await mailFiles(job.raw) : stripQuoted(job.text)
// oxlint-disable-next-line unicorn/require-post-message-target-origin
parentPort?.postMessage({ read })
