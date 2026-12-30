import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn, type TestSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace } from '../workspace/index.ts'
import { files } from './index.ts'

async function shared(t: TestContext) {
  const homes = new Map<AccountId, AccountId>()
  const joined: Module = {
    name: 'joined',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      const handle = use(identity)
      const { requireReader } = handle
      handle.requireReader = async c => {
        const { workspace: own, person } = await requireReader(c)
        return { workspace: homes.get(person) ?? own, person }
      }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, joined])
  t.after(() => platform.close())
  const [owner, member, colleague, stranger] = [await testSignIn(app, platform), await testSignIn(app, platform), await testSignIn(app, platform), await testSignIn(app, platform)]
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers: owner.headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const members = membersFor(platform.db, owner.accountId)
  await members.allowSeveral()
  for (const { accountId } of [member, colleague]) {
    await members.join(accountId, 'Member')
    homes.set(accountId, owner.accountId)
  }
  const send = async ({ headers: { 'content-type': _type, ...headers } }: TestSignIn, words: string, key: string) => {
    const form = new FormData()
    form.set('file', new Blob([words], { type: 'text/plain' }), `${words}.txt`)
    const sent = await app.request('/api/files', { method: 'POST', headers: { ...headers, 'idempotency-key': key }, body: form })
    assert.ok(sent.status < 300, await sent.clone().text())
    return ((await sent.json()) as { id: string }).id
  }
  const reads = async (who: TestSignIn, path: string) => {
    const answer = await app.request(`/api/files/${path}`, { headers: who.headers })
    return { status: answer.status, text: await answer.text() }
  }
  return { owner, member, colleague, stranger, send, reads }
}

test('a file that is on nothing yet is read at its address by who sent it, and is answered to others like one that is not there', async t => {
  const { owner, member, colleague, stranger, send, reads } = await shared(t)
  const id = await send(member, 'Whitby', 'one')
  assert.deepEqual(await reads(member, id), { status: 200, text: 'Whitby' })
  assert.match((await reads(member, `${id}/text`)).text, /Whitby/)
  const nowhere = id.slice(0, -4) + '0000'
  for (const who of [owner, colleague, stranger]) for (const part of ['', '/text']) {
    const answer = await reads(who, id + part)
    assert.equal(answer.status, 404)
    assert.deepEqual(answer, await reads(who, nowhere + part))
  }
})

test('a file sent under the key of another person’s file is a file of its own', async t => {
  const { member, colleague, send, reads } = await shared(t)
  const theirs = await send(member, 'Whitby', 'same')
  assert.equal(await send(member, 'Whitby', 'same'), theirs)
  const own = await send(colleague, 'Yarrow', 'same')
  assert.notEqual(own, theirs)
  assert.equal(await send(colleague, 'Yarrow', 'same'), own)
  assert.deepEqual([(await reads(colleague, own)).text, (await reads(colleague, theirs)).status, (await reads(member, own)).status], ['Yarrow', 404, 404])
})
