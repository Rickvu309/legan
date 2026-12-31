import type { RunSpec } from '../../machines/index.ts'
import { turnsIn } from '../../runs/testing/turns.ts'
import type { Bench } from './bench.ts'

export const isWake = ({ request }: { request: string }): boolean => request.startsWith('subagents:wake:')

export async function family(s: Bench, count: number, more: object = {}) {
  const first = await s.main(more)
  const session = (await s.run(first.id)).sessionId
  const subs = []
  for (let i = 0; i < count; i++) {
    subs.push(await s.started(first.id, { title: `Part ${i + 1}` }))
    s.platform.clock.advance(1)
  }
  const specs: RunSpec[] = []
  for (const sub of subs) specs.push(await s.works(sub.run))
  const main = await s.works(first.id)
  const turns = () => turnsIn(s.platform.db, s.me, session)
  const wakes = async () => (await turns()).filter(isWake)
  let writes = 0
  const write = (message = 'And now?', extra: object = {}) => s.runs.start(s.me, { sessionId: session, requestId: `write-${session}-${++writes}`, message, startedBy: s.me, ...extra })
  return { main, session, subs, specs, turns, wakes, write }
}
