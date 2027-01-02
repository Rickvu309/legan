import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import rules from './delegateRules.json' with { type: 'json' }
import { workspace } from './index.ts'

const AGENT = { id: 'grant-helper', name: 'Helper' }
const { app, platform } = await testApp([identity, workspace], { start: new Date(rules.now) })
after(() => platform.close())
const people = identity.start(platform, () => assert.fail('identity uses no other module'))
const records = workspace.start(platform, <H extends object>() => people as unknown as H)

for (const { name, was, before, record, lines } of rules.cases) {
  test(`the server gives Legan the issue of the shared table for an agent: ${name}`, async () => {
    const { accountId: place } = await testSignIn(app, platform)
    const reader = { workspace: place, person: place }
    const stood = { ...rules.issue, ...was }
    const puts = [
      { mutationId: 'team', collection: 'teams', id: 'crew', op: 'put' as const, data: { id: 'crew', name: 'Crew', key: 'CREW', access: 'open', members: ['mv'] } },
      ...['mv', 'ann'].map(id => ({ mutationId: id, collection: 'people', id, op: 'put' as const, data: { id, name: id } })),
      { mutationId: 'issue', collection: 'issues', id: stood.id, op: 'put' as const, data: stood },
      ...(before ? [{ mutationId: 'line', collection: 'activity', id: 'line-before', op: 'put' as const, data: { issue: stood.id, kind: 'session', who: 'legan', session: before, at: '2026-06-14T12:00:00.000Z' } }] : []),
    ]
    assert.ok((await records.mutate<string>(place, 'browser', puts)).every(({ status }) => status === 'applied'))
    const issueNow = async () => (await records.get<string>(place, 'issues', stood.id))!
    const first = await issueNow()
    let n = 0
    const result = await platform.db.tx(tx => records.forAgents.delegateIssue(tx, reader, AGENT, { key: 'give', issue: stood.id, session: rules.session, newLine: async () => `line-${n++}` }))
    const now = await issueNow()
    const { changedAt: _, ...data } = now.data as Record<string, unknown>
    const { changedAt: _before, ...earlier } = first.data as Record<string, unknown>
    assert.deepEqual(data, { ...earlier, ...record })
    const isChanged = Object.keys(record).length > 0
    assert.equal(now.rev, first.rev + (isChanged ? 1 : 0))
    assert.equal(result?.status === 'applied' ? result.record.rev : null, isChanged ? now.rev : null)
    const said = (await records.list<string>(place, 'activity')).filter(({ id }) => id !== 'line-before').toSorted((a, b) => a.id.localeCompare(b.id)).map(row => row.data)
    assert.deepEqual(said, lines.map((line, at) => ({ issue: stood.id, who: line.kind === 'event' ? 'mv' : 'legan', at: new Date(Date.parse(rules.now) + at).toISOString(), agent: AGENT, ...line })))
  })
}
