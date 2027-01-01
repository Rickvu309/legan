import { createWriteStream, fstatSync } from 'node:fs'
import { hear, send } from '../channel.ts'
import { CHANNEL_FD, framed, HEAD_BYTES, MOST_PAINTED, MOST_TEXT } from '../wire.ts'

const HOUR_MS = 3_600_000
const WORDY = 5_000_000
const [how = '', given = ''] = process.argv.slice(2)
const output = createWriteStream('', { fd: CHANNEL_FD })

const isOpen = (fd: number): boolean => {
  try {
    return fstatSync(fd).isSocket()
  } catch {
    return false
  }
}

const WAYS: Record<string, () => unknown> = {
  write: () => output.write(Buffer.from(given, 'hex')),
  close: () => output.end(Buffer.from(given, 'hex')),
  flood: () => output.write(Buffer.concat(Array.from({ length: 50_000 }, () => framed({ painter: 1, ask: 'end' })))),
  'wordy process': () => { for (let i = 0; i < 40; i++) send({ n: 1, reply: { op: 'unopened', more: 'x'.repeat(WORDY) } }) },
  'wordy painter': () => {
    const frame = framed({ more: 'x'.repeat(WORDY) })
    frame.writeUInt8(0, HEAD_BYTES - 1)
    for (let i = 0; i < 40; i++) output.write(frame)
  },
  bytes: () => send(new Uint8Array(Number(given))),
  text: () => send('x'.repeat(Number(given))),
  deaf: () => send({ painter: 1, ask: 'end' }),
  echo: () => hear(message => send(message)),
  many: () => { for (let n = 0; n < 600; n++) send({ n, text: 'x'.repeat(30_000) }) },
  largest: () => { for (let n = 0; n < 3; n++) send('x'.repeat(MOST_TEXT - 2)) },
  painted: () => { for (const length of [30, MOST_PAINTED - 2, 40, MOST_PAINTED - 2, 50]) send('x'.repeat(length)) },
  tired: () => {
    for (let i = 0; i < 4; i++) send('x'.repeat(WORDY))
    for (let i = 0; i < 5_000; i++) send({ painter: 1, ask: 'end' })
  },
  tell: () => send({ send: typeof process.send, channel: typeof process.channel, connected: typeof process.connected, sockets: Array.from({ length: 64 }, (_, fd) => fd).filter(isOpen) }),
}
WAYS[how]?.()
setInterval(() => {}, HOUR_MS)
