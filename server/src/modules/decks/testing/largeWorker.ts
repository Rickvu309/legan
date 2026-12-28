import { hear, send } from '../channel.ts'
import { MOST_BYTES } from '../wire.ts'

const secret = 'MARKER'.repeat(MOST_BYTES / 6)

hear(message => {
  const { n, job } = message as { n: number; job: { op: string } }
  if (job.op === 'pdf') return
  send({ n, reply: { op: 'file', bytes: new TextEncoder().encode(secret + secret.slice(0, 100)) } })
})
