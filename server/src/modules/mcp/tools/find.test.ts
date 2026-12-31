import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { folded } from '../../../platform/whole.ts'
import type { Found, RecordKind } from '../types.ts'
import { factOf, idsOf, itemsOf, office } from '../testing/office.ts'

type Data = Record<string, unknown>
type Office = Awaited<ReturnType<typeof office>>

const issue = (title: string, more: Data = {}): Data => ({ title, team: null, status: 'todo', project: null, labels: [], ...more })
const totalOf = (sent: Parameters<typeof factOf>[0]) => factOf(sent)['total']

async function desk(t: TestContext, kinds: readonly RecordKind[] = []) {
  const b = await office(t, { kinds })
  const owner = await b.c.person()
  await b.put(owner.workspace, [
    ['teams', 'quiet', { name: 'Quiet', access: 'invite', members: [] }],
    ['teams', 'crew', { name: 'Crew', access: 'open', members: [] }],
    ['labels', 'l-1', { name: 'Hợp đồng' }],
    ['projects', 'launch', { name: 'Ra mắt', team: 'crew', status: 'active', members: [] }],
    ['projects', 'later', { name: 'Later', team: 'crew', status: 'planned', members: [] }],
    ['projects', 'hidden', { name: 'Giấu kín', team: 'quiet', status: 'active', members: [] }],
  ])
  return { ...b, owner }
}

test('words are found in the id, the title and the label name, with and without accents, an exact id first', async t => {
  const { owner, put, connect } = await desk(t)
  await put(owner.workspace, [
    ['issues', 'LEG-1', issue('Đặt lịch họp với Hồng')],
    ['issues', 'LEG-12', issue('Dat lich hop')],
    ['issues', 'LEG-3', issue('Trả lời khách', { labels: ['l-1'] })],
    ['issues', 'LEG-4', issue('See LEG-1 before the hop dong')],
    ['documents', 'doc-1', { title: 'Hợp đồng thuê nhà', owner: 'mv' }],
  ])
  const { use } = await connect(owner)
  for (const words of ['đặt LỊCH', 'dat lich', 'lịch đặt'.normalize('NFD')]) assert.deepEqual(new Set(idsOf(await use('find', { words }))), new Set(['LEG-1', 'LEG-12']), words)
  assert.deepEqual(idsOf(await use('find', { words: 'leg-1' })), ['LEG-1', 'LEG-4', 'LEG-12'])
  assert.deepEqual(idsOf(await use('find', { words: 'leg 1' }))[0], 'LEG-1')
  assert.deepEqual(idsOf(await use('find', { words: 'hop dong' })), ['doc-1', 'LEG-4', 'LEG-3'])
  assert.deepEqual([idsOf(await use('find', { words: 'hop nothing' })), totalOf(await use('find', { words: 'hop nothing' }))], [[], 0])
})

test('kind, status, project, assignee and time of change filter, alone and together', async t => {
  const { c, owner, put, connect } = await desk(t)
  await put(owner.workspace, [
    ['issues', 'A-1', issue('Desk one', { project: 'launch', status: 'in-progress', assignee: 'mv' })],
    ['issues', 'A-2', issue('Desk two', { project: 'later', status: 'done', assignee: 'mv' })],
    ['issues', 'A-3', issue('Desk three', { project: 'launch', assignee: 'someone' })],
    ['documents', 'doc-1', { title: 'Desk page', owner: 'mv', project: 'launch' }],
  ])
  const { use } = await connect(owner)
  const found = async (given: Data) => idsOf(await use('find', { words: 'desk', ...given })).toSorted()
  assert.deepEqual(await found({}), ['A-1', 'A-2', 'A-3', 'doc-1'])
  assert.deepEqual(await found({ kind: 'document' }), ['doc-1'])
  assert.deepEqual([await found({ status: 'In Progress' }), await found({ status: 'done' })], [['A-1'], ['A-2']])
  assert.deepEqual([await found({ project: 'launch' }), await found({ project: 'ra mat' })], [['A-1', 'A-3', 'doc-1'], ['A-1', 'A-3', 'doc-1']])
  assert.deepEqual([await found({ assignee: 'me' }), await found({ assignee: 'someone' })], [['A-1', 'A-2'], ['A-3']])
  assert.deepEqual(await found({ assignee: 'me', project: 'launch', status: 'in-progress', kind: 'issue' }), ['A-1'])
  c.clock.advance(60_000)
  const since = c.clock.now().toISOString()
  assert.deepEqual(await found({ changed_since: since }), [])
  await put(owner.workspace, [['issues', 'A-2', issue('Desk two, changed', { project: 'later', status: 'done', assignee: 'mv' })]])
  assert.deepEqual(await found({ changed_since: since }), ['A-2'])
  const [hit] = itemsOf(await use('find', { words: 'desk two' }))
  assert.deepEqual([hit?.['rev'], hit?.['changedAt'], hit?.['project'], hit?.['status']], [2, since, 'later', 'done'])
})

