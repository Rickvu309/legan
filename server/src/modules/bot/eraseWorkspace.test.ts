import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { startModules, type AccountId, type ModuleHandle, type Platform, type Tx } from '../../platform/index.ts'
import { countAccount, eraseAccount, testPlatform, untilWaiting, waitFor } from '../../platform/testing/index.ts'
import { testSignIn } from '../identity/index.ts'
import type { NewEntry } from './index.ts'
import { MODULES } from './testing/chat.ts'
import { withWorkspaces } from './testing/workspaces.ts'

const EMPTIES = /^with erasing.* update bot_entries set workspace_id/s
const LOOKS = /from bot_entries where .*for no key update skip locked/

async function example(t: TestContext) {
  const c = await withWorkspaces(t)
  const { db, accountId, handle, platform, headers } = c
  const [gone, other] = [await c.newWorkspace(), await c.newWorkspace('Acme Law')]
  const own = await testPlatform({ database: platform.database, start: platform.clock.now() })
  t.after(() => own.close())
  const handles: ModuleHandle[] = startModules(MODULES, own)
  let n = 0
  const record = (tx: Tx, more: Partial<Pick<NewEntry, 'workspace' | 'belongsTo'>> = {}, author: 'person' | 'legan' = 'person') => handle.record(tx, accountId, {
    key: `entry:${++n}`, kind: 'message', channel: 'app', text: 'Words', content: { files: [] }, at: platform.clock.now(),
    ...(author === 'person' ? { author, origin: 'own' } as const : { author, origin: 'outside' } as const), ...more,
  })
  const put = (more?: Parameters<typeof record>[1], author?: 'person' | 'legan') => db.tx(tx => record(tx, more, author))
  const rows = async () => (await db.query<{ id: string; workspace_id: string | null }>('select * from bot_entries order by seq')).rows
  const workspaceOf = async (id: string) => (await rows()).find(row => row.id === id)?.workspace_id
  const erase = (after: (sql: string) => unknown = () => {}) => {
    const watched: Platform['db'] = {
      ...own.db,
      tx: (work, limits) => own.db.tx(tx => work({
        ...tx,
        async query(sql: string, params?: readonly unknown[]) {
          const answer = await tx.query(sql, params)
          await after(sql)
          return answer
        },
      } as typeof tx), limits),
    }
    return eraseAccount({ db: watched, log: own.log, files: platform.files }, handles, gone, { settleMs: 0, stopMs: 0 })
  }
  const left = () => countAccount(own, handles, gone)
  const emptied = (before: Awaited<ReturnType<typeof rows>>) => before.map(row => (row.workspace_id === gone ? { ...row, workspace_id: 'erased' } : row))
  const toUndo = async () => {
    const asked = await put({ workspace: gone })
    const at = platform.clock.now()
    await db.query("insert into bot_turns (id, account_id, channel, state, first_at, look_at, ended_at) values ('turn_1', $1, 'app', 'done', $2, $2, $2)", [accountId, at])
    await db.query("insert into bot_steps (id, account_id, turn_id, state) values ('step_1', $1, 'turn_1', 'taken')", [accountId])
    await db.query("insert into bot_step_entries (entry_id, step_id, account_id) values ($1, 'step_1', $2)", [asked, accountId])
    const answer = await db.tx(tx => handle.record(tx, accountId, { key: 'turn:turn_1:answer', kind: 'message', author: 'legan', origin: 'outside', channel: 'app', text: 'Started.', content: { files: [], undo: true }, belongsTo: asked, at }))
    assert.equal(await workspaceOf(answer), gone)
    const press = async () => {
      const res = await c.app.request(`/api/bot/entries/${answer}/undo`, { method: 'POST', headers })
      return { status: res.status, body: await res.json() }
    }
    return { answer, press }
  }
  const undone = [{ is: 'stopped' as const, item: { id: null, title: '', hidden: true as const }, message: null }]
  return { ...c, gone, other, record, put, rows, workspaceOf, erase, left, emptied, toUndo, undone }
}

