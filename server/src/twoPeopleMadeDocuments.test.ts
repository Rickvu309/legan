import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Person } from './testing/addresses.ts'
import { standInComputer } from './testing/standInComputer.ts'
import { eachFinds, oneWorkspace, waitsFor, whoFinds } from './testing/twoPeople.ts'

type Data = Record<string, unknown>

const place = await oneWorkspace()
const { platform, fresh, owner, admin, member, colleague, guest, stranger } = place
const everyone = [owner, admin, member, colleague, guest]
const source = 'source'
const readsDocuments = async (who: Person) => JSON.stringify(await who.all('documents'))
const issue = (data: Data) => ({ title: 'Record of the call', status: 'todo', team: null, project: null, priority: 'none', assignee: null, creator: null, labels: [], ...data })

await owner.put('teams', 'open', { id: 'open', name: 'Studio', access: 'open', members: [owner.accountId] })
await owner.put('teams', 'closed', { id: 'closed', name: 'Quiet', access: 'invite', members: [member.accountId, admin.accountId] })
await member.put('projects', 'launch', { id: 'launch', name: 'Launch', team: 'closed', members: [member.accountId] })
await member.put('issues', 'nobody', issue({}))
await member.put('issues', 'mine', issue({ creator: member.accountId }))
await member.put('issues', 'in-open-team', issue({ creator: member.accountId, team: 'open' }))
await member.put('documents', source, { owner: member.accountId, title: 'Notes', body: [{ id: 'b1', type: 'p', text: 'Alverstone' }], visibility: 'Restricted', access: [{ person: colleague.accountId, role: 'Can view' }] })

const desk = await standInComputer(place, member, 'member desk')

const MADE: ReadonlyArray<readonly [word: string, where: string, asked: Data]> = [
  ['Bembridge', 'in a conversation', {}],
  ['Chale', 'for an issue that names nobody', { issueId: 'nobody' }],
  ['Freshwater', 'for an issue of the person who asked', { issueId: 'mine' }],
  ['Godshill', 'for an issue of that person in an open team', { issueId: 'in-open-team' }],
  ['Niton', 'in a project of a closed team', { projectId: 'launch' }],
]

async function make(word: string, asked: Data): Promise<string> {
  const { run } = await member.ok<{ run: { id: string } }>('POST', '/runs', { requestId: fresh(), sessionId: fresh(), message: 'Write the record', agent: 'claude', model: 'haiku', machineId: desk.machineId, sources: [source], tool: { id: 'meeting-record' }, ...asked })
  const spec = await desk.next(({ id }) => id === run.id)
  await desk.report(spec, { type: 'started' })
  const files = [await desk.upload(spec, 'report.md', `# Record\n\n${word}.\n`), await desk.upload(spec, 'checks.json', JSON.stringify({ checks: [], issues: [] }))]
  await desk.report(spec, { type: 'done', text: 'Written.', files })
  return `doc-${run.id}`
}

test('a document made from another one is read by the person who asked, and by nobody who may not read that one', async t => {
  assert.deepEqual(await whoFinds([...everyone, stranger], ['Alverstone'], readsDocuments), eachFinds([member, colleague], ['Alverstone']))
  const names = new Map(everyone.map(({ accountId, name }) => [accountId as string, name]))
  for (const [word, where, asked] of MADE) {
    const { rows: [stored] } = await platform.db.query<{ data: Data }>("select data from workspace_records where account_id = $1 and collection = 'documents' and id = $2 and not deleted", [owner.accountId, await make(word, asked)])
    assert.ok(stored && JSON.stringify(stored.data).includes(word), where)
    const { owner: holder, createdBy, visibility, team, project, access } = stored.data
    const found = (await whoFinds([...everyone, stranger], [word], readsDocuments)).map(one => one.split(':')[0])
    t.diagnostic(`${where}: ${JSON.stringify({ owner: names.get(String(holder)) ?? holder, createdBy, visibility, team, project, access })}, read by ${found.join(', ') || 'nobody'}`)
  }
  const { rows: starters } = await platform.db.query<{ started_by: string }>('select distinct started_by from runs_runs')
  t.diagnostic(`the work was started by ${starters.map(({ started_by }) => names.get(started_by) ?? started_by).join(', ')}`)
  const words = MADE.map(([word]) => word)
  assert.deepEqual(await whoFinds([stranger], words, readsDocuments), [])
  await waitsFor(t, '4c', async () => assert.deepEqual((await whoFinds([owner, admin, member, guest], words, readsDocuments)).toSorted(), eachFinds([member], words).toSorted()))
})
