import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { newId, type AccountId } from '../../platform/index.ts'
import { workspacesOf } from './entries.ts'
import type { NewEntry } from './index.ts'
import { answered } from './testing/chat.ts'
import { withWorkspaces } from './testing/workspaces.ts'

async function placing(t: TestContext) {
  const c = await withWorkspaces(t)
  const mac = await c.computer('Office Mac')
  const [ONE, TWO] = [await c.newWorkspace(), await c.newWorkspace('Acme Law')]
  let n = 0
  const base = () => ({ key: `entry:${++n}`, kind: 'message' as const, channel: 'app', text: 'Words', at: c.platform.clock.now() })
  const record = (entry: NewEntry) => c.handle.record(c.db, c.accountId, entry)
  const heard = (more: Partial<Pick<NewEntry, 'workspace' | 'belongsTo' | 'repliesTo' | 'refs'>> = {}) => record({ ...base(), author: 'person', origin: 'own', content: { files: [] }, ...more })
  const says = (more: Partial<Pick<NewEntry, 'workspace' | 'belongsTo'>> = {}, content: { replies?: string[]; quotes?: string[] } = {}) => record({ ...base(), author: 'legan', origin: 'outside', content: { files: [], ...content }, ...more })
  const of = async (id: string | undefined) => (await workspacesOf(c.db, c.accountId, [id ?? ''])).get(id ?? '')
  const newest = async () => (await c.history()).at(-1)
  const write = async (text: string, { channel, workspace }: { channel: string; workspace?: AccountId }) => {
    const route = await c.handle.route(c.accountId, text)
    const entry = base()
    return c.db.tx(async tx => {
      const id = await c.handle.record(tx, c.accountId, { ...entry, text, channel, author: 'person', origin: 'own', content: { files: [] }, ...(workspace && { workspace }) })
      if (route !== 'work') await c.handle.hear(tx, c.accountId, entry.key, route, entry.at)
      return id
    })
  }
  return { ...c, write, mac, ONE, TWO, record, heard, says, of, newest }
}

test('an entry of Legan stores the one workspace that all the entries it answers have', async t => {
  const { heard, says, of, ONE, TWO } = await placing(t)
  const [first, second, other, without] = [await heard({ workspace: ONE }), await heard({ workspace: ONE }), await heard({ workspace: TWO }), await heard()]
  assert.equal(await of(await says({ belongsTo: first })), ONE)
  assert.equal(await of(await says({ belongsTo: first }, { replies: [first, second], quotes: [second] })), ONE)
  assert.equal(await of(await says({}, { quotes: [other] })), TWO)
  for (const strange of [other, without, 'ent_gone']) {
    assert.equal(await of(await says({ belongsTo: first }, { replies: [first, strange] })), null, `a reply to ${strange}`)
    assert.equal(await of(await says({ belongsTo: first }, { quotes: [strange] })), null, `a quote of ${strange}`)
    if (strange !== 'ent_gone') assert.equal(await of(await says({ belongsTo: strange }, { replies: [first] })), null, `belongs to ${strange}`)
  }
  assert.equal(await of(await says()), null)
})

test('an entry of Legan stores the workspace given with it', async t => {
  const { heard, says, of, ONE, TWO } = await placing(t)
  const first = await heard({ workspace: ONE })
  assert.equal(await of(await says({ belongsTo: first, workspace: TWO })), TWO)
  assert.equal(await of(await says({ belongsTo: first, workspace: null })), null)
})

test('an entry of the person stores the workspace given with it', async t => {
  const { heard, says, of, ONE, TWO } = await placing(t)
  const notice = await says({ workspace: ONE })
  const refs = ['email:<one@legan.example>']
  await heard({ workspace: ONE, refs })
  assert.equal(await of(await heard({ belongsTo: notice })), null)
  assert.equal(await of(await heard({ repliesTo: refs })), null)
  assert.equal(await of(await heard({ belongsTo: notice, workspace: TWO })), TWO)
})

test('the same entry again keeps the workspace it was stored with', async t => {
  const { record, of, platform, ONE, TWO } = await placing(t)
  for (const [key, first] of [['with', ONE], ['without', null]] as const) {
    const again = (workspace?: AccountId | null) => record({ key, kind: 'message', author: 'person', origin: 'own', channel: 'app', text: 'Words', content: { files: [] }, at: platform.clock.now(), ...(workspace !== undefined && { workspace }) })
    const id = await again(first)
    for (const next of [TWO, null, undefined]) assert.equal(await again(next), id)
    assert.equal(await of(id), first)
  }
})

