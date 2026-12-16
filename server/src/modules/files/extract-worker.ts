import { parentPort, workerData } from 'node:worker_threads'
import { docxLines, pptxLines, xlsxLines } from './office.ts'
import { pdfLines } from './pdf.ts'
import { decodePlain, finish, type Extracted, type FileKind, type TextLine } from './text.ts'

const input = workerData as { kind: FileKind; bytes: Uint8Array }

async function run({ kind, bytes }: typeof input): Promise<Extracted> {
  const office: Partial<Record<FileKind, (bytes: Uint8Array) => Promise<TextLine[]>>> = { docx: docxLines, pptx: pptxLines, xlsx: xlsxLines }
  const read = office[kind]
  if (read) return finish(await read(bytes))
  if (kind === 'pdf') {
    const { lines, truncated } = await pdfLines(bytes)
    const done = finish(lines)
    return { ...done, truncated: done.truncated || (truncated && done.status === 'ok') }
  }
  if (kind === 'txt' || kind === 'md') return finish(decodePlain(bytes).split(/\r\n|\r|\n/).map(text => ({ text })))
  if (kind === 'csv') return finish(decodePlain(bytes).split(/\r\n|\r|\n/).map((text, i) => ({ text, row: i + 1 })))
  throw new Error(`no_reader_for_${kind}`)
}

function send(result: Extracted) {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  parentPort?.postMessage(result)
}

run(input).then(send, (error: unknown) => send({ status: 'failed', lines: [], truncated: false, reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown' }))
