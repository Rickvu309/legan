import '../../platform/ownProcess/offline.ts'
import { parentPort } from 'node:worker_threads'
import { isPastMemory, type ConvertJob, type ConvertReply } from './convertFrame.ts'
import { CannotMake, FAILED, LOST } from './files.ts'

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
    case 'writeReports': {
      markdownMod ??= await import('./markdown.ts')
      const { blocksToMarkdown } = markdownMod
      return { op: 'writeReports', texts: job.bodies.map(body => blocksToMarkdown(body)) }
    }
    case 'docx': {
      docxMod ??= await import('./docx.ts')
      return { op: 'file', file: await docxMod.exportDocx({ title: job.title, project: job.project ?? null, body: job.body, template: job.template, language: job.language }, { at: new Date(job.at) }) }
    }
    case 'pdf': {
      pdfMod ??= await import('./pdf.ts')
      return { op: 'file', file: await pdfMod.exportPdf({ title: job.title, project: job.project ?? null, body: job.body, template: job.template, language: job.language }, { at: new Date(job.at) }) }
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

function fail(error: unknown) {
  const detail = error instanceof Error ? error.message.slice(0, 200) : 'unknown'
  const code = error instanceof Error && 'code' in error ? error.code : null
  if (error instanceof CannotMake) send({ op: 'failed', reason: error.reason, detail })
  else if (isPastMemory(detail, code)) setImmediate(() => { throw error })
  else if (code === 'ERR_ACCESS_DENIED') send({ op: 'failed', reason: LOST, detail: 'not_started' })
  else send({ op: 'failed', reason: FAILED, detail })
}

parentPort?.on('message', ({ kind }: { kind: string }) => {
  Promise.resolve().then(() => run(JSON.parse(kind) as ConvertJob)).then(send, fail)
})
