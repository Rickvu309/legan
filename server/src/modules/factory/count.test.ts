import { appendFileSync } from 'node:fs'
import { test } from 'node:test'
import { setupPresses } from './testing/presses.ts'

test('count of the page', async () => {
  const s = await setupPresses()
  const [a, b, c, d, e] = [await s.add(), await s.add(), await s.add(), await s.add([s.id]), await s.add()]
  const out: string[] = []
  const ways: Record<string, () => Promise<unknown>> = {
    start: () => s.post(`/factory/work-orders/${a}/attempts`, { pick: s.pick }),
    building: () => s.post(`/factory/work-orders/${a}/attempts`, { pick: s.pick }),
    many: () => s.pressAll([b, c, d]),
    leave: () => s.post(`/factory/work-orders/${d}/leave-line`),
    cancel: () => s.post(`/factory/work-orders/${b}/cancel`),
    links: () => s.post(`/factory/work-orders/${e}/links`, { blockedBy: [a] }),
    all: () => s.post('/factory/projects/portal/stop-all'),
    none: () => s.post('/factory/holds/hold/go-on'),
  }
  for (const [name, way] of Object.entries(ways)) {
    let answer: unknown
    const n = await s.countQueries(async () => { answer = await way() })
    out.push(`@@ ${name} ${n} ${(answer as { status: number }).status}`)
  }
  appendFileSync(`${process.env['REMOTE_OUT']}/counts.txt`, `${out.join('\n')}\n`)
})
