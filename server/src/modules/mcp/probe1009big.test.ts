import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evidence, factoryDesk } from './testing/factoryDesk.ts'
import { idsOf, readsOf } from './testing/office.ts'

type Any = any
const [RUNS, SEARCH] = [['runs', 'runs'].join('_'), ['runs', 'search'].join('_')]

function clock() {
  const told: string[] = []
  const timed = async (name: string, work: () => Promise<Any>) => {
    let [last, worst] = [performance.now(), 0]
    const tick = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last - 5); last = now }, 5)
    const start = performance.now()
    const made = await work()
    const ms = Math.round(performance.now() - start)
    await new Promise(done => setTimeout(done, 15))
    clearInterval(tick)
    told.push(`${name} ${ms} ms (stop ${Math.round(worst)})`)
    return made
  }
  return { told, timed }
}

test('B1 pages of 5 MB patches', { timeout: 600_000 }, async t => {
  const s: Any = await factoryDesk(t)
  const { told, timed } = clock()
  const { order } = await s.plan('launch')
  const attempt = await s.build('launch', order)
  const size = 5 * 1024 * 1024
  for (const [name, unit] of Object.entries({ plain: '+const reminder = later(client)\n', 'long line': `+${'x'.repeat(1_000_000)}\n`, controls: '\u0001\u0002"\\\t', emoji: '👩‍👩‍👧‍👦🇻🇳', joiners: 'a\u200d\u0301' })) {
    const text = unit.repeat(Math.ceil(size / Buffer.byteLength(unit)))
    const patch = await s.upload(text)
    await s.save('patch', 'workAttempts', attempt, { evidence: evidence({ patch }) })
    const at = async (n: number) => readsOf(await s.full.use('read', { ids: ['WO-1:1'], from: `patch.${n}.${patch}` }))[0] as Any
    const first = await timed(`${name} page 1`, () => at(1))
    const last = await timed(`${name} page ${first.pages}`, () => at(first.pages))
    assert.ok(text.startsWith(first.text) && text.endsWith(last.text), name)
  }
  assert.fail(told.join(' ;; '))
})

test('B2 5,000 work orders', { timeout: 900_000 }, async t => {
  const s: Any = await factoryDesk(t)
  const { told, timed } = clock()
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
  for (const [name, given] of [['orders', { kind: 'work_order' }], ['by word', { kind: 'work_order', words: 'order 4321' }], ['requirements', { kind: 'requirement' }], ['blueprints', { kind: 'blueprint' }], ['all', {}], ['all nowhere', { words: 'nowhere' }], ['waiting', { kind: 'waiting' }]] as const) {
    await timed(name, () => s.full.use('find', given))
    await timed(`${name} near`, () => s.near.use('find', given))
  }
  await timed('read ten', () => s.full.use('read', { ids: Array.from({ length: 10 }, (_, n) => `WO-${n + 500}`) }))
  assert.fail(told.join(' ;; '))
})

test('B3 2,000 chats of ten runs', { timeout: 900_000 }, async t => {
  const s: Any = await factoryDesk(t)
  const { told, timed } = clock()
  await s.put(s.place, Array.from({ length: 20 }, (_, n) => ['issues', `A-${n}`, { title: `Issue ${n}`, team: null, status: 'todo', project: n % 2 ? 'later' : 'launch', labels: [] }]))
  for (let at = 0; at < 2_000; at += 20) await Promise.all(Array.from({ length: 20 }, (_, i) => s.chat(`ses-${at + i}`, { issueId: `A-${i}` })))
  const { db } = s.c
  await db.query(`update ${RUNS} set state = 'done', result_text = repeat('Bring a blanket. ', 400), ended_at = created_at`)
  const { rows: columns } = await db.query("select column_name as name from information_schema.columns where table_name = $1 and is_generated = 'NEVER'", [RUNS])
  const names = columns.map((one: Any) => `"${one.name}"`)
  const given = columns.map(({ name }: Any) => ({ id: "'run_' || upper(substr(md5(r.id || k), 1, 26))", n: `nextval(pg_get_serial_sequence('${RUNS}', 'n'))`, request_id: 'null' } as Any)[name] ?? `r."${name}"`)
  await db.query(`insert into ${RUNS} (${names.join()}) select ${given.join()} from ${RUNS} r, generate_series(1, 9) k`)
  await db.query(`insert into ${SEARCH} (account_id, person_id, session_id, run_id, kind, at, size, words) select f.account_id, f.person_id, f.session_id, r.id, f.kind, f.at, f.size, f.words from ${SEARCH} f join ${RUNS} r on r.session_id = f.session_id and r.account_id = f.account_id where f.run_id <> '' on conflict do nothing`)
  await db.query(`analyze ${RUNS}`)
  await db.query(`analyze ${SEARCH}`)
  const { rows: [size] } = await db.query(`select (select count(*) from ${RUNS}) as runs, (select count(*) from ${SEARCH}) as found`)
  told.push(JSON.stringify(size))
  for (const [name, asked] of [['runs', { kind: 'run' }], ['picnic', { kind: 'run', words: 'picnic' }], ['nowhere', { kind: 'run', words: 'nowhere' }], ['all kinds', {}], ['by status', { kind: 'run', status: 'failed' }]] as const) {
    const sent = await timed(name, () => s.full.use('find', asked))
    told.push(sent.content[0].text.split('\n')[0])
    await timed(`${name} near`, () => s.near.use('find', asked))
  }
  const [id] = idsOf(await s.full.use('find', { kind: 'run' }))
  await timed('read one', () => s.full.use('read', { ids: [id] }))
  assert.fail(told.join(' ;; '))
})
