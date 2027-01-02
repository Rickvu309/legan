import assert from 'node:assert/strict'
import { test } from 'node:test'
import { choicesFor, commandsFor, follow, isSame, namesOf, type Allowed, type Connection } from './agentConnections.ts'

const ALL: Allowed = { level: 'act', projects: 'all', repositories: 'all' }
const connection = (id: string, day: number, more: Partial<Connection> = {}): Connection => ({ id, agent: 'Claude Code', isNamed: true, returnsTo: null, ...ALL, connectedAt: `2026-12-${day}T08:00:00.000Z`, usedAt: null, seen: id, ...more })

test('a connection that is gone from the newest list stays in its place as ended, and one that was never shown is not made up', () => {
  const [first, second, third] = [connection('a', 20), connection('b', 15), connection('c', 10)]
  const rows = follow([first, second, third], [first, third])
  assert.deepEqual(rows, [first, { ...second, isEnded: true }, third])
  assert.deepEqual(follow([], [first, third]), [first, third])
  assert.deepEqual(follow(rows, [connection('d', 25), third]).map(({ id, isEnded = false }) => [id, isEnded]), [['d', false], ['a', true], ['b', true], ['c', false]])
})

test('a connection without a readable date does not disturb the order of the others', () => {
  const [first, second] = [connection('a', 20), connection('b', 10)]
  assert.deepEqual(follow([], [second, connection('x', 0, { connectedAt: '' }), first]).map(({ id }) => id), ['a', 'b', 'x'])
})

test('up to three places are named, more are counted, and those the person can’t open are counted without a name', () => {
  const known = new Map([['one', 'One'], ['two', 'Two'], ['three', 'Three'], ['four', 'Four']])
  assert.equal(namesOf(['one', 'two', 'three'], known), 'One, Two, and Three')
  assert.equal(namesOf(['one', 'two', 'three', 'four'], known), 'One, Two, and 2 more')
  assert.equal(namesOf(['one', 'secret'], known), 'One and 1 you can’t open now')
  assert.equal(namesOf(['secret', 'gone'], known), '2 you can’t open now')
})

test('what was chosen and can’t be opened now stays among the choices, without the name of a project', () => {
  const known = { connections: [], projects: [{ id: 'one', name: 'One' }], repositories: ['app'] }
  assert.deepEqual(choicesFor(known, { level: 'read', projects: ['one', 'secret'], repositories: ['app', 'old'] }), {
    projects: [{ id: 'one', name: 'One' }, { id: 'secret', name: 'Project you can’t open now' }],
    repositories: [{ id: 'app', name: 'app' }, { id: 'old', name: 'old (not in this workspace now)' }],
  })
  assert.deepEqual(choicesFor(known, { ...ALL, projects: ['secret', 'gone'] }).projects.map(({ name }) => name), ['One', 'Project you can’t open now (1)', 'Project you can’t open now (2)'])
  assert.deepEqual(choicesFor(known, ALL), { projects: known.projects, repositories: [{ id: 'app', name: 'app' }] })
})

test('the same places in another order are no change', () => {
  const chosen: Allowed = { level: 'act', projects: ['one', 'two'], repositories: [] }
  assert.equal(isSame(chosen, { ...chosen, projects: ['two', 'one'] }), true)
  for (const other of [{ level: 'read' }, { projects: 'all' }, { projects: ['one'] }, { projects: ['one', 'three'] }, { repositories: 'all' }] as const) assert.equal(isSame(chosen, { ...chosen, ...other }), false)
})

test('each command names the address that the server gave', () => {
  assert.deepEqual(commandsFor('https://mcp.example.test/mcp').map(({ command }) => command), [
    'claude mcp add --transport http --scope user legan https://mcp.example.test/mcp',
    'codex mcp add legan --url https://mcp.example.test/mcp',
    'grok mcp add --transport http legan https://mcp.example.test/mcp',
  ])
})
