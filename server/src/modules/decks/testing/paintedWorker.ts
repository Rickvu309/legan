import { hear, send } from '../channel.ts'

const painted = { width: 1, height: 1, slides: [{ id: 's', title: '', notes: '', html: 'x'.repeat(9_000_000), texts: [], charts: [] }] }

hear(message => {
  const { n, job } = message as { n: number; job: { op: string } }
  if (job.op !== 'paint') send({ n, reply: { op: 'painted', painted } })
})
