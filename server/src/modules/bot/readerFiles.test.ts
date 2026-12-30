import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { newId, type AccountId, type FileId } from '../../platform/index.ts'
import { identity, testSignIn, type IdentityHandle } from '../identity/index.ts'
import type { Reader } from '../workspace/index.ts'
import { conversationFiles, readerFiles } from './held.ts'
import { chat } from './testing/chat.ts'

type Membership = Awaited<ReturnType<IdentityHandle['membershipIn']>>
type Listed = string | { name: string; fileId?: string }

const reads = { role: 'Owner', sole: false, rightsRevision: '0' } as const
const cannot = { role: 'Guest', sole: false, rightsRevision: '0' } as const

async function example(t: TestContext) {
  const members = new Map<string, Membership>()
  const start = identity.start.bind(identity)
  let signedIn: IdentityHandle | undefined
  t.mock.method(identity, 'start', (...given: Parameters<typeof start>) => {
    const real = start(...given)
    signedIn = {
      ...real,
      async membershipIn(tx, who) {
        const member = members.get(who.workspace + ' ' + who.person)
        return member === undefined ? real.membershipIn(tx, who) : member
      },
    }
    return signedIn
  })
  const c = await chat(t)
  if (!signedIn) throw new Error('identity did not start')
  const service = signedIn
  const { app, db, files, handle, platform, records, accountId, headers } = c
  const other = await testSignIn(app, platform, 'lin@example.invalid')
  const own: Reader = { workspace: accountId, person: accountId }
  const workspaces = new Map<string, AccountId | null>()
  const opened = () => readerFiles({
    db, identity: service, records, files,
    workspaceOf: async (_tx, entries) => new Map(entries.map(id => [id, workspaces.get(id) ?? null])),
  })
  let n = 0
  const join = (reader: Reader, member: Membership) => void members.set(reader.workspace + ' ' + reader.person, member)
  const store = (account: AccountId, name: string) => files.put(account, { name, body: Buffer.from(name), source: 'upload' })
  const issue = async (account: AccountId, id: string, there = true) => {
    const [result] = await records.mutate(account, 'browser', [{
      mutationId: 'issue-' + ++n, collection: 'issues', id,
      ...(there ? { op: 'put' as const, data: { team: null, title: 'Plan', status: 'todo', priority: 'none', assignee: null, creator: null, labels: [] } } : { op: 'delete' as const }),
    }])
    assert.equal(result?.status, 'applied')
  }
  const send = (author: 'person' | 'legan', itemId: string | null, listed: Listed[]) => handle.record(db, accountId, {
    key: 'message-' + ++n, channel: 'app', kind: 'message', ...(author === 'person' ? { author, origin: 'own' as const } : { author, origin: 'legan' as const }),
    itemId, text: 'Plan', content: { files: listed as { name: string }[] }, at: platform.clock.now(),
  })
  const shown = async () => new Map((await c.history()).map(entry => [entry.id, entry.content['files']]))
  const ask = async (entry: string, file: string, as = headers) => Promise.all(['', '/text'].map(async suffix => {
    const res = await app.request('/api/bot/entries/' + entry + '/files/' + file + suffix, { headers: as })
    const { 'x-request-id': request = '', ...rest } = Object.fromEntries(res.headers)
    return { status: res.status, headers: rest, body: (await res.text()).replaceAll(request, 'request') }
  }))
  const opens = async (entry: string, file: string) => assert.deepEqual((await ask(entry, file)).map(({ status }) => status), [200, 200])
  const likeMissing = async (entry: string, file: string, as = headers) => {
    const nowhere = await ask(entry, newId('file'), as)
    assert.deepEqual(nowhere.map(({ status }) => status), [404, 404])
    assert.deepEqual(await ask(entry, file, as), nowhere)
  }
  return { ...c, other, own, opened, workspaces, service, join, store, issue, send, shown, opens, likeMissing }
}

const link = ({ id, name }: { id: FileId; name: string }) => ({ name, fileId: id })