test('the entries of other people stay as they are without the erased workspace, and a second erase changes nothing', async t => {
  const c = await example(t)
  const asked = await c.put({ workspace: c.gone })
  await c.put({ belongsTo: asked }, 'legan')
  await c.put({ workspace: c.other })
  await c.put()
  const before = await c.rows()
  assert.deepEqual(before.map(row => row.workspace_id), [c.gone, c.gone, c.other, null])
  const found = await c.erase()
  assert.deepEqual(found.emptied, { bot_entries: 2 })
  assert.equal(found.rows['bot_entries'], undefined)
  assert.deepEqual(await c.rows(), c.emptied(before))
  assert.deepEqual(await c.left(), { rows: {}, rawMails: 0 })
  await c.erase()
  assert.deepEqual(await c.rows(), c.emptied(before))
})

test('an entry that is being stored is emptied once its writer ends', async t => {
  const c = await example(t)
  let erasing: Promise<unknown> | undefined
  const id = await c.db.tx(async tx => {
    const stored = await c.record(tx, { workspace: c.gone })
    erasing = c.erase()
    await untilWaiting(c.platform, 1)
    return stored
  })
  await waitFor('the erase to end', Promise.resolve(erasing))
  assert.equal(await c.workspaceOf(id), 'erased')
  assert.deepEqual(await c.left(), { rows: {}, rawMails: 0 })
})

test('an entry stored during the erase marks the given or inherited workspace as erased, and its writer does not wait', async t => {
  const c = await example(t)
  const asked = await c.put({ workspace: c.gone })
  const stored: string[] = []
  await c.erase(async sql => {
    if (!LOOKS.test(sql) || stored.length) return
    stored.push(await waitFor('the given workspace', c.put({ workspace: c.gone })))
    stored.push(await waitFor('the inherited workspace', c.put({ belongsTo: asked }, 'legan')))
    stored.push(await waitFor('another workspace', c.put({ workspace: c.other })))
  })
  assert.deepEqual(await Promise.all(stored.map(c.workspaceOf)), ['erased', 'erased', c.other])
  assert.equal((await c.rows()).length, 4)
  assert.deepEqual(await c.left(), { rows: {}, rawMails: 0 })
})

test('an undo that has begun and the erase both end', async t => {
  const c = await example(t)
  const { press, answer } = await c.toUndo()
  const begun = Promise.withResolvers<void>()
  const goOn = Promise.withResolvers<void>()
  c.handle.connect({ undoWork: async () => {
    begun.resolve()
    await waitFor('the erase to look', goOn.promise)
    return c.undone
  } })
  const pressing = press()
  await waitFor('the undo to begin', begun.promise)
  await c.erase(sql => { if (LOOKS.test(sql)) goOn.resolve() })
  assert.deepEqual(await pressing, { status: 200, body: { said: 'All right.' } })
  assert.match(JSON.stringify((await c.rows()).at(-1)), /Stopped/)
  assert.deepEqual((await c.rows()).map(row => row.workspace_id), ['erased', 'erased', 'erased'])
  assert.equal(await c.workspaceOf(answer), 'erased')
  assert.deepEqual(await c.left(), { rows: {}, rawMails: 0 })
})

test('an undo that comes while the ids are emptied waits for the erase, and both end', async t => {
  const c = await example(t)
  const { press } = await c.toUndo()
  c.handle.connect({ undoWork: async () => c.undone })
  let pressing: ReturnType<typeof press> | undefined
  await c.erase(async sql => {
    if (!EMPTIES.test(sql) || pressing) return
    pressing = press()
    await untilWaiting(c.platform, 1)
  })
  assert.deepEqual(await pressing, { status: 200, body: { said: 'All right.' } })
  assert.match(JSON.stringify((await c.rows()).at(-1)), /Stopped/)
  assert.deepEqual((await c.rows()).map(row => row.workspace_id), ['erased', 'erased', 'erased'])
  assert.deepEqual(await c.left(), { rows: {}, rawMails: 0 })
})

