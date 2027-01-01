import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Person } from './testing/addresses.ts'
import { standInComputer } from './testing/standInComputer.ts'
import { oneWorkspace, pickOf } from './testing/twoPeople.ts'

const place = await oneWorkspace()
const { owner, member, colleague, guest, records, fresh } = place
const desk = await standInComputer(place, owner, 'owner desk')
const pick = await pickOf(place, owner, desk)

const paragraph = (text: string) => [{ type: 'p', id: 'one', text }]
const allow = (who: Person, id: string, { allowed = true, requestId = fresh() } = {}) => who.ask('POST', { path: `/documents/${id}/web`, body: { requestId, allowed, seen: 0 } })
const giver = async (id: string) => (await records.get<string>(owner.accountId, 'documents', id))?.data?.['web'] as { by: string } | null | undefined
const seen = async (who: Person, id: string) => (await who.all('documents')).find(one => one.id === id)?.data['web'] ?? null
const outside = (id: string) => member.put('documents', id, { title: 'Brief', owner: member.accountId, body: paragraph('First'), visibility: 'Workspace', access: [owner, colleague].map(({ accountId }) => ({ person: accountId, role: 'Can edit' })), outside: true })

async function usesWeb(id: string): Promise<boolean | undefined> {
  const { run } = await owner.ok<{ run: { id: string } }>('POST', '/runs', { requestId: fresh(), sessionId: fresh(), message: 'Sum it up', documentId: id, pick })
  const spec = await desk.next(one => one.id === run.id)
  await desk.report(spec, { type: 'started' }, { type: 'done', text: 'Ready', files: [] })
  return spec.web
}

async function save(who: Person, id: string, text: string) {
  const { rev } = (await who.all('documents')).find(one => one.id === id) ?? {}
  const saved = await who.ok<{ status: string }>('POST', `/documents/${id}/save`, { requestId: fresh(), baseRev: rev, body: paragraph(text) })
  assert.equal(saved.status, 'saved')
}

test('the web permission of a document works for and shows to only the person who gave it', async () => {
  await outside('brief')
  const requestId = fresh()
  assert.equal((await allow(member, 'brief', { requestId })).status, 200)
  assert.equal((await giver('brief'))?.by, member.accountId)
  assert.ok(await seen(member, 'brief'))
  for (const who of [owner, colleague]) assert.equal(await seen(who, 'brief'), null, who.name)
  assert.equal(await usesWeb('brief'), false)

  assert.equal((await allow(owner, 'brief', { requestId })).status, 200)
  assert.equal((await giver('brief'))?.by, owner.accountId)
  assert.ok(await seen(owner, 'brief'))
  assert.equal(await seen(member, 'brief'), null)
  assert.equal(await usesWeb('brief'), true)

  const missing = await allow(guest, 'nowhere')
  const refused = await allow(guest, 'brief', { allowed: false })
  assert.deepEqual([refused.status, refused.text], [missing.status, missing.text])
  assert.equal((await giver('brief'))?.by, owner.accountId)
})

test('the web permission of a document stays through its giver’s saves and ends with a save by another person', async () => {
  await outside('shared')
  assert.equal((await allow(member, 'shared')).status, 200)
  await save(member, 'shared', 'Second')
  assert.equal((await giver('shared'))?.by, member.accountId)
  await save(colleague, 'shared', 'Third')
  assert.equal(await giver('shared'), null)
})