test('the workspaces of many entries are read at once', async t => {
  const { db, handle, platform, accountId, heard, ONE } = await placing(t)
  const [first, without] = [await heard({ workspace: ONE }), await heard()]
  const theirs = await handle.record(db, newId('acct'), { key: 'theirs', kind: 'message', author: 'person', origin: 'own', channel: 'app', text: 'Mine', content: { files: [] }, workspace: ONE, at: platform.clock.now() })
  assert.deepEqual([...await workspacesOf(db, accountId, [first, without, theirs, 'ent_gone'])].toSorted(), [[first, ONE], [without, null]].toSorted())
  assert.equal((await workspacesOf(db, accountId, [])).size, 0)
})

test('an answer to an entry without a workspace stores none', async t => {
  const { db, accountId, platform, says, of } = await placing(t)
  await db.query("insert into bot_entries (id, account_id, key, kind, author, origin, channel, text, at, changed_at) values ('ent_before', $1, 'before', 'message', 'person', 'own', 'app', 'Old words', $2, $2)", [accountId, platform.clock.now()])
  assert.equal(await of('ent_before'), null)
  assert.equal(await of(await says({ belongsTo: 'ent_before' })), null)
  assert.equal(await of('ent_before'), null)
})

test('an answer stores the workspace of its messages when it is one', async t => {
  const c = await placing(t)
  const { ONE, TWO } = c
  for (const [places, expected] of [[[ONE, ONE], ONE], [[ONE, TWO], null], [[ONE, undefined], null]] as const) {
    for (const [i, workspace] of places.entries()) {
      await c.write(`Question ${i}`, { channel: 'app', ...(workspace && { workspace }) })
      c.at(100)
    }
    c.at(3000)
    const turn = await c.next()
    assert.ok(turn)
    await c.end(turn.id, answered('Two answers.'))
    const answer = await c.newest()
    assert.equal(answer?.text, 'Two answers.')
    assert.equal(await c.of(answer?.id), expected)
  }
})

test('a line about several messages stores the workspace they share', async t => {
  const c = await placing(t)
  const { ONE, TWO } = c
  for (const [middle, expected] of [[ONE, ONE], [TWO, null], [undefined, null]] as const) {
    await c.mac.beat()
    const several = async (before = 0) => {
      const ids: string[] = []
      for (const [text, workspace] of [['Yes', ONE], ['Yes, do that', middle], ['OK', ONE]] as const) {
        ids.push(await c.write(text, { channel: 'app', ...(workspace && { workspace }) }))
        c.at(100)
      }
      c.at(3000 + before)
      return ids
    }
    const line = async (text: RegExp) => {
      await c.said()
      const newest = await c.newest()
      assert.match(newest?.text ?? '', text)
      assert.equal(await c.of(newest?.id), expected, `${text} beside ${middle}`)
      c.at(1000)
    }
    const noted = async (outside: boolean) => {
      const [first] = await several()
      const turn = await c.next()
      assert.ok(turn)
      await c.db.query('update bot_turns set outside = $2 where id = $1', [turn.id, outside])
      await c.db.query('insert into bot_steps (id, account_id, turn_id, unhanded) values ($1, $2, $3, true)', [`step_${turn.id}`, c.accountId, turn.id])
      await c.db.query('insert into bot_step_entries (entry_id, step_id, account_id) values ($1, $2, $3)', [first, `step_${turn.id}`, c.accountId])
      await c.end(turn.id, answered(''))
    }
    for (const [outcome, text] of [[{ state: 'failed', error: 'No room.' }, /^I could not answer this/], [{ state: 'stopped' }, /^This answer was stopped/]] as const) {
      await several()
      const turn = await c.next()
      assert.ok(turn)
      await c.end(turn.id, outcome)
      await line(text)
    }
    await noted(false)
    await line(/^I haven’t started anything yet/)
    await noted(true)
    await line(/^Start “Yes”\?/)
    await c.write('No', { channel: 'app', workspace: ONE })
    await line(/I’ll leave it/)
    await several(25 * 3_600_000)
    for (const wait of [3_600_000, 1000]) {
      await c.mac.beat()
      assert.equal(await c.next(), null)
      c.at(wait)
    }
    await line(/^Still want these answered/)
    await c.write('No', { channel: 'app', workspace: ONE })
    await line(/I’ll leave them/)
  }
})

