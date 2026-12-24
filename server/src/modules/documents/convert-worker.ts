import { parentPort } from 'node:worker_threads'
import type { ConvertJob, ConvertReply } from './convert.ts'

process.stdout.write = (() => true) as typeof process.stdout.write
process.stderr.write = (() => true) as typeof process.stderr.write

let markdownMod: typeof import('./markdown.ts') | undefined
let docxMod: typeof import('./docx.ts') | undefined
let pdfMod: typeof import('./pdf.ts') | undefined
let pptxMod: typeof import('./pptx.ts') | undefined

async function run(job: ConvertJob): Promise<ConvertReply> {
  switch (job.op) {
    case 'readReport': {
      markdownMod ??= await import('./markdown.ts')
      return { op: 'readReport', result: markdownMod.markdownToBlocks(job.text, { previous: job.previous, ...(job.by !== null && { by: job.by }) }) }
    }
    case 'writeReport': {
      markdownMod ??= await import('./markdown.ts')
      return { op: 'writeReport', text: markdownMod.blocksToMarkdown(job.body) }
    }
    case 'docx': {
      docxMod ??= await import('./docx.ts')
      return { op: 'file', file: await docxMod.exportDocx({ title: job.title, project: job.project ?? null, body: job.body, template: job.template }, { at: new Date(job.at) }) }
    }
    case 'pdf': {
      pdfMod ??= await import('./pdf.ts')
      return { op: 'file', file: await pdfMod.exportPdf({ title: job.title, project: job.project ?? null, body: job.body, template: job.template }, { at: new Date(job.at) }) }
    }
    case 'pptx': {
      pptxMod ??= await import('./pptx.ts')
      return { op: 'file', file: await pptxMod.exportPptx({ title: job.title, slides: job.slides }, { at: new Date(job.at) }) }
    }
  }
}

function send(reply: ConvertReply) {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  parentPort?.postMessage(reply)
}

parentPort?.on('message', (job: ConvertJob) => {
  run(job).then(send, (error: unknown) => send({ op: 'failed', reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown' }))
})
