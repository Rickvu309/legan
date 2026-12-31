import assert from 'node:assert/strict'
import { test } from 'node:test'
import { factoryDesk } from './testing/factoryDesk.ts'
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

for (const [chats, copies] of [[100, 9], [250, 9], [500, 9], [1_000, 9], [2_000, 1]] as const) test(`B3 ${chats} chats of ${copies + 1} runs`, { timeout: 300_000 }, async t => {
  const s: Any = await factoryDesk(t)
  const { told, timed } = clock()
  await s.put(s.place, Array.from({ length: 20 }, (_, n) => ['issues', `A-${n}`, { title: `Issue ${n}`, team: null, status: 'todo', project: n % 2 ? 'later' : 'launch', labels: [] }]))
  for (let at = 0; at < chats; at += 20) await Promise.all(Array.from({ length: Math.min(20, chats - at) }, (_, i) => s.chat(`ses-${at + i}`, { issueId: `A-${i}` })))
  const { db } = s.c
  await db.query(`update ${RUNS} set state = 'done', result_text = repeat('Bring a blanket. ', 400), ended_at = created_at`)
  const { rows: columns } = await db.query("select column_name as name from information_schema.columns where table_name = $1 and is_generated = 'NEVER'", [RUNS])
  const names = columns.map((one: Any) => `"${one.name}"`)
  const given = columns.map(({ name }: Any) => ({ id: "'run_' || upper(substr(md5(r.id || k), 1, 26))", n: `nextval(pg_get_serial_sequence('${RUNS}', 'n'))`, request_id: 'null' } as Any)[name] ?? `r."${name}"`)
  await db.query(`insert into ${RUNS} (${names.join()}) select ${given.join()} from ${RUNS} r, generate_series(1, ${copies}) k`)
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
