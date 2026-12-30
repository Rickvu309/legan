import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppState } from '../../../lib/store.ts'
import { factsOf } from '../kit/stages.ts'
import { finding } from './finding.ts'

const at = '2027-01-10T08:00:00.000Z'
const spec = { project: 'a', body: [], criteria: [], requirements: [], revision: null, revisionMark: null, createdAt: at }
const state = {
  projects: [{ id: 'a', name: 'Client portal', status: 'active' }, { id: 'b', name: 'Payroll', status: 'active' }, { id: 'c', name: 'Old site', status: 'completed' }],
  settings: {},
  workspace: { isShared: false, role: 'Owner' },
  requirements: [{ ...spec, id: 'r1', key: 'REQ-1', title: 'Nhắc hạn thanh toán' }, { ...spec, id: 'r2', key: 'REQ-2', title: 'Gone', archivedAt: at }, { ...spec, id: 'r3', key: 'REQ-3', title: 'Orphan', project: 'deleted' }],
  workOrders: [{ ...spec, id: 'w1', key: 'WO-1', title: ' ', stage: 'failed', latestAttempt: 't1', assignee: 'mv' }],
  workAttempts: [{ id: 't1', state: 'lost' }],
  testCases: [{ ...spec, id: 'c1', key: 'TC-1', title: 'No page for this yet' }],
} as unknown as AppState
const ran: string[] = []
const modules = [
  { id: 'home' as const, label: 'Home', icon: 'home', key: 'g h' },
  { id: 'requirements' as const, label: 'Requirements', icon: 'facRequirements', key: 'g r', create: { label: 'New requirement', shortcut: 'n r', run: (project: string) => { ran.push(project) } } },
  { id: 'work-orders' as const, label: 'Work orders', icon: 'facWorkOrders', key: 'g w' },
]
const find = finding(modules, (stage, latest) => `${stage}, ${latest}`)

test('records of registered modules are found with their state, without archived ones or ones whose project is gone', () => {
  assert.deepEqual(find(state, '/inbox')!.records.map(one => [one.key, one.kind, one.title, one.words(), one.place, one.to, one.lead]), [
    ['REQ-1', 'Requirement', 'Nhắc hạn thanh toán', 'Draft', 'Client portal', '/requirement/REQ-1', null],
    ['WO-1', 'Work order', 'Untitled work order', 'failed, lost', 'Client portal', '/work-order/WO-1', 'mv'],
  ])
})

test('inside the Factory every module, each create action and the other open projects are commands', () => {
  for (const path of ['/factory/a', '/factory/a/requirements', '/requirement/REQ-1', '/work-order/WO-1/review']) {
    const found = find(state, path)!
    assert.equal(found.project, 'a')
    assert.deepEqual(found.commands.map(one => [one.label, one.shortcut]), [
      ['Go to Home', 'G then H'], ['Go to Requirements', 'G then R'], ['Go to Work orders', 'G then W'], ['New requirement', 'C'], ['Switch project…', undefined],
    ])
    assert.deepEqual(found.commands.at(-1)!.children!.map(one => one.label), ['Payroll'])
  }
  find(state, '/factory/a')!.commands[3]!.onSelect!()
  assert.deepEqual(ran, ['a'])
})

test('a project page offers its Factory, and other pages offer nothing', () => {
  const page = find(state, '/project/b')!
  assert.equal(page.project, null)
  assert.deepEqual(page.commands.map(one => one.label), ['Open Payroll in the Factory'])
  assert.deepEqual(find(state, '/issues')!.commands, [])
})

test('nothing is found while the factory is off', () => {
  assert.equal(find({ ...state, settings: { features: { factory: { enabled: false } } } } as unknown as AppState, '/factory/a'), null)
})

test('a record can be found by what its text and its pictures say', () => {
  const body = [{ id: 'a', type: 'p', text: 'Remind the client' }, { id: 'b', type: 'picture', file: 'file_1', alt: 'The harbour at night', width: 4, height: 3 }]
  const pictured = { ...state, requirements: [{ ...state.requirements![0]!, body }], workOrders: [] } as unknown as AppState
  assert.deepEqual(find(pictured, '/inbox')!.records.map(one => one.lines()), [['Remind the client', 'The harbour at night']])
})

test('hidden modules and records stay searchable without promising a shortcut in that project', () => {
  const factoryModules = { order: ['work-orders', 'requirements'], hidden: ['requirements'] }
  const projects = state.projects.map(project => project.id === 'a' ? { ...project, factoryModules } : project)
  const changed = { ...state, projects }
  for (const path of ['/factory/a', '/factory/a/requirements', '/requirement/REQ-1']) {
    const found = find(changed, path)!
    assert.equal(found.records.find(one => one.key === 'REQ-1')?.to, '/requirement/REQ-1')
    const command = found.commands.find(one => one.id === 'factory-requirements')
    assert.equal(command?.label, 'Go to Requirements')
    assert.equal(command?.shortcut, undefined)
    assert.deepEqual(found.shortcuts.filter(one => one.keys.startsWith('G then')).map(one => one.keys), ['G then H', 'G then W'])
    assert.equal(found.commands.find(one => one.id === 'factory-new-requirements')?.shortcut, 'C')
  }
  const other = find(changed, '/factory/b')!
  assert.equal(other.commands.find(one => one.id === 'factory-requirements')?.shortcut, 'G then R')
})

test('shortcut help follows the project order and keeps each module’s letter', () => {
  const factoryModules = { order: ['work-orders', 'requirements'], hidden: [] }
  const projects = state.projects.map(project => project.id === 'a' ? { ...project, factoryModules } : project)
  const found = find({ ...state, projects }, '/factory/a')!
  assert.deepEqual(found.shortcuts.filter(one => one.keys.startsWith('G then')).map(one => one.keys), ['G then H', 'G then W', 'G then R'])
})

test('search names the AI account only for a held build', () => {
  const search = finding(modules, stage => factsOf(stage).words)
  const words = (queuedCause: string) => search({
    ...state, workOrders: [{ ...state.workOrders![0], stage: 'queued' }],
    workAttempts: [{ id: 't1', state: 'queued', run: 'r', hold: { waits: 'trial' } }],
    agentRuns: [{ id: 'r', queuedCause }],
  } as unknown as AppState, '/inbox')!.records.find(one => one.key === 'WO-1')!.words()
  assert.equal(words('plan_limit'), 'Waiting for the AI account')
  assert.equal(words('all_offline'), 'Waiting for a computer')
})

test('beside others only the Owner finds feedback, its list, its keys and its create actions', () => {
  const said = [...modules, { id: 'feedback' as const, label: 'Feedback', icon: 'facFeedback', key: 'g f', create: { label: 'New feedback', shortcut: 'n f', run: () => {} }, sections: { themes: { label: 'New theme', run: () => {} } } }]
  const here = (isShared: boolean, role: string) => {
    const found = finding(said, stage => stage)({ ...state, workspace: { isShared, role }, feedback: [{ ...spec, id: 'f1', key: 'FB-1', title: 'Too slow', status: 'new' }] } as unknown as AppState, '/factory/a')!
    return [...found.records.map(one => one.key), ...found.commands.map(one => one.label), ...found.shortcuts.map(one => one.label)].filter(one => /FB-|feedback|theme/i.test(one))
  }
  const all = ['FB-1', 'Go to Feedback', 'New feedback', 'New theme', 'Go to feedback', 'New feedback']
  assert.deepEqual(here(false, 'Owner'), all)
  assert.deepEqual(here(true, 'Owner'), all)
  for (const role of ['Admin', 'Member', 'Guest']) assert.deepEqual(here(true, role), [])
})
