import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId } from '../../platform/index.ts'
import { bench, joinedFactory } from './testing/router.ts'

type Bench = Awaited<ReturnType<typeof bench>>

const LOSSES = {
  'Factory is turned off for them': async (s: Bench, person: string) => assert.equal((await s.request('PATCH', '/api/members/' + person, { headers: s.person.headers, body: { factory: false } })).status, 200),
  'the project goes to a private team': async (s: Bench) => {
    const reader = { workspace: s.person.accountId, person: s.person.accountId }
    const [team] = await s.records.mutate<string>(reader, 'browser', [{ collection: 'teams', id: 'board', mutationId: 'board', op: 'put', data: { name: 'Board', access: 'private', members: [s.person.accountId] } }])
    const [moved] = await s.records.mutate<string>(reader, 'browser', [{ collection: 'projects', id: 'portal', mutationId: 'close', op: 'patch', data: { team: 'board' } }])
    assert.deepEqual([team?.status, moved?.status], ['applied', 'applied'])
  },
}

for (const [loss, lose] of Object.entries(LOSSES)) test(`a file that a running Factory chat made is open to the member who started it, until ${loss}`, async () => {
  const s = await bench()
  const person = await joinedFactory(s)
  const laptop = await s.computer('Laptop', undefined, undefined, person)
  const makes = async (factory: boolean): Promise<FileId> => {
    const { id } = await s.start({ startedBy: person, agent: 'claude', ...(factory && { factory: { record: null }, projectId: 'portal' }) })
    const spec = (await s.claim(laptop)).find(run => run.id === id)
    assert.ok(spec)
    const form = new FormData()
    form.set('leaseToken', spec.leaseToken)
    form.set('path', 'plan.md')
    form.set('file', new Blob([`Plan ${id}`]), 'plan.md')
    const sent = await s.app.request(`/api/runner/runs/${id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${laptop.token}` }, body: form })
    assert.equal(sent.status, 200)
    return (await sent.json() as { fileId: FileId }).fileId
  }
  const [inFactory, inChat] = [await makes(true), await makes(false)]
  const opens = async (who: typeof person) => {
    const open = await s.platform.db.tx(tx => s.files.openIn(tx, { workspace: s.person.accountId, person: who }, [inFactory, inChat]))
    return [open.has(inFactory), open.has(inChat)]
  }
  assert.deepEqual([await opens(person), await opens(s.person.accountId)], [[true, true], [false, false]])
  await lose(s, person)
  assert.deepEqual(await opens(person), [false, true])
})
