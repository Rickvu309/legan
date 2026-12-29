import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parseId } from '../../platform/index.ts'
import { dataFor, issuePlace, mayRead, numbersFor } from './recordAccess.ts'

type Places = Parameters<typeof mayRead>[2]
type Role = Places['role']
type Case = [string, string, string, Record<string, unknown> | null, Partial<Record<Role, boolean>>]

const cases: Case[] = JSON.parse(readFileSync(new URL('./recordAccess.json', import.meta.url), 'utf8'))
const roles: Role[] = ['Owner', 'Admin', 'Member', 'Guest']

function account(value: string) {
  const id = parseId('acct', value)
  assert.ok(id)
  return id
}

const person = account('acct_00000000000000000000000002')
const other = account('acct_00000000000000000000000003')
const workspaceId = account('acct_00000000000000000000000001')
const readerOf = (who: typeof person) => ({ workspace: workspaceId, person: who })

const places = (role: Role): Places => ({
  role,
  teams: new Map([
    ['open', { access: 'open', members: [] }],
    ['openJoined', { access: 'open', members: [person] }],
    ['private', { access: 'invite', members: [other] }],
    ['joined', { access: 'private', members: [person] }],
  ]),
  projects: new Map([
    ['shared', { team: 'open', members: [other] }],
    ['solo', { team: null, members: [other] }],
    ['closed', { team: 'private', members: [other] }],
    ['inner', { team: 'joined', members: [] }],
    ['lost', { team: 'gone', members: [person] }],
    ['mine', { team: 'open', members: [person] }],
    ['mineSolo', { team: null, members: [person] }],
    ['mineClosed', { team: 'private', members: [person] }],
    ['mineUnsaid', { team: undefined, members: [person] }],
    ['mineInner', { team: 'joined', members: [person] }],
  ]),
})

const teamWith = (id: string, key: unknown) => ({ collection: 'teams', id, data: { key } })
const issueAnswers = (data: Record<string, unknown> | null) => roles.map(role => mayRead({ collection: 'issues', id: 'i', data }, readerOf(person), places(role)))

test('issues, projects, teams and labels open by the strictest of their places', () => {
  const answers = cases.flatMap(([name, collection, id, data, expected]) => roles
    .filter(role => expected[role] !== undefined)
    .map(role => ({ name, role, expected: expected[role], got: mayRead({ collection, id, data }, readerOf(person), places(role)) })))
  assert.ok(answers.length > cases.length)
  assert.deepEqual(answers.filter(answer => answer.got !== answer.expected), [])
})

test('a private team opens its issues to its members and not to the next person of the same role', () => {
  const issue = { collection: 'issues', id: 'i', data: { team: 'joined' } }
  for (const role of roles.slice(0, 3)) {
    assert.deepEqual([person, other].map(reader => mayRead(issue, readerOf(reader), places(role))), [true, false], role)
  }
})

test('an owner outside a private team sees that it exists and not who is in it', () => {
  const outside = { name: 'Board', key: 'BRD', icon: 'teamClient', color: '#26B5CE', access: 'invite', archived: true }
  const team = { ...outside, id: 'private', description: 'Pay round', lead: other, members: [other], joined: false, pinned: true, created: '2026-12-01', homeSections: [], later: 'secret' }
  const read = (reader: typeof person, role: Role, id = 'private', data: Record<string, unknown> | null = team) => dataFor({ collection: 'teams', id, data }, readerOf(reader), places(role))
  assert.deepEqual(read(person, 'Owner'), outside)
  assert.deepEqual(read(person, 'Owner', 'private', { name: 'Board', members: [other] }), { name: 'Board' })
  assert.deepEqual(read(person, 'Owner', 'gone', { name: 'Board', members: 'unreadable' }), { name: 'Board' })
  assert.deepEqual([read(other, 'Owner'), read(other, 'Member')], [{ ...team, joined: true }, { ...team, joined: true }])
  assert.deepEqual([read(person, 'Owner', 'open'), read(person, 'Member', 'open')], [team, team])
  assert.deepEqual([read(person, 'Admin'), read(person, 'Member'), read(person, 'Guest'), read(person, 'Owner', 'private', null)], [null, null, null, null])
  const issue = { collection: 'issues', id: 'i', data: { team: 'joined', title: 'Pay' } }
  assert.deepEqual([person, other].map(reader => dataFor(issue, readerOf(reader), places('Owner'))), [issue.data, null])
})

test('running numbers go only to those who get every team with that key whole', () => {
  const teams = [teamWith('open', 'WEB'), teamWith('private', 'BRD'), teamWith('joined', 'PAY'), teamWith('open', 'TWO'), teamWith('private', 'TWO'), teamWith('open', 7)]
  const numbers = { WEB: 4, BRD: 9, PAY: 2, TWO: 5, OLD: 3 }
  const read = (reader: typeof person, role: Role) => Object.keys(numbersFor(numbers, teams, readerOf(reader), places(role))).toSorted()
  assert.deepEqual(numbersFor(numbers, teams, readerOf(person), places('Member')), { WEB: 4, PAY: 2 })
  assert.deepEqual([read(person, 'Owner'), read(person, 'Admin')], [['OLD', 'PAY', 'WEB'], ['PAY', 'WEB']])
  assert.deepEqual([read(other, 'Owner'), read(other, 'Member')], [['BRD', 'OLD', 'TWO', 'WEB'], ['BRD', 'TWO', 'WEB']])
  assert.deepEqual([read(person, 'Guest'), read(other, 'Guest')], [[], []])
})

test('the place of an issue answers like the issue it is cut from', () => {
  const issues = cases.filter(([, collection]) => collection === 'issues')
  for (const [name, , , data] of issues) assert.deepEqual(issueAnswers(issuePlace(data && { ...data, title: 'Pay' })), issueAnswers(data), name)
  assert.deepEqual(Object.keys(issuePlace({ title: 'Pay', team: 'open' }) ?? {}).toSorted(), ['importedPrivate', 'project', 'team'])
})

test('a view only for its owner stays closed when an open team has those words as its id', () => {
  const view = { collection: 'savedViews', id: 'v', data: { owner: other, shared: 'Only me' } }
  const read = (reader: typeof person) => roles.map(role => {
    const all = places(role)
    return mayRead(view, readerOf(reader), { ...all, teams: new Map([...all.teams, ['Only me', { access: 'open', members: [person] }]]) })
  })
  assert.deepEqual([read(person), read(other)], [[false, false, false, false], [true, true, true, true]])
})

test('a guest reads the projects they are in and not those of the next person', () => {
  const read = (reader: typeof person) => ['mine', 'shared'].map(id => mayRead({ collection: 'projects', id, data: { team: 'open' } }, readerOf(reader), places('Guest')))
  assert.deepEqual([read(person), read(other)], [[true, false], [false, true]])
})
