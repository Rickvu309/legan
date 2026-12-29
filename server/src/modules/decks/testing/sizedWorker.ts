import { answer, hear } from '../channel.ts'
import type { EngineJob, EngineReply } from '../engine.ts'

type Size = { mb?: number; laterMb?: number; ms?: number }

const kept: Buffer[] = []
const holdMb = (mb = 0) => {
  const missing = mb - kept.reduce((sum, each) => sum + each.byteLength / 1_048_576, 0)
  if (missing > 0) kept.push(Buffer.alloc(missing * 1_048_576, 1))
}

hear(message => {
  const { n, job } = message as { n: number; job: EngineJob }
  const asked = job.op === 'request' ? JSON.parse(new TextDecoder().decode(job.request.body) || '{}') : job.op === 'check' ? job.deck : {}
  const { mb, laterMb, ms = 0 } = asked as Size
  holdMb(mb)
  const reply: EngineReply = job.op === 'request' ? { op: 'response', status: 200, headers: [], body: new Uint8Array(), changed: null } : { op: 'deck', deck: job.op === 'start' ? { format: 'airdesign-1', fold: null } : null }
  setTimeout(() => answer(n, reply), ms)
  if (laterMb) setTimeout(() => holdMb(laterMb), ms + 800)
})
