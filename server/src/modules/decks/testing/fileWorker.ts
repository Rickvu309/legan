import { answer, hear } from '../channel.ts'
import type { EngineJob } from '../engine.ts'
import { MOST_BYTES } from '../wire.ts'

const BESIDE_MS = 300

hear(message => {
  const { n, job } = message as { n: number; job: EngineJob }
  if (job.op === 'pptx') answer(n, { op: 'file', bytes: new Uint8Array(MOST_BYTES) })
  else setTimeout(() => answer(n, { op: 'file', bytes: new Uint8Array(3) }), BESIDE_MS)
})
