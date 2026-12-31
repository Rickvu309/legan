import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { Issue } from '../../../../shared/index.ts'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
const { getState, startStore, update } = await import('../../lib/store.ts')
const { addLabel, changeLabel, dropLabel } = await import('./labelChanges.ts')

const issue = (id: string, labels: string[]): Issue => ({ id, team: null, title: id, status: 'todo', priority: 'none', creator: null, assignee: null, labels })
const words = { name: 'Doi tac', color: '#AABBCC', group: '', description: 'Partners' }

beforeEach(() => {
  startStore([])
  update({ labels: [{ id: 'bug', name: 'Bug', color: '#112233' }], labelMeta: { bug: { description: 'Broken', order: 4 } }, issues: [issue('A-1', ['bug']), issue('A-2', [])] } as unknown as Parameters<typeof update>[0])
})
const as = (isShared: boolean, role: 'Owner' | 'Admin' | 'Member') => update(s => ({ workspace: { ...s.workspace, isShared, role } }))

test('a new label takes its description along only from somebody who may write it', () => {
  for (const [isShared, role, described] of [[false, 'Owner', true], [true, 'Owner', true], [true, 'Admin', true], [true, 'Member', false]] as const) {
    startStore([])
    update({ labels: [], labelMeta: {} })
    as(isShared, role)
    const before = getState().labelMeta
    addLabel(words)
    assert.deepEqual(getState().labels.map(one => [one.id, one.name]), [['doi-tac', 'Doi tac']])
    if (described) assert.equal(getState().labelMeta['doi-tac']?.description, 'Partners')
    else assert.equal(getState().labelMeta, before)
  }
})

test('a label that was refused gets a free id once the other one is there', () => {
  as(true, 'Member')
  update({ labels: [{ id: 'doi-tac', name: 'Đối tác', color: '#112233' }] })
  addLabel(words)
  assert.deepEqual(getState().labels.map(one => one.id).toSorted(), ['doi-tac', 'doi-tac-2'])
})

test('a changed label keeps the rest of what is known about it', () => {
  changeLabel('bug', { ...words, name: 'Fault', description: 'Wrong' })
  assert.deepEqual(getState().labels.map(one => one.name), ['Fault'])
  assert.deepEqual(getState().labelMeta['bug'], { description: 'Wrong', order: 4 })
})

test('a deleted label leaves the issues to the server beside others', () => {
  const start = getState().issues
  as(true, 'Admin')
  dropLabel('bug')
  assert.deepEqual([getState().labels, getState().labelMeta], [[], {}])
  assert.equal(getState().issues, start)
})

test('alone a deleted label goes from every issue', () => {
  as(false, 'Owner')
  dropLabel('bug')
  assert.deepEqual([getState().labels, getState().labelMeta], [[], {}])
  assert.deepEqual(getState().issues.map(one => one.labels), [[], []])
})
