import { join } from 'node:path'
import { confined, createPool, type Ran } from '../../platform/ownProcess/pool.ts'
import { readReply, type ConvertJob, type ConvertReply } from './convertFrame.ts'
import { createTurns, type TurnOptions, type Turns } from './convertTurns.ts'
import { BUSY, FAILED, LOST, OVER_LIMIT, TIMEOUT, type ConvertReason, type ExportedFile } from './files.ts'
import { CONVERT_LIMITS, CONVERT_TURNS } from './limits.ts'
import type { DocumentBody, Result } from './model.ts'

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
export const CONVERTER_ARGS: readonly string[] = confined(join(HERE, 'convert-process.ts'), import.meta.resolve('jszip'), ['--allow-worker'])

const NOTHING = new Uint8Array()
const ran = createPool({ args: CONVERTER_ARGS, home: CONVERTER_HOME, limits: CONVERT_LIMITS, read: readReply })

function reasonOf({ ended, lastMb }: Exclude<Ran<ConvertReply>, { answer: ConvertReply }>): ConvertReason {
  if (ended === 'timeout') return TIMEOUT
  if (ended === 'memory' || ended === 'too_long') return OVER_LIMIT
  return ended === 'exit_SIGABRT' && lastMb > CONVERT_LIMITS.memoryMb / 2 ? OVER_LIMIT : LOST
}

async function convert<O extends ConvertReply['op']>(op: O, job: ConvertJob): Promise<Extract<ConvertReply, { op: O }>> {
  const done = await ran(JSON.stringify(job), NOTHING)
  if (!('answer' in done)) throw new ConvertError(reasonOf(done), done.ended)
  const reply = done.answer
  if (reply.op === 'failed') throw new ConvertError(reply.reason, reply.detail)
  if (reply.op !== op) throw new ConvertError(FAILED, 'unexpected_reply')
  return reply as Extract<ConvertReply, { op: O }>
}

export const inTurn: Turns = createTurns(() => ({ concurrent: CONVERT_LIMITS.concurrent, waiting: CONVERT_TURNS.waiting, waitingEach: CONVERT_TURNS.waitingEach, waitMs: CONVERT_TURNS.waitMs }), why => new ConvertError(BUSY, why))

export const messageDeadline = (): number => performance.now() + CONVERT_TURNS.messageMs

export const readReport = (text: string, previous: DocumentBody, by: string | null, options?: TurnOptions): Promise<Result<DocumentBody>> =>
  inTurn(async () => (await convert('readReport', { op: 'readReport', text, previous, by })).result, options)

export const writeReport = (body: DocumentBody, options?: TurnOptions): Promise<string> =>
  inTurn(async () => (await convert('writeReport', { op: 'writeReport', body })).text, options)

export const exportFile = async (job: FileJob): Promise<ExportedFile> => (await convert('file', job)).file
