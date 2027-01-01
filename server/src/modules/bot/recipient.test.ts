import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { newId } from '../../platform/index.ts'
import { markRun } from '../runs/testing/chosen.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { chat, CLAUDE } from './testing/chat.ts'
import { findMessages } from './tools.ts'

const AGAIN = 'All right, I’ll try again.'
const NEWER = 'There is newer work on this already, so nothing has changed.'
const signIn = (letter: string) => [{ agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: letter.repeat(64), mark: letter.repeat(64), expiresAt: null }]

async function notice(t: TestContext, router: boolean, { question = false, byOther = false, toOther = false, old = false, channel = 'telegram' } = {}) {
  const c = await chat(t, { router })
  const { accountId, db, platform, headers } = c
  const { accountId: other } = await testSignIn(c.app, platform, 'binh@example.test')
  const post = { method: 'POST', headers: { ...headers, 'content-type': 'application/json' } }
  assert.equal((await c.app.request('/api/auth/workspace', { ...post, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const members = membersFor(db, accountId)
  await members.allowSeveral()
  await members.join(other, 'Member')
  const mine = await c.computer('Desk', [CLAUDE], '9.0.0', 'Linux', accountId, signIn('a'))
  const theirs = await c.computer('Laptop', [CLAUDE], '9.0.0', 'Linux', other, signIn('b'))
  c.handle.connect({ reach: async () => ({ [channel]: { name: channel, chats: true, connected: true, linkedAt: platform.clock.now(), carriesNotices: true } }) })
  const created = await c.records.mutate<string>(accountId, 'browser', [
    { mutationId: 'team', collection: 'teams', id: 'all', op: 'put', data: { name: 'All', access: 'open', members: [] } },
    { mutationId: 'typed', collection: 'issues', id: 'ABC-12', op: 'put', data: { title: 'Client memo', status: 'todo', team: 'all', project: null, priority: 'none', assignee: null, creator: null, labels: [] } },
  ])
  assert.deepEqual(created.map(result => result.status), ['applied', 'applied'])
  await c.app.request('/api/bot/notices', { ...post, method: 'PATCH', body: JSON.stringify({ zone: 'UTC' }) })
  await c.handle.lookAtNotices()
  c.at(1000)
  const computer = byOther ? theirs : mine
  const run = await c.runs.start(accountId, { sessionId: 'memo', issueId: 'ABC-12', message: 'Compare the dates', agent: 'claude', startedBy: byOther ? other : accountId })
  const [spec] = await computer.poll()
  assert.ok(spec)
  c.at(1000)
  assert.equal(await computer.report(spec, [{ type: 'started' }, question ? { type: 'question', text: 'Which dates?' } : { type: 'failed', error: 'The disk is full.' }]), 200)
  await platform.outbox.drain()
  c.at(30_000)
  await c.handle.lookAtNotices()
  const [entry] = (await db.query<{ id: string; key: string; recipient: string; text: string }>("select id, key, content->>'to' as recipient, text from bot_entries where kind = 'notice'")).rows
  assert.ok(entry)
  const { id } = entry
  if (toOther) await db.query("update bot_entries set content = jsonb_set(content, '{to}', to_jsonb($2::text)) where id = $1", [id, other])
  if (old) await db.query("update bot_entries set content = content - 'to' where id = $1", [id])
  await platform.outbox.drain()
  const sent = c.spoken.find(one => one.notice)
  assert.ok(sent)
  const app = async () => ((await (await c.app.request(`/api/bot/notices/${id}/again`, { ...post, body: JSON.stringify({ startedBy: other }) })).json()) as { said: string }).said
  async function external() {
    if (channel === 'email') {
      assert.ok(sent?.again)
      const url = new URL(await sent.again())
      return async () => {
        const response = await c.app.request(`${url.pathname}${url.search}&startedBy=${accountId}`, { method: 'POST' })
        return (await response.text()).match(/<h1>(.*?)<\/h1>/)?.[1]
      }
    }
    const button = (await sent?.buttons?.())?.find(one => one.label === 'Try again')
    assert.ok(button)
    const [{ ref }] = (await db.query<{ ref: string }>('select refs[1] as ref from bot_entries where id = $1', [id])).rows as [{ ref: string }]
    const press = (data: string) => c.handle.press(accountId, { data, channel, ref })
    assert.equal(await press(`${button.data}.${accountId}`), 'This button no longer works.')
    return () => press(button.data)
  }
  return { ...c, other, mine, theirs, run, entry, sent, appPress: app, external, post }
}

for (const router of [true, false]) {
  const rule = router ? 'the rule on' : 'ROUTER=off'
  for (const way of ['email', 'telegram', 'Legan']) {
    test(`${rule}: “Try again” in ${way === 'telegram' ? 'Telegram' : way} starts work once, on the computer of the person it is for`, async t => {
      const inside = way === 'Legan'
      const c = await notice(t, router, { byOther: inside, toOther: true, channel: inside ? 'telegram' : way })
      const outside = await c.external()
      const press = inside ? c.appPress : outside
      assert.equal(await press(), AGAIN)
      assert.equal(await press(), NEWER)
      if (!inside) assert.equal(await c.appPress(), NEWER)
      assert.deepEqual(await (inside ? c.theirs : c.mine).poll(), [])
      const [spec] = await (inside ? c.mine : c.theirs).poll()
      assert.ok(spec)
      if (router) assert.equal(spec.signIn?.mark, (inside ? 'a' : 'b').repeat(64))
      const repeated = await c.runs.rerun(c.accountId, c.run.id, { requestId: `tap:${c.entry.id}`, startedBy: inside ? c.accountId : c.other, unlessMoved: true })
      assert.equal(repeated.id, spec.id)
      const retry = await c.runs.get(c.accountId, spec.id)
      assert.ok(retry)
      assert.notEqual(retry.sessionId, c.run.sessionId)
    })
  }

  test(`${rule}: a second press, by another person, hears that newer work has started`, async t => {
    const c = await notice(t, router, { toOther: true })
    const press = await c.external()
    const rerun = c.runs.rerun
    let second
    c.runs.rerun = async (...args) => {
      c.runs.rerun = rerun
      const first = await rerun(...args)
      second = await c.appPress()
      return first
    }
    assert.equal(await press(), AGAIN)
    assert.equal(second, NEWER)
    const [spec] = await c.theirs.poll()
    assert.ok(spec)
    assert.deepEqual(await c.mine.poll(), [])
  })
}

for (const question of [true, false]) {
  for (const byOther of [true, false]) {
    test(`a notice about ${question ? 'a question' : 'failed work'} tells ${byOther ? 'another reader' : 'the starter'} what a reply can do`, async t => {
      const c = await notice(t, true, { question, byOther })
      const hint = question ? (byOther ? ' This waits for an answer from the person who started the work.' : ' Reply here with your answer.') : byOther ? '' : ' Reply to try again.'
      assert.equal(c.sent.text, `Legan: ${c.entry.text}${hint}`)
      assert.equal(c.entry.recipient, c.accountId)
    })
  }
}

test('an earlier notice still starts the same work once for the workspace account', async t => {
  const c = await notice(t, true, { old: true })
  const press = await c.external()
  assert.equal(await press(), AGAIN)
  assert.equal(await press(), NEWER)
  const [spec] = await c.mine.poll()
  assert.ok(spec)
  const same = await c.runs.rerun(c.accountId, c.run.id, { startedBy: c.accountId, requestId: `tap:${c.entry.id}`, unlessMoved: true })
  assert.deepEqual([same.id, same.sessionId], [spec.id, c.run.sessionId])
})

for (const channel of ['email', 'telegram']) {
  test(`a notice’s recipient stays with the notice (${channel === 'telegram' ? 'Telegram' : channel})`, async t => {
    const c = await notice(t, true, { toOther: true, channel })
    const hidden = (value: unknown) => assert.equal(JSON.stringify(value).includes(c.other), false)
    hidden(c.sent)
    const read = await findMessages(c.db, { id: newId('turn'), account_id: c.accountId, zone: null }, 'memo', c.platform.clock.now(), { closedParts: async () => () => false, unknownOrigin: 'unknown' })
    assert.match(read.text, /No earlier message/)
    hidden(read)
    await c.write('What happened to my memo?', { channel: 'app' })
    c.at(1000)
    const next = await c.next()
    assert.ok(next)
    hidden(next.prompt)
    hidden(await (await c.app.request('/api/bot/export', { headers: c.headers })).text())
    hidden(await c.history())
    const res = await c.app.request('/api/bot/search', { ...c.post, body: JSON.stringify({ words: c.other }) })
    assert.deepEqual(((await res.json()) as { hits: unknown[] }).hits, [])
  })
}

for (const next of ['failed', 'active', 'done', 'owner', 'implicit owner', 'colleague alone', 'recipient', 'shared session']) {
  test(`a retry link follows the recipient's latest attempt and later progress on the issue (${next})`, async t => {
    const recipient = next === 'recipient'
    const c = await notice(t, false, { byOther: recipient || next === 'colleague alone', toOther: recipient, old: next === 'implicit owner' || next === 'colleague alone', channel: 'email' })
    const link = () => c.handle.retryLink(c.accountId, 'ABC-12', c.entry.key)
    if (next === 'implicit owner') await markRun(c.db, c.run.id, { startedBy: null })
    if (next === 'colleague alone') return assert.equal(await link(), null)
    c.at(1000)
    const own = next === 'owner' || recipient || next === 'shared session'
    const computer = own ? c.mine : c.theirs
    const later = await c.runs.start(c.accountId, { sessionId: next === 'shared session' ? c.run.sessionId : 'later', issueId: 'ABC-12', message: 'Check the figures', agent: 'claude', startedBy: own ? c.accountId : c.other })
    const [spec] = await computer.poll()
    assert.ok(spec)
    if (next !== 'active') assert.equal(await computer.report(spec, [{ type: 'started' }, next === 'done' ? { type: 'done', text: 'Done.', files: [] } : { type: 'failed', error: 'No space.' }]), 200)
    if (next === 'shared session') await markRun(c.db, later.id, { startedBy: c.other })
    const url = await link()
    if (['active', 'done', 'owner'].includes(next)) return assert.equal(url, null)
    assert.ok(url)
    const { pathname, search } = new URL(url)
    const response = await c.app.request(pathname + search, { method: 'POST' })
    if (next === 'shared session') return assert.deepEqual(await c.mine.poll(), [])
    assert.match(await response.text(), /I’ll try again/)
    assert.equal((await (recipient ? c.theirs : c.mine).poll()).length, 1)
  })
}
