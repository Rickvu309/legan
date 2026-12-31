import assert from 'node:assert/strict'
import { test } from 'node:test'
import { factoryDesk } from './testing/factoryDesk.ts'

type Any = any
const told: string[] = []
const say = (...words: unknown[]) => void told.push(words.join(' '))
const timed = async (name: string, work: () => Promise<Any>) => {
  let last = performance.now()
  let worst = 0
  const tick = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last - 5); last = now }, 5)
  const start = performance.now()
  const made = await work()
  const ms = Math.round(performance.now() - start)
  await new Promise(done => setTimeout(done, 15))
  clearInterval(tick)
  say(`BIG ${name}: ${ms} ms, longest stop of the server ${Math.round(worst)} ms`)
  return made
}

test('B2 5,000 work orders', { timeout: 600_000 }, async t => {
  const s: Any = await factoryDesk(t)
  const { order, requirement, blueprint } = await s.plan('launch')
  const rowOf = async (c: string, id: string) => (await s.records.get(s.place, c, id)).data
  const [o, r, p] = [await rowOf('workOrders', order.id), await rowOf('requirements', requirement.id), await rowOf('blueprints', blueprint.id)]
  const body = Array.from({ length: 20 }, (_, n) => ({ id: `b${n}`, type: 'p', text: 'Words that take some room in a text. '.repeat(5) }))
  const many = async (c: string, make: (n: number) => [string, object], total: number) => {
    for (let at = 0; at < total; at += 100) {
      const done = await s.records.mutate(s.place, 'server:factory', Array.from({ length: 100 }, (_, i) => { const [id, data] = make(at + i); return { mutationId: `factory:big-${c}-${at + i}`, collection: c, id, op: 'put', data } }))
      assert.ok(done.every((one: Any) => one.status === 'applied'), JSON.stringify(done[0]))
    }
  }
  await many('workOrders', n => [`wor_big${n}`, { ...o, id: `wor_big${n}`, key: `WO-${n + 10}`, title: `Order ${n}`, body, stage: 'ready', ready: true }], 5000)
  await many('requirements', n => [`rqm_big${n}`, { ...r, id: `rqm_big${n}`, key: `REQ-${n + 10}`, title: `Asked ${n}`, body }], 2000)
  await many('blueprints', n => [`bpr_big${n}`, { ...p, id: `bpr_big${n}`, key: `BP-${n + 10}`, title: `Drawn ${n}`, body, requirements: [`rqm_big${n}`] }], 2000)
  await s.c.db.query('analyze')
  const count = async (work: () => Promise<Any>) => {
    const { db } = s.c.platform
    const tx = db.tx.bind(db)
    let n = 0
    db.tx = (run: Any, ...rest: Any[]) => tx((inside: Any) => { const q = inside.query.bind(inside); inside.query = (...a: Any[]) => { n++; return q(...a) }; return run(inside) }, ...rest)
    try { await work() } finally { db.tx = tx }
    return n
  }
  for (let at = 0; at < 5000; at += 100) await s.put(s.place, Array.from({ length: 100 }, (_, i) => ['issues', `BIG-${at + i}`, { title: `Issue ${at + i}`, team: null, status: 'todo', project: 'launch', labels: [] }]))
  await s.c.db.query('analyze')
  const slowest = async (work: () => Promise<Any>) => {
    const { db } = s.c.platform
    const tx = db.tx.bind(db)
    const spent: [number, string][] = []
    db.tx = (run: Any, ...rest: Any[]) => tx((inside: Any) => { const q = inside.query.bind(inside); inside.query = async (...a: Any[]) => { const from = performance.now(); try { return await q(...a) } finally { spent.push([Math.round(performance.now() - from), String(a[0]?.text ?? a[0]).replace(/\s+/g, ' ').slice(0, 170)]) } }; return run(inside) }, ...rest)
    try { await work() } finally { db.tx = tx }
    return spent.toSorted((a, b) => b[0] - a[0]).slice(0, 3)
  }
  for (const [name, given] of [['orders', { kind: 'work_order' }], ['issues', { kind: 'issue' }]] as const) {
    await timed(name, () => s.full.use('find', given))
    say(name, JSON.stringify(await slowest(() => s.full.use('find', given))))
  }
  assert.ok(count)
  assert.fail(told.join(' ;; '))
})
