import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Mutation, MutationResult } from './modules/workspace/index.ts'
import { twoAccounts } from './testing/addresses.ts'

type Data = Record<string, unknown>
type Writes = (mutations: readonly Mutation[]) => Promise<MutationResult[]>

const { records, person } = await twoAccounts()

const issue = (data: Data): Data => ({ title: 'Plan the visit', status: 'todo', team: null, project: null, parent: null, priority: 'none', assignee: null, creator: 'mv', labels: [], ...data })
const line = (who: string | null, data: Data = {}): Data => ({ issue: 'one', kind: 'comment', who, text: 'Ready', replies: [], ...data })

const WRITES: readonly (readonly [op: Mutation['op'], collection: string, id: string, data?: Data, more?: Partial<Mutation>])[] = [
  ['put', 'teams', 'quiet', { name: 'Quiet', access: 'invite', members: [], lead: null }],
  ['put', 'issues', 'one', issue({ team: 'quiet' })],
  ['put', 'issues', 'two', issue({ team: 'nowhere', project: 'nowhere', parent: 'nowhere', document: 'nowhere', assignee: 'nobody-here', creator: 'somebody' })],
  ['put', 'issues', 'import', issue({ importedPrivate: true })],
  ['patch', 'issues', 'one', { team: 'nowhere', assignee: 'mv' }],
  ['patch', 'issues', 'one', { team: null, title: 'Changed' }, { from: { team: 'quiet', title: 'Before' } }],
  ['patch', 'issues', 'one', { title: 'Changed' }, { baseRev: 9 }],
  ['patch', 'issues', 'import', { importedPrivate: false }],
  ['put', 'activity', 'own', line('mv')],
  ['put', 'activity', 'other', line('somebody', { replies: [{ id: 'first', who: 'legan', text: 'Done' }] })],
  ['put', 'activity', 'legan', line('legan')],
  ['patch', 'activity', 'other', { text: 'Not ready', replies: [], reactions: { '👍': ['somebody'] } }],
  ['patch', 'activity', 'legan', { text: 'Not ready', who: null }],
  ['delete', 'activity', 'legan'],
  ['delete', 'issues', 'two'],
  ['patch', 'issues', 'two', { title: 'Changed' }],
  ['delete', 'issues', 'two'],
  ['put', 'issues', 'two', issue({ team: 'quiet' })],
  ['patch', 'issues', 'nowhere', { title: 'Changed' }],
  ['delete', 'activity', 'nowhere'],
]

const mutations = (): Mutation[] => WRITES.map(([op, collection, id, data, more], at) => ({ mutationId: `write-${at}`, op, collection, id, ...(data && { data }), ...more }) as Mutation)

test('W3 the writes of a person alone in a workspace are answered and stored as without a rule for people', async () => {
  const [ruled, asked, plain] = [await person('ruled'), await person('asked'), await person('plain')]
  const told = async (who: typeof plain, writes: Writes) => {
    const answers: unknown[] = []
    for (const m of mutations()) answers.push(...await writes([m]))
    answers.push(...await writes(mutations()))
    const kept = [...await records.list(who.accountId, 'issues'), ...await records.list(who.accountId, 'activity')]
    return JSON.stringify([answers, kept], null, 1).replaceAll(who.accountId, '<account>').replace(/"seq": \d+/g, '"seq": 0')
  }
  const wanted = await told(plain, sent => records.mutate(plain.accountId, 'browser', sent))
  for (const word of ['applied', 'conflict', 'not_found', 'deleted', 'duplicate']) assert.ok(wanted.includes(`"${word}"`), word)
  assert.equal(await told(ruled, sent => records.mutate({ workspace: ruled.accountId, person: ruled.accountId }, 'browser', sent)), wanted)
  assert.equal(await told(asked, async sent => (await asked.ok<{ results: MutationResult[] }>('POST', '/sync/mutations', { mutations: sent })).results), wanted)
})

test('a person alone keeps web access under their account through edits', async () => {
  const who = await person('writer')
  await who.put('issues', 'one', issue({ outside: true }))
  await who.ok('POST', '/issues/one/web', { requestId: 'allow', allowed: true })
  await who.patch('issues', 'one', { description: 'Next' })
  const saved = await records.get(who.accountId, 'issues', 'one')
  assert.equal(saved?.data?.web?.by, who.accountId)
  await who.ok('POST', '/issues/one/web', { requestId: 'stop', allowed: false })
  assert.equal((await records.get(who.accountId, 'issues', 'one'))?.data?.web, null)
})
