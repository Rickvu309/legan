import { parentPort } from 'node:worker_threads'
import { decodePlain, finish, type Extracted, type FileKind } from './text.ts'

process.stdout.write = (() => true) as typeof process.stdout.write
process.stderr.write = (() => true) as typeof process.stderr.write

type ExtractInput = { kind: FileKind; bytes: Uint8Array }

let officeMod: typeof import('./office.ts') | undefined
let pdfMod: typeof import('./pdf.ts') | undefined

async function run({ kind, bytes }: ExtractInput): Promise<Extracted> {
  if (kind === 'docx' || kind === 'pptx' || kind === 'xlsx') {
    officeMod ??= await import('./office.ts')
    if (kind === 'docx') return finish(await officeMod.docxLines(bytes))
    if (kind === 'pptx') return finish(await officeMod.pptxLines(bytes))
    return finish(await officeMod.xlsxLines(bytes))
  }
  if (kind === 'pdf') {
    pdfMod ??= await import('./pdf.ts')
    const { lines, truncated } = await pdfMod.pdfLines(bytes)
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

parentPort?.on('message', (input: ExtractInput) => {
  run(input).then(send, (error: unknown) => send({ status: 'failed', lines: [], truncated: false, reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown' }))
})
