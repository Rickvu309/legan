import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evidence, factoryDesk } from './testing/factoryDesk.ts'
import { factOf } from './testing/office.ts'

type Any = any
const say = (...words: unknown[]) => void process.stdout.write(`${words.join(' ')}\n`)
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

test('B1 patches of 5 MB', { timeout: 600_000 }, async t => {
  const s: Any = await factoryDesk(t)
  const { order } = await s.plan('launch')
  const attempt = await s.build('launch', order)
  const size = 5 * 1024 * 1024
  const kinds: [string, string][] = [['plain', '+const reminder = later(client)\n'], ['long lines', `+${'x'.repeat(1_000_000)}\n`], ['controls', '\u0001\u0002"\\\t'], ['emoji', '👩‍👩‍👧‍👦🇻🇳'], ['vietnamese', 'Nhắc khách hàng ở Hà Nội\n'.normalize('NFD')]]
  for (const [name, unit] of kinds) {
    const text = unit.repeat(Math.ceil(size / Buffer.byteLength(unit)))
    const patch = await s.upload(text)
    await s.save('patch', 'workAttempts', attempt, { evidence: evidence({ patch }) })
    let sent = await timed(`${name} page 1`, () => s.full.use('read', { ids: ['WO-1:1'], from: `patch.1.${patch}` }))
    const pages = Number((factOf(sent)['records'] as Any)[0].pages)
    say(`BIG ${name} pages ${pages}`)
    sent = await timed(`${name} last page`, () => s.full.use('read', { ids: ['WO-1:1'], from: `patch.${pages}.${patch}` }))
    let at = 0
    for (let n = 1; n <= Math.min(pages, 4); n++) {
      const one = await s.full.use('read', { ids: ['WO-1:1'], from: `patch.${n}.${patch}` })
      const [, shown = ''] = /<<outside \w+>>\n([^]*)\n<<end of outside/.exec(one.content[0].text) ?? []
      assert.ok(shown.isWellFormed(), `${name} ${n}`)
      assert.equal(shown, text.slice(at, at + shown.length), `${name} ${n}`)
      at += shown.length
    }
  }
})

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
  for (const [name, given] of [['orders', { kind: 'work_order' }], ['orders by word', { kind: 'work_order', words: 'order 4321' }], ['requirements', { kind: 'requirement' }], ['blueprints', { kind: 'blueprint' }], ['everything', {}], ['everything by word', { words: 'nowhere' }], ['waiting', { kind: 'waiting' }]] as const) {
    const sent = await timed(name, () => s.full.use('find', given))
    say(`BIG ${name}: ${sent.content[0].text.split('\n')[0]} queries ${await count(() => s.full.use('find', given))}`)
    await timed(`${name}, one project`, () => s.near.use('find', given))
  }
  await timed('read by key', () => s.full.use('read', { ids: ['WO-4321'] }))
  await timed('read ten', () => s.full.use('read', { ids: Array.from({ length: 10 }, (_, n) => `WO-${n + 500}`) }))
})
test('tells', () => assert.fail('to show the numbers'))