test('a line about an earlier message stores the workspace they share', async t => {
  for (const isShared of [true, false]) for (const [ending, text] of [['answer', /^All right/], ['failed', /^I could not answer this/], ['step', /^Start “Cut the memo”\?/]] as const) {
    const c = await placing(t)
    const { ONE, TWO } = c
    const turn = async (words: string, workspace: AccountId) => {
      const id = await c.write(words, { channel: 'app', workspace })
      c.at(3000)
      const next = await c.next()
      assert.ok(next)
      return { id, turn: next.id }
    }
    const earlier = await turn('Cut the memo', isShared ? ONE : TWO)
    await c.end(earlier.turn, { state: 'asked', text: 'Which page?' })
    const { turn: id } = await turn('The first', ONE)
    const { rows } = await c.db.query<{ carried: string[] }>('select carried from bot_turns where id = $1', [id])
    assert.deepEqual(rows[0]?.carried, [earlier.id])
    if (ending === 'step') {
      await c.db.query('update bot_turns set outside = true where id = $1', [id])
      await c.db.query('insert into bot_steps (id, account_id, turn_id) values ($1, $2, $3)', [`step_${id}`, c.accountId, id])
      await c.db.query('insert into bot_step_entries (entry_id, step_id, account_id) values ($1, $2, $3)', [earlier.id, `step_${id}`, c.accountId])
    }
    await c.end(id, ending === 'failed' ? { state: 'failed', error: 'No room.' } : answered(ending === 'step' ? '' : 'All right.'))
    const line = await c.newest()
    assert.match(line?.text ?? '', text)
    assert.equal(await c.of(line?.id), isShared ? ONE : null, `${ending}, ${isShared ? 'one workspace' : 'two'}`)
  }
})

test('the line about a document left out stores the workspace the messages of its work share', async t => {
  const { ONE, TWO, db, handle, accountId, record, of, newest, platform } = await placing(t)
  for (const [place, expected] of [[ONE, ONE], [TWO, null]] as const) {
    const keys = [ONE, place].map((_, i) => `${place}:${i}`)
    for (const [i, workspace] of [ONE, place].entries()) {
      const id = await record({ key: keys[i] ?? '', kind: 'message', author: 'person', origin: 'own', channel: 'app', text: 'Cut the memo', content: { files: [] }, workspace, at: platform.clock.now() })
      await db.query("insert into bot_turns (id, account_id, channel, state, first_at, look_at, ended_at) values ($1, $2, 'app', 'done', $3, $3, $3)", [`turn_${id}`, accountId, platform.clock.now()])
      await db.query("insert into bot_steps (id, account_id, turn_id, state, changes) values ($1, $2, $3, 'taken', 'doc-gone')", [`step_${id}`, accountId, `turn_${id}`])
      await db.query('insert into bot_step_entries (entry_id, step_id, account_id) values ($1, $2, $3)', [id, `step_${id}`, accountId])
    }
    const { missing } = await handle.documentsForWork(accountId, keys, false)
    assert.ok(missing)
    await db.tx(tx => missing(tx, []))
    const line = await newest()
    assert.match(line?.text ?? '', /^I started the work without the document/)
    assert.equal(await of(line?.id), expected)
  }
})

test('the reply to a command and the line about a fact store the workspace of the message', async t => {
  const c = await placing(t)
  const { ONE } = c
  for (const text of ['/pause', 'Remember: always show me a draft first', '/now']) {
    const id = await c.write(text, { channel: 'app', workspace: ONE })
    await c.said()
    const reply = (await c.history()).find(entry => entry.author === 'legan' && entry.belongsTo === id)
    assert.ok(reply, text)
    assert.equal(await c.of(reply.id), ONE, text)
    c.at(1000)
  }
})

test('a corrected fact and its line store the workspace of the request', async t => {
  const c = await placing(t)
  await c.write('Remember: always show me a draft first', { channel: 'app' })
  const headers = { ...c.headers, 'content-type': 'application/json' }
  const { facts: [fact] } = (await (await c.app.request('/api/bot/facts', { headers })).json()) as { facts: { id: string }[] }
  assert.equal((await c.app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  c.at(1000)
  const corrected = await c.app.request(`/api/bot/facts/${fact?.id}/correct`, { method: 'POST', headers, body: JSON.stringify({ id: 'page-1000', text: 'Remember: never send without asking' }) })
  assert.equal(corrected.status, 201)
  const stored = await c.history()
  assert.deepEqual(await Promise.all(stored.map(({ id }) => c.of(id))), [null, null, c.accountId, c.accountId])
})
