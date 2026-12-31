import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import type { MutationResult, RefusalReason } from './index.ts'
import { LIMITS } from './limits.ts'
import { writers } from './testing/writers.ts'

type Data = Record<string, unknown>
type Setup = Awaited<ReturnType<typeof setup>>
type Change = Parameters<Setup['mutations']>[0][number]
type Guard = { who?: 'owner' | 'member'; before?: (s: Setup) => Change[]; sends: (s: Setup) => Change[]; answers: string[] }

const agent = { id: 'grant-1', name: 'Claude' }
const EMPTY_LEVELS = (): Data => Array.from({ length: LIMITS.recordLevels + 1 }).reduce<Data>(inner => ({ inner }), {})
const issue = (more: Data = {}): Data => ({ title: 'Plan the visit', description: '', status: 'todo', team: null, project: null, ...more })
const said = (s: Setup, more: Data = {}): Data => ({ issue: 'i-1', kind: 'comment', who: s.member, text: 'Ready', at: '2026-12-30T10:00:00.000Z', replies: [], attach: [], ...more })
const team = (key: string, members: string[]): Data => ({ id: key, name: key, key, access: 'open', members, lead: null })

const GUARDS: Record<RefusalReason, Guard> & Record<string, Guard> = {
  invalid_mutation: { sends: () => [['move' as 'put', 'issues', 'i-1', issue()]], answers: ['invalid_mutation'] },
  invalid_collection: { who: 'owner', sends: () => [['put', 'Not a name', 'n-1', {}]], answers: ['invalid_collection'] },
  invalid_id: { sends: () => [['put', 'issues', ' i-1', issue()]], answers: ['invalid_id'] },
  too_deep: { sends: () => [['put', 'issues', 'i-1', issue(EMPTY_LEVELS())]], answers: ['too_deep'] },
  too_large: { sends: () => [['put', 'issues', 'i-1', issue({ description: 'x'.repeat(LIMITS.recordBytes) })]], answers: ['too_large'] },
  not_found: { sends: () => [['patch', 'issues', 'i-1', { title: 'Changed' }]], answers: ['not_found'] },
  deleted: {
    who: 'owner', before: () => [['put', 'auditLog', 'a-1', { event: 'Made' }], ['delete', 'auditLog', 'a-1']],
    sends: () => [['patch', 'auditLog', 'a-1', { event: 'Changed' }]], answers: ['deleted'],
  },
  server_owned: { sends: s => [['put', 'issues', 'i-1', issue({ web: { by: s.member, at: 'now' } })], ['put', 'issues', 'i-2', issue({ outside: false })]], answers: ['server_owned', 'server_owned'] },
  switched_off: { who: 'owner', sends: () => [['put', 'closedNotes', 'n-1', { text: 'Ready' }]], answers: ['switched_off'] },
  taken_out: {
    who: 'owner', before: s => [['put', 'teams', 't-1', team('OPS', [s.owner, s.member])], ['put', 'projects', 'p-1', { name: 'Launch', team: 't-1', members: [s.owner, s.member] }], ['patch', 'projects', 'p-1', { members: [s.owner] }]],
    sends: s => [['patch', 'projects', 'p-1', { members: [s.owner, s.member] }]], answers: ['taken_out'],
  },
  forbidden: { before: () => [['put', 'issues', 'i-1', issue()]], sends: s => [['put', 'activity', 'c-1', said(s, { who: s.colleague })]], answers: ['forbidden'] },
  identifier_taken: { before: s => [['put', 'teams', 't-1', team('OPS', [s.owner])]], sends: s => [['put', 'teams', 't-2', team('OPS', [s.member])]], answers: ['identifier_taken'] },
  agent_not_open: { who: 'owner', sends: () => [['put', 'askingNotes', 'n-1', { text: 'Ready' }]], answers: ['agent_not_open'] },
  order_refused: { who: 'owner', sends: () => [['put', 'orderedNotes', 'n-1', { text: 'Ready' }]], answers: ['order_refused'] },
  'an older revision': { before: () => [['put', 'issues', 'i-1', issue()]], sends: () => [['patch', 'issues', 'i-1', { title: 'Changed' }, { baseRev: 0 }]], answers: ['conflict'] },
  'a field that somebody else changed': {
    before: () => [['put', 'issues', 'i-1', issue({ title: 'Newer' })]],
    sends: () => [['patch', 'issues', 'i-1', { title: 'Changed' }, { from: { title: 'Older' } }]], answers: ['conflict'],
  },
  'a number that is taken': { before: () => [['put', 'issues', 'i-1', issue()]], sends: () => [['put', 'issues', 'i-1', issue({ title: 'Mine' }), { baseRev: 0 }]], answers: ['conflict'] },
  'a repeat': {
    before: () => [['put', 'issues', 'i-1', issue()]],
    sends: s => [['put', 'activity', 'c-1', said(s), { mutationId: 'again' }], ['put', 'activity', 'c-1', said(s), { mutationId: 'again' }], ['put', 'activity', 'c-2', said(s), { mutationId: 'again' }]],
    answers: ['applied', 'duplicate', 'invalid_mutation'],
  },
  'a title that is too long': { sends: () => [['put', 'issues', 'i-1', issue({ title: 'x'.repeat(LIMITS.titleChars + 1) })]], answers: ['applied'] },
  'a team that is not there, and one that is hidden': {
    before: s => [['put', 'teams', 't-1', { ...team('OPS', [s.owner, s.colleague]), access: 'invite' }]],
    sends: () => [['patch', 'teams', 't-1', { name: 'Changed' }], ['patch', 'teams', 't-2', { name: 'Changed' }]], answers: ['not_found', 'not_found'],
  },
  'a private team': { before: s => [['put', 'teams', 't-1', { ...team('OPS', [s.owner, s.colleague]), access: 'invite' }]], sends: () => [['put', 'issues', 'i-1', issue({ team: 't-1' })]], answers: ['not_found'] },
}

