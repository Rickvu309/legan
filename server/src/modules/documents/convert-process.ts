import { Worker } from 'node:worker_threads'
import { serve } from '../../platform/ownProcess/serve.ts'
import { isPastMemory, isReply, writeReply, type ConvertReply } from './convertFrame.ts'
import { LOST, OVER_LIMIT } from './files.ts'
import { CONVERT_HEAP_MB } from './limits.ts'

let worker: Worker | null = null
let waiting: ((reply: ConvertReply) => void) | null = null

function settle(reply: ConvertReply) {
  waiting?.(reply)
  waiting = null
}

function started(): Worker {
  if (worker) return worker
  const made = new Worker(new URL('./convert-worker.ts', import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: CONVERT_HEAP_MB } })
  const end = (reason: string, code: string | null = null) => {
    if (worker !== made) return
    worker = null
    const detail = reason.slice(0, 200)
    settle({ op: 'failed', reason: isPastMemory(detail, code) ? OVER_LIMIT : LOST, detail })
  }
  made.on('message', (message: unknown) => {
    if (isReply(message)) settle(message)
  })
  made.on('error', error => end(error.message, 'code' in error && typeof error.code === 'string' ? error.code : null))
  made.on('exit', code => end(`exit_${code}`))
  worker = made
  return made
}

serve<ConvertReply>({
  answer: kind => new Promise(done => {
    waiting = done
    // oxlint-disable-next-line unicorn/require-post-message-target-origin
    started().postMessage({ kind })
  }),
  write: writeReply,
})
