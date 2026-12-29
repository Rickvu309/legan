import { join } from 'node:path'
import { createLog } from '../../platform/index.ts'
import { confined, createPool } from '../../platform/ownProcess/pool.ts'
import { createTurns } from '../../platform/turns/turns.ts'
import { READER_HEAP_MB, isExtracted, type Extracted, type FileKind } from './text.ts'

export const EXTRACT_LIMITS = { ms: 15_000, memoryMb: 1_024, dataMb: 2_370, replyBytes: 24 * 1024 * 1024, concurrent: 2 }

export const NOT_STARTED = 'not_started'

const READABLE = new Set<FileKind>(['txt', 'md', 'csv', 'docx', 'pptx', 'xlsx', 'pdf'])
const UNSUPPORTED = new Set<FileKind>(['doc', 'xls', 'ppt', 'other'])

const HERE = import.meta.dirname
export const READER_HOME: { cwd: string; env: Record<string, string> } = { cwd: HERE, env: {} }
export const READER_ARGS: readonly string[] = confined(join(HERE, process.env['LEGAN_BUILT_READER'] === '1' ? 'extract-process.built.js' : 'extract-process.ts'), import.meta.resolve('unpdf'), READER_HEAP_MB)

export function needsBytes(kind: FileKind): boolean {
  return READABLE.has(kind)
}

function replyIn(body: Buffer): Extracted | null {
  try {
    const reply: unknown = JSON.parse(body.toString('utf8'))
    return isExtracted(reply) ? reply : null
  } catch {
    return null
  }
}

const log = createLog()
const read = createPool({ args: READER_ARGS, home: READER_HOME, limits: EXTRACT_LIMITS, read: replyIn, stays: () => log.warn('files.reader_stays') })

export const inTurn = createTurns(() => ({ atOnce: EXTRACT_LIMITS.concurrent, lines: { files: {}, retries: { othersFirst: 4 } } }))
type KeepPlace = Parameters<Parameters<typeof inTurn>[0]>[0]

export async function extract(kind: FileKind, bytes: Uint8Array, ms: number = EXTRACT_LIMITS.ms, keepPlace: KeepPlace = () => undefined): Promise<Extracted> {
  if (kind === 'img' || kind === 'video') return { status: 'none', lines: [], truncated: false }
  if (UNSUPPORTED.has(kind) || !READABLE.has(kind)) return { status: 'unsupported', lines: [], truncated: false }
  const ran = await read(kind, bytes, ms)
  if (ran.exited) keepPlace(ran.exited)
  return 'answer' in ran ? ran.answer : { status: 'failed', lines: [], truncated: false, reason: ran.ended.slice(0, 200) }
}
