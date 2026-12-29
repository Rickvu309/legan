import { createWriteStream, type WriteStream } from 'node:fs'
import type { EngineReply } from './engine.ts'
import { CHANNEL_FD, createReader, framed, MOST_PAINTED, MOST_TEXT, overLimit, sizesOf } from './wire.ts'

const listeners: ((message: unknown) => void)[] = []
let output: WriteStream | null = null

function write(frame: Buffer): boolean {
  output ??= createWriteStream('', { fd: CHANNEL_FD })
  return output.write(frame)
}

export const send = (message: unknown): boolean => write(framed(message))

export function answer(n: number, reply: EngineReply): void {
  const frame = framed({ n, reply })
  const over = overLimit(sizesOf(frame), reply.op === 'painted' ? MOST_PAINTED : MOST_TEXT)
  if (over) send({ n, reply: { op: 'failed', reason: over } })
  else write(frame)
}

export function hear(heard: (message: unknown) => void): void {
  if (listeners.push(heard) > 1) return
  process.stdin.on('data', createReader(message => {
    for (const each of listeners) each(message)
  }, () => process.exit(1)).take)
  process.stdin.on('close', () => process.exit(0))
}
