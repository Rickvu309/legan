import assert from 'node:assert/strict'
import { test } from 'node:test'
import { membersFor } from './modules/identity/testing/members.ts'
import { twoAccounts } from './testing/addresses.ts'
import { whoIsTold } from './testing/twoPeople.ts'

const around = (id: string) => ({ path: `/bot/history?around=${id}` })

const { first: owner, second: member, fresh, platform, bot, records } = await twoAccounts()

test('an owner keeps the same access to a colleague’s documents, files and messages after the colleague leaves', async () => {
  await owner.ok('POST', '/auth/workspace', { name: 'Studio' })
  const members = membersFor(platform.db, owner.accountId)
  const reader = { workspace: owner.accountId, person: owner.accountId }
  const form = new FormData()
  form.set('file', new Blob(['Saffron notes'], { type: 'text/plain' }), 'notes.txt')
  const file = (await owner.ok<{ id: string }>('POST', '/files', form)).id
  const files = ['', '/text'].map(suffix => (id: string) => ({ path: `/files/${id}${suffix}` }))
  const message = await bot.record(platform.db, member.accountId, {
    key: fresh(), channel: 'app', kind: 'message', author: 'person', origin: 'own', itemId: null,
    text: 'Saffron message', content: { files: [] }, at: platform.clock.now(),
  })
  assert.match((await member.ask('GET', around(message))).text, /Saffron message/)
  const documents = [['personal', 'Only you'], ['limited', 'Restricted']] as const
  const ids = documents.map(([id]) => id)
  const versions = ['', '/1'].map(suffix => (id: string) => ({ path: `/documents/${id}/versions${suffix}` }))
  for (const [id, visibility] of documents) {
    const body = [{ id: 'b1', type: 'p', text: 'Saffron text' }]
    await owner.put('documents', id, { owner: member.accountId, visibility, title: 'Saffron', body })
    await owner.ok('POST', `/documents/${id}/save`, { requestId: fresh(), baseRev: 1, title: 'Saffron plan', body, newVersion: true })
  }
  await owner.put('documents', 'attachment', { owner: member.accountId, visibility: 'Only you', title: 'Notes', body: [{ id: 'b1', type: 'picture', file, alt: '', width: 20, height: 20 }] })
  const check = async (alone: boolean) => {
    assert.equal((await records.list(reader, 'documents', { ids })).length, alone ? 2 : 0)
    assert.equal((await records.known(reader, ids)).length, alone ? 2 : 0)
    const all = await records.everyId(reader, 'documents')
    for (const id of ids) {
      assert.equal(all.includes(id), alone)
      assert.equal(!!await records.get(reader, 'documents', id), alone)
      assert.equal((await records.past(reader, 'documents', id, ['title'])).length > 0, alone)
      if (alone) for (const ask of versions) assert.equal((await owner.ask('GET', ask(id))).status, 200)
      else assert.deepEqual(await whoIsTold([owner], id, versions), [])
    }
    if (alone) for (const ask of files) assert.match((await owner.ask('GET', ask(file))).text, /Saffron notes/)
    else assert.deepEqual(await whoIsTold([owner], file, files), [])
    assert.deepEqual(await whoIsTold([owner], message, [around]), [])
    for (const path of ['/bot/history', '/bot/export']) {
      const answer = await owner.ask('GET', { path })
      assert.equal(answer.status, 200)
      assert.doesNotMatch(answer.text, /Saffron message/)
    }
  }
  await check(true)
  await members.allowSeveral()
  await members.join(member.accountId, 'Member')
  await check(false)
  await members.leave(member.accountId)
  await check(false)
})
