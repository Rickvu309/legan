import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MachineRepository } from '../../../../../shared/index.ts'
import { computerState, labelUses, repositoryLines } from './places.ts'

const repo = (key: string, checks: string[], problem?: string): MachineRepository => ({ key, name: key, defaultBranch: 'main', host: 'github', checks: checks.map(name => ({ name, command: name })), ...(problem && { problem }) })
const PORTAL = 'github.com/kestrel/portal'

test('labels in use here, most used first, with what they are on', () => {
  const on = (labels: string[], project = 'portal') => ({ project, labels })
  const uses = labelUses(
    [{ id: 'a', name: 'Email', color: '#000' }, { id: 'b', name: 'Billing', color: '#000' }, { id: 'c', name: 'Unused', color: '#000' }],
    { orders: [on(['a']), on(['b']), on(['b']), on(['c'], 'shop'), { project: 'portal' }], tests: [on(['b'])], feedback: [], themes: [{ ...on(['c']), archivedAt: 'x' }] },
    'portal',
  )
  assert.deepEqual(uses.map(one => [one.label.name, one.words]), [['Billing', '2 work orders, 1 test case'], ['Email', '1 work order']])
})

test('one line per repository, the ones this project uses first', () => {
  const lines = repositoryLines(
    [{ id: 'm1', name: 'Studio', repos: [repo('github.com/a/first', []), repo(PORTAL, ['test', 'lint'])] }, { id: 'm2', name: 'Build box', repos: [repo(PORTAL, ['test', 'lint'], 'The folder is gone.')] }, { id: 'm3', name: 'Old', repos: null }],
    [{ project: 'portal', repository: PORTAL }, { project: 'shop', repository: 'github.com/a/first' }, { project: 'portal', repository: null }],
    'portal',
  )
  assert.deepEqual(lines.map(one => [one.name, one.orders, one.where]), [
    ['kestrel/portal', 1, 'On Studio, Build box. Checks: test, lint.'],
    ['a/first', 0, 'On Studio. No checks yet, so a review shows none.'],
  ])
  assert.deepEqual(lines[0]?.problems, [{ computer: 'Build box', text: 'The folder is gone.' }])
})

test('different checks say where, and a repository on no computer still shows', () => {
  const lines = repositoryLines([{ id: 'm1', name: 'Studio', repos: [repo(PORTAL, ['test'])] }, { id: 'm2', name: 'Build box', repos: [repo(PORTAL, [])] }], [{ project: 'portal', repository: 'github.com/a/gone' }], 'portal')
  assert.equal(lines.find(one => one.key === PORTAL)?.where, 'On Studio, checks: test. On Build box, no checks.')
  assert.deepEqual([lines[0]?.name, lines[0]?.missing], ['a/gone', true])
  assert.equal(repositoryLines([{ id: 'm1', name: 'Studio' }], [{ project: 'portal', repository: PORTAL }], 'portal')[0]?.missing, false)
})

test('a computer says why it can’t build', () => {
  const mac = { os: 'macOS 16', status: 'online' as const, repos: [], commands: true }
  assert.deepEqual([mac, { ...mac, status: 'offline' as const }, { ...mac, pausedAt: 'x' }, { ...mac, os: 'Windows 11' }, { ...mac, repos: null }, { ...mac, commands: false }].map(one => computerState(one).label), ['Online', 'Offline', 'Paused', 'Can’t build', 'Needs an update', 'Can’t run commands'])
})
