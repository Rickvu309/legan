import { Worker } from 'node:worker_threads'
import { HttpError } from '../../../platform/index.ts'
import { stripQuoted } from '../text.ts'
import { mailFiles, parseEmail, type HeaderField, type MailFiles, type ParsedEmail } from './email.ts'

export const LARGE_MAIL = { bytes: 1024 * 1024, concurrent: 2, waitMs: 30_000, filesWaitMs: 10_000, ms: 45_000, heapMb: 256, replyChars: 4_000, replyWaitMs: 3_000, replyMs: 3_000 }

export type Job = { op: 'mail'; raw: Uint8Array; fields: readonly HeaderField[] } | { op: 'files'; raw: Uint8Array } | { op: 'reply'; text: string }

const waiting: (() => void)[] = []
let reading = 0

async function turn(op: Job['op']): Promise<void> {
  if (reading < LARGE_MAIL.concurrent) {
    reading++
    return
  }
  await new Promise<void>((resolve, reject) => {
    const start = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      waiting.splice(waiting.indexOf(start), 1)
      reject(new HttpError(503, 'busy', 'Legan is reading other large mails. Try again later.'))
    }, { mail: LARGE_MAIL.waitMs, files: LARGE_MAIL.filesWaitMs, reply: LARGE_MAIL.replyWaitMs }[op])
    if (op !== 'mail') waiting.unshift(start)
    else waiting.push(start)
  })
}

function release(): void {
  const next = waiting.shift()
  if (next) next()
  else reading--
}

const isAnswer = (message: unknown): message is { read: unknown } => typeof message === 'object' && message !== null && 'read' in message

async function inThread(job: Job): Promise<unknown> {
  await turn(job.op)
  let thread: Worker | undefined
  let timer: NodeJS.Timeout | undefined
  try {
    const started = (thread = new Worker(new URL('./thread.ts', import.meta.url), { workerData: job, resourceLimits: { maxOldGenerationSizeMb: LARGE_MAIL.heapMb } }))
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('The mail took too long to read.')), job.op === 'reply' ? LARGE_MAIL.replyMs : LARGE_MAIL.ms)
      started.on('message', message => {
        if (isAnswer(message)) resolve(message.read)
      })
      started.on('error', reject)
      started.on('exit', code => reject(new Error(`The mail was not read: exit ${code}.`)))
    })
  } finally {
    clearTimeout(timer)
    await thread?.terminate()
    release()
  }
}

export const readMail = async (raw: Uint8Array, fields: readonly HeaderField[]): Promise<ParsedEmail> =>
  raw.byteLength > LARGE_MAIL.bytes ? ((await inThread({ op: 'mail', raw, fields })) as ParsedEmail) : parseEmail(raw, fields)

export const readFiles = async (raw: Uint8Array): Promise<MailFiles> =>
  raw.byteLength > LARGE_MAIL.bytes ? ((await inThread({ op: 'files', raw })) as MailFiles) : mailFiles(raw)

export async function withoutQuote(text: string, notSplit: (error: unknown) => void): Promise<string> {
  if (text.length <= LARGE_MAIL.replyChars) return stripQuoted(text)
  try {
    return (await inThread({ op: 'reply', text })) as string
  } catch (error) {
    notSplit(error)
    return text.trim()
  }
}