test('an entry from before its workspace was made stays without one', async t => {
  const c = await example(t)
  const { accountId, headers } = await testSignIn(c.app, c.platform)
  const early = await c.put({ workspace: accountId })
  const made = await c.app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })
  assert.equal(made.status, 201)
  const later = await c.put({ workspace: accountId })
  assert.deepEqual([await c.workspaceOf(early), await c.workspaceOf(later)], [null, accountId])
})

test('an entry without a workspace asks nothing about one', async t => {
  const c = await example(t)
  const asked: string[] = []
  await c.db.tx(tx => c.record({
    ...tx,
    query: (sql: string, params?: readonly unknown[]) => {
      asked.push(sql)
      return tx.query(sql, params)
    },
  } as Tx))
  assert.ok(asked.length)
  assert.deepEqual(asked.filter(sql => sql.includes('advisory')), [])
})

test('a stopped erase rolls back the entry change and a repeat finishes it', async t => {
  const c = await example(t)
  const id = await c.put({ workspace: c.gone })
  assert.equal(await c.workspaceOf(id), c.gone)
  await assert.rejects(c.erase(sql => {
    if (EMPTIES.test(sql)) throw new Error('Stop here')
  }), /Stop here/)
  assert.equal(await c.workspaceOf(id), c.gone)
  await c.erase()
  assert.equal(await c.workspaceOf(id), 'erased')
  const later = await c.put({ belongsTo: id }, 'legan')
  assert.equal(await c.workspaceOf(later), 'erased')
  assert.equal(await c.workspaceOf(await c.put({ workspace: c.gone })), 'erased')
})

test('an erased workspace leaves only a file name even beside a message with the same file', async t => {
  const c = await example(t)
  const file = await c.files.put(c.accountId, { name: 'plan.txt', body: Buffer.from('Plan'), source: 'upload' })
  const ref = { name: file.name, fileId: file.id }
  const put = (key: string, workspace?: AccountId) => c.handle.record(c.db, c.accountId, {
    key, kind: 'message', author: 'person', origin: 'own', channel: 'app', text: 'Plan', content: { files: [ref] }, at: c.platform.clock.now(), ...(workspace && { workspace }),
  })
  const first = await put('first', c.gone)
  assert.equal((await c.app.request('/api/auth/workspace', { method: 'POST', headers: c.headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const kept = await put('kept', c.accountId)
  await c.erase()
  assert.equal(await c.workspaceOf(first), 'erased')
  assert.equal(await c.workspaceOf(kept), c.accountId)
  const entries = await c.history()
  for (const [id, open] of [[first, false], [kept, true]] as const) {
    assert.deepEqual(entries.find(e => e.id === id)?.content['files'], open ? [ref] : [{ name: ref.name }])
    for (const suffix of ['', '/text']) {
      const response = await c.app.request(`/api/bot/entries/${id}/files/${file.id}${suffix}`, { headers: c.headers })
      assert.equal(response.status, open ? 200 : 404)
    }
  }
})

test('an entry stored during a stopped erase keeps its text and stays erased through a repeat', async t => {
  const c = await example(t)
  const before = await c.put({ workspace: c.gone })
  let during = ''
  await assert.rejects(c.erase(async sql => {
    if (!EMPTIES.test(sql)) return
    during = await waitFor('the new entry', c.put({ workspace: c.gone }))
    throw new Error('Stop here')
  }), /Stop here/)
  assert.equal(await c.workspaceOf(before), c.gone)
  assert.equal(await c.workspaceOf(during), 'erased')
  await c.erase()
  assert.deepEqual(await c.left(), { rows: {}, rawMails: 0 })
  assert.equal(await c.workspaceOf(before), 'erased')
  const saved = await c.db.query('select workspace_id, text from bot_entries where id = $1', [during])
  assert.deepEqual(saved.rows, [{ workspace_id: 'erased', text: 'Words' }])
})
