import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, Queryable, Tx } from '../../platform/index.ts'
import { ALBUM_QUIET_MS } from './queue.ts'
import { ASK_LIMITS, askedFor } from './store.ts'
import { an, onTelegram } from './testing/chatting.ts'
import { untilWaiting } from './testing/holding.ts'
import { account, postUpdate, privateMessage, setup } from './testing/support.ts'

const ISSUE = 'ISS-1'
const OWN = 'run_own'
const FEW = 100
const MANY = 5_000
const ELSEWHERE = 3_000
const READ_AT_MOST = 1_000

type Row = { id: string; run?: string | null; item?: string | null; joined?: string | null; status?: string; text?: string; deleted?: boolean }

async function hear(db: Queryable, accountId: AccountId, rows: readonly Row[]) {
  const works = [...new Map(rows.flatMap(({ id, run, item = ISSUE }) => (run ? [[run, { id, item }] as const] : []))).entries()]
  await db.query(
    'insert into channels_runs (run_id, account_id, work_item_id, inbound_id, created_at) select r.run, $1, r.item, r.id, now() from unnest($2::text[], $3::text[], $4::text[]) as r(run, item, id) on conflict do nothing',
    [accountId, works.map(([run]) => run), works.map(([, { item }]) => item), works.map(([, { id }]) => id)],
  )
  await db.query(
    `insert into channels_inbound (id, channel, source_id, account_id, status, kind, work_item_id, run_id, joined_to, payload, received_at, text_deleted_at, recorded)
     select r.id, 'telegram', r.id, $1, r.status, 'text', r.item, r.run, r.joined, jsonb_build_object('text', r.text), now(), case when r.deleted then now() end, true
     from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::boolean[]) with ordinality as r(id, run, item, joined, status, text, deleted, place) order by r.place`,
    [accountId, rows.map(r => r.id), rows.map(r => r.run ?? null), rows.map(r => (r.item === undefined ? ISSUE : r.item)), rows.map(r => r.joined ?? null), rows.map(r => r.status ?? 'processed'), rows.map(r => r.text ?? 'Send a PDF.'), rows.map(r => r.deleted ?? false)],
  )
}

async function opened(t: TestContext) {
  const { db } = (await setup(t)).platform
  return { db, accountId: account() }
}

const series = (count: number, row: (i: number) => Omit<Row, 'id'>, name = 'm'): Row[] => Array.from({ length: count }, (_, i) => ({ id: `${name}${i}`, ...row(i) }))
const ofOwn = (count: number) => series(count, () => ({ run: OWN }), 'own')

type Plan = { 'Relation Name'?: string; 'Actual Rows': number; 'Actual Loops': number; 'Rows Removed by Filter'?: number; 'Rows Removed by Index Recheck'?: number; Plans?: Plan[] }

const readBy = (plan: Plan): number =>
  (plan['Relation Name'] ? (plan['Actual Rows'] + (plan['Rows Removed by Filter'] ?? 0) + (plan['Rows Removed by Index Recheck'] ?? 0)) * plan['Actual Loops'] : 0) + (plan.Plans ?? []).reduce((sum, one) => sum + readBy(one), 0)

async function rowsRead(db: Queryable, accountId: AccountId): Promise<number> {
  await db.query('analyze channels_inbound, channels_runs')
  let read = 0
  const explained = {
    query: async (sql: string, params: unknown[]) => {
      const { rows } = await db.query<{ 'QUERY PLAN': Array<{ Plan: Plan }> }>(`explain (analyze, format json) ${sql}`, params)
      for (const { Plan: plan } of rows[0]?.['QUERY PLAN'] ?? []) read += readBy(plan)
      return { rows: [], rowCount: 0 }
    },
  } as unknown as Queryable
  await askedFor(explained, accountId, { id: OWN, issueId: ISSUE })
  return Math.round(read)
}

for (const [what, rows] of [
  ['each with work of its own', count => [...series(count, i => ({ run: `run_${i}` })), ...ofOwn(1)]],
  ['all in one earlier work', count => [...series(count, () => ({ run: 'run_before' })), ...ofOwn(1)]],
  ['all in the work that is answered', count => ofOwn(count)],
  ['that still wait, newer than those with work', count => [...ofOwn(1), ...series(FEW, i => ({ run: `run_${i}` })), ...series(count, () => ({}), 'waits')]],
  ['whose text is cleared, older than the others', count => [...series(count, i => ({ run: `run_${i}`, deleted: true })), ...ofOwn(1)]],
] as ReadonlyArray<[string, (count: number) => Row[]]>) {
  test(`the look for a PDF request reads as little among ${MANY} messages ${what} as among ${FEW}`, async t => {
    const read: number[] = []
    for (const count of [FEW, MANY]) {
      const { db, accountId } = await opened(t)
      await hear(db, accountId, [...series(ELSEWHERE, i => ({ run: `other_${i}`, item: 'ISS-2' }), 'other'), ...rows(count)])
      read.push(await rowsRead(db, accountId))
    }
    t.diagnostic(read.join(', '))
    assert.ok(read.every(count => count > 0 && count <= READ_AT_MOST), `read ${read.join(', ')} rows`)
  })
}