test('a file in an answer opens while the reader may read its issue, and again when they may once more', async t => {
  const c = await example(t)
  c.join(c.own, reads)
  await c.issue(c.accountId, 'ISS-1')
  const file = await c.store(c.accountId, 'plan.txt')
  const answer = await c.send('legan', 'ISS-1', [link(file)])
  const sent = await c.send('person', null, [link(file)])
  const stored = async () => ({
    entries: (await c.db.query('select * from bot_entries order by id')).rows,
    issue: await c.records.get(c.accountId, 'issues', 'ISS-1'),
    file: await c.files.meta(c.accountId, file.id),
  })
  await c.opens(answer, file.id)
  await c.opens(sent, file.id)
  const before = await stored()
  assert.deepEqual((await c.shown()).get(answer), [link(file)])
  c.join(c.own, cannot)
  await c.likeMissing(answer, file.id)
  await c.opens(sent, file.id)
  assert.deepEqual((await c.shown()).get(answer), [{ name: file.name }])
  assert.deepEqual((await c.shown()).get(sent), [link(file)])
  assert.deepEqual(await stored(), before)
  c.join(c.own, reads)
  await c.opens(answer, file.id)
  assert.deepEqual((await c.shown()).get(answer), [link(file)])
})

test('a file opens only from an entry that lists it', async t => {
  const c = await example(t)
  c.join(c.own, reads)
  const [plan, notes] = [await c.store(c.accountId, 'plan.txt'), await c.store(c.accountId, 'notes.txt')]
  const first = await c.send('person', null, [link(plan)])
  const second = await c.send('legan', null, [link(notes)])
  await c.opens(first, plan.id)
  await c.opens(second, notes.id)
  await c.likeMissing(first, notes.id)
  await c.likeMissing(second, plan.id)
})

test('an entry opens its files for its own person only', async t => {
  const c = await example(t)
  const second: Reader = { workspace: c.accountId, person: c.other.accountId }
  c.join(c.own, reads)
  c.join(second, reads)
  await c.issue(c.accountId, 'ISS-1')
  const file = await c.store(c.accountId, 'plan.txt')
  const entries = [await c.send('legan', 'ISS-1', [link(file)]), await c.send('person', null, [link(file)])]
  assert.deepEqual((await c.records.list(second, 'issues')).map(({ id }) => id), ['ISS-1'])
  const files = c.opened()
  for (const entry of entries) {
    for (const place of [null, c.accountId]) {
      c.workspaces.set(entry, place)
      assert.equal(await files.allows(c.own, entry, file.id), true)
      assert.equal(await files.allows(second, entry, file.id), false)
    }
    await c.likeMissing(entry, file.id, c.other.headers)
  }
  const page = await c.history()
  assert.deepEqual((await files.visible(second, page)).map(entry => entry.content['files']), [[{ name: file.name }], [{ name: file.name }]])
})

test('the same issue id in two workspaces keeps their files apart', async t => {
  const c = await example(t)
  const there: Reader = { workspace: c.other.accountId, person: c.accountId }
  c.join(c.own, reads)
  c.join(there, reads)
  await c.issue(c.accountId, 'ISS-1')
  await c.issue(c.other.accountId, 'ISS-1')
  const [here, away] = [await c.store(c.accountId, 'plan.txt'), await c.store(c.other.accountId, 'plan.txt')]
  const answer = await c.send('legan', 'ISS-1', [link(here), link(away)])
  await c.opens(answer, here.id)
  await c.likeMissing(answer, away.id)
  assert.deepEqual((await c.shown()).get(answer), [link(here), { name: away.name }])
  const files = c.opened()
  assert.equal(await files.allows(there, answer, away.id), true)
  assert.equal(await files.allows(there, answer, here.id), false)
})

test('an entry with a workspace opens its files in that workspace', async t => {
  const c = await example(t)
  const file = await c.store(c.accountId, 'plan.txt')
  const entry = await c.send('person', null, [link(file)])
  const files = c.opened()
  for (const member of [{ ...reads, sole: true }, reads, cannot]) {
    c.join(c.own, member)
    for (const [place, open] of [[null, true], [c.accountId, true], [c.other.accountId, false]] as const) {
      c.workspaces.set(entry, place)
      assert.equal(await files.allows(c.own, entry, file.id), open)
      const [seen] = await files.visible(c.own, await c.history())
      assert.deepEqual(seen?.content['files'], [open ? link(file) : { name: file.name }])
    }
  }
  c.workspaces.clear()
  c.join(c.own, null)
  assert.equal(await files.allows(c.own, entry, file.id), false)
  const unplaced = readerFiles({ db: c.db, identity: c.service, records: c.records, files: c.files, workspaceOf: async () => new Map() })
  c.join(c.own, reads)
  assert.equal(await unplaced.allows(c.own, entry, file.id), false)
})

