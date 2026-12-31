import { join } from 'node:path'
import { createLog } from '../../platform/index.ts'
import { confined, createPool, type Ran } from '../../platform/ownProcess/pool.ts'
import { createTurns, type TurnOptions } from '../../platform/turns/turns.ts'
import { readReply, writeJob, type ConvertJob, type ConvertReply } from './convertFrame.ts'
import { BUSY, FAILED, LOST, OVER_LIMIT, TIMEOUT, type ConvertReason, type ExportedFile } from './files.ts'
import { CONVERT_HEAP_MB, CONVERT_LIMITS, CONVERT_TURNS, COUNT_MS, tooManyPdfCells } from './limits.ts'
import type { ReadBody } from './markdown.ts'
import type { DocumentBody } from './model.ts'

type PagesJob = Extract<ConvertJob, { op: 'pages' }>
type FileJob = Extract<ConvertJob, { op: 'docx' | 'pdf' | 'pptx' }>

export class ConvertError extends Error {
  readonly reason: ConvertReason
  readonly detail: string
  constructor(reason: ConvertReason, detail: string = reason) {
    super(`Conversion failed: ${reason}`)
    this.name = 'ConvertError'
    this.reason = reason
    this.detail = detail
  }
}

const HERE = import.meta.dirname
export const CONVERTER_HOME: { cwd: string; env: Record<string, string> } = { cwd: HERE, env: {} }
export const CONVERTER_ARGS: readonly string[] = confined(join(HERE, process.env['LEGAN_BUILT_CONVERTER'] === '1' ? 'convert-process.built.js' : 'convert-process.ts'), import.meta.resolve('jszip'), CONVERT_HEAP_MB)

const log = createLog()
const ran = createPool({ args: CONVERTER_ARGS, home: CONVERTER_HOME, limits: CONVERT_LIMITS, read: readReply, stays: () => log.warn('documents.converter_stays') })

function reasonOf({ ended, lastMb }: Exclude<Ran<ConvertReply>, { answer: ConvertReply }>): ConvertReason {
  if (ended === 'timeout') return TIMEOUT
  if (ended === 'memory' || ended === 'too_long') return OVER_LIMIT
  return ended === 'exit_SIGABRT' && lastMb > CONVERT_HEAP_MB / 2 ? OVER_LIMIT : LOST
}

const { waiting, waitingEach, waitMs } = CONVERT_TURNS
const LINES = {
  results: { waiting, waitMs },
  starts: { waiting, waitingEach, waitMs, othersFirst: 2 },
  downloads: { waiting, waitingEach, waitMs, othersFirst: 2, whenWaiting: { line: 'results' as const, othersFirst: 4 } },
  background: { atOnce: 1 },
}
export type ConvertTurn = TurnOptions<keyof typeof LINES>
export const inTurn = createTurns(() => ({ atOnce: CONVERT_LIMITS.concurrent, lines: LINES }), why => new ConvertError(BUSY, why))
type KeepPlace = Parameters<Parameters<typeof inTurn>[0]>[0]

async function convert<O extends ConvertReply['op']>(op: O, job: ConvertJob, keepPlace: KeepPlace, ms?: number): Promise<Extract<ConvertReply, { op: O }>> {
  if ((job.op === 'pdf' || job.op === 'pages') && tooManyPdfCells(job.body)) throw new ConvertError(OVER_LIMIT, 'too_large')
  const { text, bytes } = writeJob(job)
  const done = await ran(text, bytes, ms)
  if (done.exited) keepPlace(done.exited)
  if (!('answer' in done)) throw new ConvertError(reasonOf(done), done.ended)
  const reply = done.answer
  if (reply.op === 'failed') throw new ConvertError(reply.reason, reply.detail)
  if (reply.op !== op) throw new ConvertError(FAILED, 'unexpected_reply')
  return reply as Extract<ConvertReply, { op: O }>
}

export const messageDeadline = (): number => performance.now() + CONVERT_TURNS.messageMs

export const readReport = (text: string, previous: DocumentBody, by: string | null, turn: ConvertTurn, charts = by !== null): Promise<ReadBody> =>
  inTurn(async keepPlace => (await convert('readReport', { op: 'readReport', text, previous, by, charts }, keepPlace)).result, turn)

export const writeReports = (bodies: readonly DocumentBody[], turn: ConvertTurn): Promise<string[]> =>
  inTurn(async keepPlace => (await convert('writeReports', { op: 'writeReports', bodies }, keepPlace)).texts, turn)

export const writeReport = async (body: DocumentBody, turn: ConvertTurn): Promise<string> => (await writeReports([body], turn)).join('')

export const exportFile = async (job: FileJob, keepPlace: KeepPlace = () => undefined): Promise<ExportedFile> => (await convert('file', job, keepPlace)).file

export const countPages = async (job: Omit<PagesJob, 'op'>, keepPlace: KeepPlace): Promise<number> => (await convert('pages', { op: 'pages', ...job }, keepPlace, COUNT_MS)).pages