async function setup(t: TestContext) {
  const s = await writers(t)
  s.records.policy('closedNotes', { owner: 'factory', reads: 'owner', openWhile: () => false })
  s.records.policy('askingNotes', { owner: 'factory', reads: 'owner', refuses: async () => ({ reason: 'agent_not_open', text: 'Choose another agent.' }) })
  s.records.policy('orderedNotes', { owner: 'factory', reads: 'owner', refuses: async () => ({ reason: 'order_refused', text: 'Choose another order.' }) })
  return s
}

async function result(t: TestContext, { who = 'member', before, sends }: Guard, options: { agent?: typeof agent }) {
  const s = await setup(t)
  for (const change of before?.(s) ?? []) assert.equal((await s.one(s.owner, ...change)).status, 'applied')
  const people = Object.entries({ owner: s.owner, member: s.member, colleague: s.colleague })
  const changes = sends(s)
  const answers: MutationResult[] = await s.records.mutate(s.readerOf(s[who] as AccountId), 'browser', s.mutations(changes), options)
  const stored = await Promise.all(changes.map(([, collection, id]) => s.stored(id, collection)))
  const same = (value: unknown): unknown => JSON.parse(people.reduce((text, [name, id]) => text.replaceAll(id, name), JSON.stringify(value, (key, inner: unknown) => (key === 'outside' && inner === true) || key === 'agent' || key === 'agentWords' || key === 'changedAt' || key === 'createdAt' ? undefined : inner)))
  return { said: answers.map(one => (one.status === 'refused' ? one.reason : one.status)), all: same({ answers, stored }) }
}

for (const [name, guard] of Object.entries(GUARDS)) test(`an agent meets the same guard as the person it writes for: ${name}`, async t => {
  const [person, byAgent] = [await result(t, guard, {}), await result(t, guard, { agent })]
  assert.deepEqual(person.said, guard.answers)
  assert.deepEqual(byAgent, person)
})

for (const collection of ['initiatives', 'teams', 'templates', 'documentGuidelines']) test(`an agent writes nothing in ${collection}, which its person can change`, async t => {
  const s = await setup(t)
  const write = async (id: string, options: { agent?: typeof agent }) => (await s.records.mutate(s.owner, 'browser', s.mutations([['put', collection, id, { name: 'Plan', title: 'Plan' }]]), options))[0]
  const answer = await write('one', { agent })
  assert.equal(answer?.status === 'refused' && answer.reason, 'forbidden')
  assert.equal(await s.stored('one', collection), null)
  assert.equal((await write('two', {}))?.status, 'applied')
})
