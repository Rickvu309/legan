import { fstatSync } from 'node:fs'
import { hear, send } from '../channel.ts'
import { MOST_PAINTED, MOST_TEXT } from '../wire.ts'

const HOUR_MS = 3_600_000
const [how = ''] = process.argv.slice(2)

const isOpen = (fd: number): boolean => {
  try {
    return fstatSync(fd).isSocket()
  } catch {
    return false
  }
}

const WAYS: Record<string, () => unknown> = {
  echo: () => hear(message => send(message)),
  many: () => { for (let n = 0; n < 600; n++) send({ n, text: 'x'.repeat(30_000) }) },
  largest: () => { for (let n = 0; n < 3; n++) send('x'.repeat(MOST_TEXT - 2)) },
  painted: () => { for (const length of [30, MOST_PAINTED - 2, 40, MOST_PAINTED - 2, 50]) send('x'.repeat(length)) },
  tell: () => send({ send: typeof process.send, channel: typeof process.channel, connected: typeof process.connected, sockets: Array.from({ length: 64 }, (_, fd) => fd).filter(isOpen) }),
}
WAYS[how]?.()
setInterval(() => {}, HOUR_MS)
