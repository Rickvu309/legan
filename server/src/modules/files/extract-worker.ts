import '../../platform/ownProcess/offline.ts'
import { parentPort } from 'node:worker_threads'
import { decodePlain, finish, linesOf, type Extracted, type FileKind, type TextLine } from './text.ts'

process.stdout.write = (() => true) as typeof process.stdout.write
process.stderr.write = (() => true) as typeof process.stderr.write

type ExtractInput = { kind: FileKind; bytes: Uint8Array }

let officeMod: typeof import('./office.ts') | undefined
let pdfMod: typeof import('./pdf.ts') | undefined

function* plainLines(bytes: Uint8Array, numbered: boolean): Generator<TextLine> {
  let row = 0
  for (const text of linesOf(decodePlain(bytes))) {
    row++
    if (text) yield numbered ? { text, row } : { text }
  }
}

async function run({ kind, bytes }: ExtractInput): Promise<Extracted> {
  if (kind === 'docx' || kind === 'pptx' || kind === 'xlsx') {
    officeMod ??= await import('./office.ts')
    if (kind === 'docx') return finish(officeMod.docxLines(bytes))
    if (kind === 'pptx') return finish(officeMod.pptxLines(bytes))
    return finish(officeMod.xlsxLines(bytes))
  }
  if (kind === 'pdf') {
    pdfMod ??= await import('./pdf.ts')
    return finish(pdfMod.pdfLines(bytes))
  }
  if (kind === 'txt' || kind === 'md') return finish([plainLines(bytes, false)])
  if (kind === 'csv') return finish([plainLines(bytes, true)])
  throw new Error(`no_reader_for_${kind}`)
}

function send(result: Extracted) {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  parentPort?.postMessage(result)
}

parentPort?.on('message', (input: ExtractInput) => {
  run(input).then(send, (error: unknown) => send({ status: 'failed', lines: [], truncated: false, reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown' }))
})
