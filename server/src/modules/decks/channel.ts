import { createWriteStream, type WriteStream } from 'node:fs'
import type { EngineReply } from './engine.ts'
import { canBeRead, CHANNEL_FD, createReader, framed } from './wire.ts'

const listeners: ((message: unknown) => void)[] = []
let output: WriteStream | null = null

function write(frame: Buffer): boolean {
  output ??= createWriteStream('', { fd: CHANNEL_FD })
  return output.write(frame)
}

export const send = (message: unknown): boolean => write(framed(message))

export function answer(n: number, reply: EngineReply): void {
  const frame = framed({ n, reply })
  if (canBeRead(frame)) write(frame)
  else send({ n, reply: { op: 'failed', reason: 'too_large' } })
}

export function hear(heard: (message: unknown) => void): void {
  if (listeners.push(heard) > 1) return
  process.stdin.on('data', createReader(message => {
    for (const each of listeners) each(message)
  }, () => process.exit(1)))
  process.stdin.on('close', () => process.exit(0))
}
