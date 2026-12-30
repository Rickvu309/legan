import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { Mutation } from '../workspace/index.ts'
import { BODY, outsideSetup, p, SLIDES } from './testing/documents.ts'

const agent = { id: 'grant-1', name: 'Claude' }

test('words an agent writes in a document mark it as text from outside, a move does not, and the web permission ends', async () => {
  const s = await outsideSetup()
  const write = async (id: string, op: 'put' | 'patch', data: object, by?: typeof agent) => {
    const rev = (await s.records.get<string>(s.accountId, 'documents', id))?.rev ?? 0
    const change = { mutationId: randomUUID(), collection: 'documents', id, op, baseRev: rev, data } as Mutation
    const [answer] = await s.records.mutate(s.accountId, 'browser', [change], by ? { agent: by } : {})
    assert.equal(answer?.status, 'applied')
    return (await s.records.get<string>(s.accountId, 'documents', id))?.data ?? {}
  }
  const changes: readonly (readonly [data: object, isOutside: boolean])[] = [
    [{ title: 'Other' }, true], [{ body: [p('b1', 'Other words')] }, true], [{ slides: SLIDES }, true],
    [{ title: 'Mine' }, false], [{ project: null }, false], [{ starred: true }, false],
  ]
  for (const [index, [data, isOutside]] of changes.entries()) {
    await write(`doc-${index}`, 'put', { title: 'Mine', body: BODY })
    assert.equal((await write(`doc-${index}`, 'patch', data, agent))['outside'], isOutside || undefined, JSON.stringify(data))
  }
  assert.equal((await write('made', 'put', { title: 'Mine', body: BODY }, agent))['outside'], true)
  await s.records.mutate(s.accountId, 'server:documents', [{ mutationId: `documents:${randomUUID()}`, collection: 'documents', id: 'made', op: 'patch', data: { web: { by: s.accountId, at: 'now' } } }])
  assert.ok((await write('made', 'patch', { starred: true }, agent))['web'])
  assert.equal((await write('made', 'patch', { title: 'Newer' }, agent))['web'], null)
})