test('pages hold 25, and records that are made, changed or deleted between them make no other one disappear', async t => {
  const { c, owner, put, drop, connect } = await desk(t)
  const names = Array.from({ length: 70 }, (_, at) => `P-${at + 1}`)
  for (const id of names) {
    c.clock.advance(1_000)
    await put(owner.workspace, [['issues', id, issue('Paper')]])
  }
  const { use } = await connect(owner)
  const page = async (cursor?: unknown) => {
    const sent = await use('find', { words: 'paper', ...(typeof cursor === 'string' && { cursor }) })
    return { ids: idsOf(sent) as string[], total: totalOf(sent), next: factOf(sent)['next'], text: sent.content[0].text }
  }
  const first = await page()
  assert.deepEqual([first.ids, first.total], [names.toReversed().slice(0, 25), 70])
  assert.ok(first.text.includes(String(first.next)))
  await drop(owner.workspace, 'issues', first.ids.at(-1)!)
  await drop(owner.workspace, 'issues', 'P-40')
  await put(owner.workspace, [['issues', 'P-99', issue('Paper, new')], ['issues', 'P-70', issue('Paper, seen before')], ['issues', 'P-5', issue('Paper, not seen yet')]])
  const second = await page(first.next)
  assert.deepEqual([second.ids.slice(0, 2), second.ids.length, second.total], [['P-45', 'P-44'], 25, 69])
  c.clock.advance(1_000)
  await put(owner.workspace, [['issues', 'P-3', issue('Paper, late')]])
  const third = await page(second.next)
  assert.equal(third.next, null)
  const rest = [...second.ids, ...third.ids]
  assert.equal(new Set(rest).size, rest.length)
  assert.deepEqual(third.ids.slice(-4).toSorted(), ['P-3', 'P-5', 'P-70', 'P-99'])
  const there = [...names, 'P-99'].filter(id => id !== 'P-40')
  assert.deepEqual(there.filter(id => !first.ids.includes(id) && !rest.includes(id)), [])
})

test('words that are only an accent find nothing, and an empty filter or a time without its offset is refused with the reason', async t => {
  const { owner, put, connect } = await desk(t)
  await put(owner.workspace, [['issues', 'A-1', issue('Desk')]])
  const { use } = await connect(owner)
  assert.equal(totalOf(await use('find', { words: '\u0301' })), 0)
  assert.equal(totalOf(await use('find', { words: ' ' })), totalOf(await use('find')))
  for (const field of ['status', 'project', 'assignee']) for (const empty of ['', '  ']) assert.equal((await use('find', { [field]: empty })).isError, true, field)
  const date = await use('find', { changed_since: '2026-12-30' })
  assert.deepEqual([date.isError, /time with its offset, such as 2026-12-30T00:00:00\+07:00/.test(date.content[0].text)], [true, true])
  assert.equal((await use('find', { changed_since: '2026-12-30T00:00:00' })).isError, true)
})

test('what is closed to the connection is neither found, nor counted, nor named', async t => {
  const { c, owner, put, connect } = await desk(t)
  const member = await c.join(owner, await c.person('Workshop'))
  await put(owner.workspace, [
    ['issues', 'S-1', issue('Shelf open', { project: 'launch' })],
    ['issues', 'S-2', issue('Shelf elsewhere', { project: 'later' })],
    ['issues', 'S-3', issue('Shelf without a place')],
  ])
  const chosen = await connect(owner, { projects: ['launch'] })
  const wide = await connect(member)
  const before = [await chosen.use('find', { words: 'shelf' }), await wide.use('find', { words: 'shelf' })]
  assert.deepEqual(before.map(sent => [idsOf(sent).toSorted(), totalOf(sent)]), [[['S-1'], 1], [['S-1', 'S-2', 'S-3'], 3]])
  await put(owner.workspace, [
    ['issues', 'S-4', issue('Shelf private', { importedPrivate: true })],
    ['issues', 'S-5', issue('Shelf hidden', { team: 'quiet', project: 'hidden' })],
    ['issues', 'S-6', issue('Shelf in a hidden project', { project: 'hidden' })],
    ['documents', 'S-7', { title: 'Shelf drawer', owner: 'mv', visibility: 'Only you' }],
  ])
  const seen = await wide.use('find', { words: 'shelf' })
  assert.ok(!idsOf(seen).some(id => ['S-4', 'S-5', 'S-7'].includes(String(id))))
  assert.equal(totalOf(seen), idsOf(seen).length)
  assert.ok(!JSON.stringify(seen).includes('hidden'))
  assert.deepEqual(await chosen.use('find', { words: 'shelf' }), before[0])
  for (const project of ['hidden', 'Giấu kín']) assert.equal(totalOf(await wide.use('find', { project })), 0)
  assert.equal(totalOf(await wide.use('find', { words: 'giau kin' })), 0)
})

