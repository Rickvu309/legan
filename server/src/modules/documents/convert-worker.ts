import { parentPort, workerData } from 'node:worker_threads'
import { exportDocx } from './docx.ts'
import { blocksToMarkdown, markdownToBlocks } from './markdown.ts'
import { exportPptx } from './pptx.ts'
import type { ConvertJob, ConvertReply } from './convert.ts'

async function run(job: ConvertJob): Promise<ConvertReply> {
  switch (job.op) {
    case 'readReport': return { op: 'readReport', result: markdownToBlocks(job.text, { previous: job.previous, by: job.by }) }
    case 'writeReport': return { op: 'writeReport', text: blocksToMarkdown(job.body) }
    case 'docx': return { op: 'file', file: await exportDocx({ title: job.title, body: job.body }, { at: new Date(job.at) }) }
    case 'pptx': return { op: 'file', file: await exportPptx({ title: job.title, slides: job.slides }, { at: new Date(job.at) }) }
  }
}

function send(reply: ConvertReply) {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  parentPort?.postMessage(reply)
}

run(workerData as ConvertJob).then(send, (error: unknown) => send({ op: 'failed', reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown' }))