test('an entry whose workspace is erased opens no file', async t => {
  const c = await example(t)
  const file = await c.store(c.accountId, 'plan.txt')
  const entry = await c.send('person', null, [link(file)])
  const files = c.opened()
  for (const member of [{ ...reads, sole: true }, reads]) {
    c.join(c.own, member)
    assert.equal(await files.allows(c.own, entry, file.id), true)
    await c.opens(entry, file.id)
  }
  await c.db.query("update bot_entries set workspace_id = 'erased' where id = $1", [entry])
  for (const member of [{ ...reads, sole: true }, reads]) {
    c.join(c.own, member)
    assert.equal(await files.allows(c.own, entry, file.id), false)
    await c.likeMissing(entry, file.id)
    assert.deepEqual((await c.shown()).get(entry), [{ name: file.name }])
  }
})

test('the only owner of a workspace gets the same answers as before', async t => {
  const c = await example(t)
  await c.issue(c.accountId, 'ISS-1')
  await c.issue(c.accountId, 'ISS-2')
  const [one, two, three, four] = await Promise.all(['one', 'two', 'three', 'four'].map(name => c.store(c.accountId, name + '.txt')))
  const away = await c.store(c.other.accountId, 'away.txt')
  assert.ok(one && two && three && four)
  const nowhere = { name: 'gone.txt', fileId: newId('file') }
  await c.send('legan', 'ISS-1', [link(one), link(two)])
  await c.send('legan', 'ISS-2', [link(two), link(three), 'old.txt', { name: 'bare.txt' }])
  await c.send('legan', 'ISS-3', [link(four), link(one)])
  await c.send('person', 'ISS-2', [link(three)])
  await c.send('legan', null, [link(away), nowhere])
  await c.send('person', null, [])
  await c.issue(c.accountId, 'ISS-2', false)
  const odd = await c.send('person', null, [])
  await c.db.query("update bot_entries set content = jsonb_build_object('files', jsonb_build_object('fileId', $2::text)) where id = $1", [odd, four.id])
  const before = conversationFiles(c.db, c.records)
  const files = c.opened()
  const entries = await c.history()
  assert.equal(entries.length, 7)
  assert.deepEqual(await files.visible(c.own, entries), await before.visible(c.accountId, entries))
  const seen = new Set<boolean>()
  const asked: string[] = [one.id, two.id, three.id, four.id, away.id, nowhere.fileId, '', 'missing']
  for (const { id } of entries) {
    for (const file of asked) {
      const answer = await before.allows(c.accountId, id, file)
      assert.equal(await files.allows(c.own, id, file), answer, id + ' ' + file)
      seen.add(answer)
    }
  }
  assert.deepEqual(seen, new Set([true, false]))
})

test('a page reads its files once, in the transaction of the membership', async t => {
  const c = await example(t)
  c.join(c.own, reads)
  await c.send('person', null, [])
  const files = c.opened()
  const transactions = t.mock.method(c.db, 'tx')
  const plain = await c.history()
  transactions.mock.resetCalls()
  assert.deepEqual(await files.visible(c.own, plain), plain)
  assert.equal(transactions.mock.callCount(), 0)
  for (const id of ['ISS-1', 'ISS-2', 'ISS-3']) {
    await c.issue(c.accountId, id)
    await c.send('legan', id, [link(await c.store(c.accountId, id + '.txt'))])
  }
  const page = await c.history()
  const issues = t.mock.method(c.records, 'list')
  const present = t.mock.method(c.files, 'present')
  const members = t.mock.method(c.service, 'membershipIn')
  const watched = c.opened()
  transactions.mock.resetCalls()
  assert.deepEqual(await watched.visible(c.own, page), page)
  assert.deepEqual([transactions, issues, present].map(spy => spy.mock.callCount()), [1, 1, 1])
  const [current] = members.mock.calls[0]?.arguments ?? []
  assert.ok(current)
  assert.ok(members.mock.calls.every(call => call.arguments[0] === current))
  assert.equal(present.mock.calls[0]?.arguments[0], current)
  assert.equal(issues.mock.calls[0]?.arguments[2]?.tx, current)
})