test('records of a kind that this connection is not offered are not counted', async t => {
  const hit: Found = { kind: 'order', id: 'WO-1', title: 'Bolt order', status: null, project: null, changedAt: '2026-01-01T00:00:00.000Z', change: 1, rev: 1, outside: false }
  const order: RecordKind = { kind: 'order', app: 'factory', find: async () => [hit], read: async () => ({ text: 'Bolt order', data: {}, rev: 1, outside: false }) }
  const { c, owner, connect } = await desk(t, [order])
  const member = await c.join(owner, await c.person('Workshop'))
  const [own, other] = [await connect(owner), await connect(member)]
  assert.deepEqual(idsOf(await own.use('find', { words: 'bolt' })), ['WO-1'])
  assert.equal(totalOf(await other.use('find', { words: 'bolt' })), 0)
  assert.equal(totalOf(await other.use('find', { kind: 'order' })), 0)
  assert.deepEqual(factOf(await other.use('read', { ids: ['WO-1'] }))['records'], [{ id: 'WO-1', missing: true }])
})

async function fill({ records, owner }: Pick<Office, 'records'> & Pick<Awaited<ReturnType<typeof desk>>, 'owner'>, from: number, count: number) {
  for (let at = from; at < from + count; at += 500) {
    const rows = Array.from({ length: Math.min(500, from + count - at) }, (_, n) => at + n)
    await records.mutate<string>(owner.workspace, 'browser', rows.map(n => ({ mutationId: `fill-${n}`, op: 'put', collection: 'issues', id: `BIG-${n}`, data: issue(`Việc số ${n}`, { team: n % 5 ? null : 'quiet', project: ['launch', 'later', 'hidden', null][n % 4], labels: ['l-1'], description: 'Một đoạn dài. '.repeat(40) }) })))
  }
}

test('one search of 5,000 issues takes under a second, also in chosen projects and for a person who may open a part', async t => {
  const { c, owner, records, connect } = await desk(t)
  await fill({ records, owner }, 0, 5_000)
  const totals: unknown[] = []
  const time = async (who: string, { use }: Awaited<ReturnType<Office['connect']>>) => {
    const times: number[] = []
    for (let round = 0; round < 3; round++) {
      const began = performance.now()
      const sent = await use('find', { words: 'viec so hop dong' })
      times.push(performance.now() - began)
      if (!round) totals.push(totalOf(sent))
    }
    t.diagnostic(`${who}: ${times.map(Math.round).join(', ')} ms`)
    assert.ok(Math.min(...times) < 1_000, `${who}: ${times.join(', ')}`)
  }
  await time('owner alone', await connect(owner))
  await time('owner alone in chosen projects', await connect(owner, { projects: ['launch', 'later'] }))
  const member = await c.join(owner, await c.person('Workshop'))
  await time('member', await connect(member))
  await time('member in chosen projects', await connect(member, { projects: ['launch'] }))
  assert.deepEqual(totals, [5_000, 2_500, 3_000, 1_000])
})

test('a search asks the database as often for many records as for a few', async t => {
  const { c, owner, records, connect, queriesOf } = await desk(t)
  const member = await c.join(owner, await c.person('Workshop'))
  await fill({ records, owner }, 0, 10)
  const readers = [await connect(owner), await connect(owner, { projects: ['launch'] }), await connect(member, { projects: ['launch', 'later'] })]
  const counts = async () => {
    const all: number[] = []
    for (const { use } of readers) all.push(await queriesOf(() => use('find', { words: folded('Việc') })))
    return all
  }
  const few = await counts()
  t.diagnostic(`queries: ${few.join(', ')}`)
  await fill({ records, owner }, 10, 200)
  assert.deepEqual(await counts(), few)
})

test('burst', async t => {
  const lines: string[] = []
  const { c, owner, records, connect } = await desk(t)
  await fill({ records, owner }, 0, 5_000)
  const { use } = await connect(owner)
  const { db } = c.platform
  const inside = { now: 0 }
  const tx = db.tx.bind(db)
  db.tx = (run, ...rest) => tx(async one => {
    inside.now += 1
    try {
      return await run(one)
    } finally {
      inside.now -= 1
    }
  }, ...rest)
  const alone: number[] = []
  const beside: number[] = []
  const ask = async (into: number[]) => {
    const began = performance.now()
    await db.query('select 1')
    into.push(Math.round(performance.now() - began))
  }
  for (let n = 0; n < 5; n++) await ask(alone)
  for (const size of [1, 10, 19, 20, 50]) {
    beside.length = 0
    let most = 0
    const over = { yet: false }
    const began = performance.now()
    const all = Promise.all(Array.from({ length: size }, () => use('find', { words: 'viec so hop dong' }))).finally(() => { over.yet = true })
    const watch = (async () => {
      while (!over.yet) {
        most = Math.max(most, inside.now)
        await ask(beside)
        await new Promise(done => setTimeout(done, 5))
      }
    })()
    await all
    await watch
    lines.push(`${size} at once: ${Math.round(performance.now() - began)} ms, most in use ${most}, a plain query alone ${Math.max(...alone)} ms, beside ${beside.toSorted((a, b) => b - a).slice(0, 5).join(', ')} ms`)
  }
  assert.fail(lines.join('; '))
})