test('the messages of the answered work come first and then the newest of the issue, each with the work it belongs to', async t => {
  const { db, accountId } = await opened(t)
  await hear(db, accountId, [
    ...ofOwn(2),
    { id: 'first', run: 'run_a' }, { id: 'second', joined: 'first' }, { id: 'ignored', joined: 'first', item: null, status: 'ignored' },
    { id: 'elsewhere', run: 'run_b', item: 'ISS-2' }, { id: 'waits' }, { id: 'cleared', run: 'run_a', deleted: true }, { id: 'last', run: 'run_c' },
  ])
  const asked = await askedFor(db, accountId, { id: OWN, issueId: ISSUE })
  assert.deepEqual(asked.map(({ runs }) => runs), [[OWN], [OWN], ['run_c'], ['run_a'], ['run_a'], ['run_a']])
  assert.deepEqual((await askedFor(db, accountId, { id: OWN, issueId: null })).map(({ runs }) => runs), [[OWN], [OWN]])
})

for (const [what, own] of [['earlier work', false], ['the work that is answered', true]] as const) {
  test(`when the first of several messages sent together is deleted, the others still count for ${what}`, async t => {
    const { db, accountId } = await opened(t)
    const run = own ? OWN : 'run_a'
    await hear(db, accountId, [{ id: 'first', run, deleted: true }, { id: 'second', joined: 'first' }, ...series(ASK_LIMITS.messages - 1, i => ({ run: own ? `run_${i}` : OWN }))])
    const asked = await askedFor(db, accountId, { id: OWN, issueId: ISSUE })
    assert.equal(asked.length, ASK_LIMITS.messages)
    assert.deepEqual(asked.at(own ? 0 : -1)?.runs, [run])
  })
}

for (const place of [400, 401]) {
  test(`a request at place ${place} among the newest messages of the issue is found behind files that no work has yet`, async t => {
    const { db, accountId } = await opened(t)
    await hear(db, accountId, [{ id: 'asks', run: 'run_a' }, { id: 'album' }, ...series(place - 1, () => ({ joined: 'album' }), 'loose')])
    assert.deepEqual((await askedFor(db, accountId, { id: OWN, issueId: ISSUE })).map(({ runs }) => runs), [['run_a']])
  })
}

for (const first of ['the joining', 'the work'] as const) test(`a part of an album that joins at the moment the first part gets its work counts for that work, with ${first} first`, async t => {
  const s = await setup(t)
  const { db, clock } = s.platform
  const accountId = account()
  await onTelegram(s, accountId)
  for (const caption of ['Review both', 'Send a PDF']) await postUpdate(s, privateMessage(an, { media_group_id: 'g', caption, document: { file_id: caption, file_unique_id: caption, file_name: 'lease.docx', file_size: 19 } }))
  clock.advance(ALBUM_QUIET_MS + 1)
  const { rows: parts } = await db.query<{ id: string }>('select id from channels_inbound where account_id = $1 and album is not null order by seq', [accountId])
  assert.equal(parts.length, 2)
  const [reached, go] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const held = async () => {
    reached.resolve()
    await go.promise
  }
  const getsWork = (then: () => Promise<void> = async () => {}) => db.tx(async tx => {
    await tx.query('insert into channels_runs (run_id, account_id, work_item_id, inbound_id, created_at) values ($1, $2, $3, $4, now())', [OWN, accountId, ISSUE, parts[0]?.id])
    await tx.query('update channels_inbound set run_id = $1 where id = $2', [OWN, parts[0]?.id])
    await then()
  })
  if (first === 'the joining') {
    const tx = db.tx.bind(db)
    const paused = t.mock.method(db, 'tx', <T>(fn: (inside: Tx) => Promise<T>): Promise<T> => tx(inside => fn({
      ...inside,
      async query<R extends Record<string, unknown>>(sql: string, params?: readonly unknown[]) {
        const result = await inside.query<R>(sql, params)
        if (sql.includes('set joined_to = $1')) await held()
        return result
      },
    })))
    const claimed = s.handle.claimNextInbound()
    await reached.promise
    paused.mock.restore()
    const work = getsWork()
    await untilWaiting({ db }, 1)
    go.resolve()
    assert.equal((await claimed)?.album.length, 1)
    await work
  } else {
    const work = getsWork(held)
    await reached.promise
    assert.equal(await s.handle.claimNextInbound(), null)
    go.resolve()
    await work
    assert.equal((await s.handle.claimNextInbound())?.album.length, 1)
  }
  assert.deepEqual((await askedFor(db, accountId, { id: OWN, issueId: ISSUE })).map(({ payload, runs }) => [JSON.stringify(payload).includes('Send a PDF'), runs]), [[true, [OWN]]])
})
