import { isPastMemory, type ConvertJob, type ConvertReply } from './convertFrame.ts'
import { CannotMake, FAILED, LOST, OVER_LIMIT } from './files.ts'

async function made(job: ConvertJob): Promise<ConvertReply> {
  switch (job.op) {
    case 'readReport':
      return { op: 'readReport', result: (await import('./markdown.ts')).markdownToBlocks(job.text, { previous: job.previous, ...(job.by !== null && { by: job.by }) }) }
    case 'writeReports': {
      const { blocksToMarkdown } = await import('./markdown.ts')
      return { op: 'writeReports', texts: job.bodies.map(body => blocksToMarkdown(body)) }
    }
    case 'docx':
      return { op: 'file', file: await (await import('./docx.ts')).exportDocx({ title: job.title, project: job.project ?? null, body: job.body, template: job.template, language: job.language }, { at: new Date(job.at) }) }
    case 'pdf':
      return { op: 'file', file: await (await import('./pdf.ts')).exportPdf({ title: job.title, project: job.project ?? null, body: job.body, template: job.template, language: job.language }, { at: new Date(job.at) }) }
    case 'pages':
      return { op: 'pages', pages: await (await import('./pdf.ts')).pagesOf({ title: job.title, project: job.project ?? null, body: job.body, template: job.template, language: job.language }, { at: new Date(job.at) }) }
    case 'pptx':
      return { op: 'file', file: await (await import('./pptx.ts')).exportPptx({ title: job.title, slides: job.slides }, { at: new Date(job.at) }) }
  }
}

function failed(error: unknown): ConvertReply {
  const detail = error instanceof Error ? error.message.slice(0, 200) : 'unknown'
  const code = error instanceof Error && 'code' in error ? error.code : null
  if (error instanceof CannotMake) return { op: 'failed', reason: error.reason, detail }
  if (isPastMemory(detail, code)) return { op: 'failed', reason: OVER_LIMIT, detail }
  return code === 'ERR_ACCESS_DENIED' ? { op: 'failed', reason: LOST, detail: 'not_started' } : { op: 'failed', reason: FAILED, detail }
}

export const convertJob = async (text: string): Promise<ConvertReply> => {
  try {
    return await made(JSON.parse(text) as ConvertJob)
  } catch (error) {
    return failed(error)
  }
}
