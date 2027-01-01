import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppState } from '../lib/store.ts'
import { toTell, unsentName } from './unsentNames.ts'

const state = {
  documents: [{ id: 'd', title: 'Lease' }], issues: [{ id: 'ENG-1', title: 'Order cups' }], projects: [{ id: 'p', name: '' }],
  requirements: [{ id: 'r-1', key: 'REQ-1' }], workOrders: [{ id: 'w-1', key: 'WO-12' }], feedbackThemes: [{ id: 't-1', key: 'THM-3' }],
} as unknown as AppState
const named = (id: string, collection = 'unsent') => unsentName({ collection, id, stuck: true }, state)

test('the question before logging out names what is unsent the way its own page does', () => {
  const names = {
    'comment:ENG-1': 'An unfinished comment on ENG-1', 'comment:ENG-1:tool': 'Inputs for a tool on ENG-1', 'reply:c-1': 'An unfinished reply to a comment', 'issue:eng': 'A new issue', work: 'A message to Legan', 'work:new-issue': 'A message to Legan', 'session:s-1': 'A message to Legan', 'pr-1': 'A review',
    'factory:comment:requirement:r-1': 'An unfinished comment on REQ-1', 'factory:comment:requirement:r-1:block-2': 'An unfinished comment on REQ-1', 'factory:reply:c-2': 'An unfinished reply to a comment',
    'factory:edit:workOrders:w-1': 'An unfinished edit to WO-12', 'factory:edit:feedbackThemes:t-1': 'An unfinished edit to THM-3', 'factory:result:run:case': 'A test result', 'factory:review:a-1': 'A review',
    'factory:field:projects:p:name': 'An unfinished edit to “Untitled”', 'factory:field:projects:p-9:summary': 'An unfinished edit to a project', 'factory:field:factoryPhases:phs-1:name': 'An unfinished edit to a phase',
    'factory:comment-edit:c-1:m-1': 'An unfinished edit to a comment', 'factory:title:requirement:f-1': 'An unfinished title',
    'attempt:a-1:answer': 'An answer to Legan', 'factory:p': 'A message to Legan', 'factory-chat:p': 'A message to Legan',
  }
  for (const [id, name] of Object.entries(names)) assert.equal(named(id), name, id)
})

test('a Factory record that is not in the store any more is still named', () => {
  assert.deepEqual([named('factory:comment:blueprint:b-9'), named('factory:edit:blueprints:b-9')], ['An unfinished comment on a Factory record', 'An unfinished edit to a Factory record'])
})

test('a test result that could not be sent is still called a test result', () => {
  assert.equal(named('factory:result-unsent:run:case:tsr_1'), 'A test result')
})

test('records, messages and tabs keep their names, and the rest has none', () => {
  assert.deepEqual([named('d', 'documents'), named('ENG-1', 'issues'), named('p', 'projects'), named('s', 'messages'), named('s', 'stops'), named('other', 'tabs'), named('x', 'other-address')],
    ['“Lease”', 'ENG-1 Order cups', '“Untitled”', 'A message to Legan', 'A stop for a run', 'Changes in another tab', null])
})

test('what lies in the other app says where, and a record nobody knows any more is left out', () => {
  const where = (id: string, app: string, collection = 'unsent') => unsentName({ collection, id, stuck: true, app, where: { factory: 'the Factory', task: 'Office' }[app] ?? app }, state)
  assert.deepEqual([where('factory:comment:requirement:r-1', 'factory'), where('factory:edit:blueprints:b-9', 'factory'), where('work', 'task'), where('comment:ENG-1', 'task'), where('d', 'task', 'documents'), where('eng', 'task', 'started'), where('x', 'task', 'other-address')],
    ['An unfinished comment on REQ-1 in the Factory', 'An unfinished edit in the Factory', 'A message to Legan in Office', 'An unfinished comment on ENG-1 in Office', '“Lease” in Office', 'A new issue in Office', null])
})

test('a key both apps use is named by the app it was typed in', () => {
  const inFactory = (id: string, collection = 'unsent') => unsentName({ collection, id, stuck: true, app: 'factory', where: 'the Factory' }, state)
  assert.deepEqual([inFactory('session:s-1'), inFactory('s-1', 'messages'), inFactory('work'), inFactory('comment:ENG-1'), inFactory('reply:c-1'), inFactory('s-1', 'stops'), inFactory('d', 'documents'), inFactory('ENG-1', 'issues')],
    ['A message to Legan in the Factory', 'A message to Legan in the Factory', 'A message to Legan in the Factory', 'An unfinished comment on ENG-1 in the Factory', 'An unfinished reply to a comment in the Factory', 'A stop for a run in the Factory', '“Lease” in the Factory', 'ENG-1 Order cups in the Factory'])
})

test('another product is named as the list names it, and text of a kind nobody knows is still a line', () => {
  const inBot = (id: string) => unsentName({ collection: 'unsent', id, stuck: true, app: 'bot', where: 'Bot' }, state)
  assert.deepEqual([inBot('bot'), inBot('bot:m-1'), inBot('bot:fact:f2:f1'), inBot('someday:m-1')], ['A message to Legan in Bot', 'A message to Legan in Bot', 'An unfinished correction of something Legan remembers in Bot', 'Unsent text in Bot'])
})

test('where nothing is known about the workspace, a document and a project still have a line of their own', () => {
  const nothing = { documents: [], issues: [], projects: [] }
  const there = (id: string, collection: string) => unsentName({ collection, id, stuck: true, app: 'task', where: 'Office' }, nothing)
  assert.deepEqual([there('d', 'documents'), there('p', 'projects'), there('ENG-1', 'issues')], ['A document in Office', 'A project in Office', 'ENG-1 in Office'])
})

test('a title that reads from right to left keeps its end at its end, beside a key or inside quotes', () => {
  const titles = { documents: [{ id: 'd', title: 'חוזה!' }], issues: [{ id: 'ENG-1', title: 'تجديد العقد (3)' }], projects: [] } as unknown as AppState
  const of = (id: string, collection: string) => unsentName({ collection, id, stuck: true }, titles)
  assert.deepEqual([of('d', 'documents'), of('ENG-1', 'issues')], ['“\u2068חוזה!\u2069”', 'ENG-1 \u2068تجديد العقد (3)\u2069'])
})

test('a posted comment is named, and only history lines of a listed issue and the order of a list are not counted', () => {
  const item = (of: string) => ({ collection: of.split(' ')[0]!, id: of.split(' ')[1]!, stuck: false, ...(of.endsWith(' history') && { history: true as const }) })
  const told = (...left: string[]) => toTell(left.map(item)).map(({ collection, id }) => `${collection} ${id}`)
  assert.equal(named('ENG-1', 'comments'), 'A comment on ENG-1')
  assert.deepEqual(told('issues ENG-1', 'storeOrder issues', 'activity ENG-1 history', 'comments ENG-1', 'unsent comment:ENG-1'), ['issues ENG-1', 'comments ENG-1', 'unsent comment:ENG-1'])
  assert.deepEqual(told('issues ENG-1', 'activity ENG-1'), ['issues ENG-1', 'activity ENG-1'])
  assert.deepEqual([told('activity ENG-2 history', 'issues ENG-1'), told('activity ENG-1 history'), told('storeOrder issues')], [['activity ENG-2', 'issues ENG-1'], ['activity ENG-1'], ['storeOrder issues']])
  assert.equal(named('ENG-1', 'deletedComments'), 'A deleted comment on ENG-1')
  assert.equal(named('ENG-1', 'reactions'), 'A reaction on ENG-1')
  assert.deepEqual(told('activity ENG-1 history', 'deletedComments ENG-1', 'comments ENG-1'), ['deletedComments ENG-1', 'comments ENG-1'])
})

const begun = (id: string, title?: string, more: object = {}) => ({ collection: 'started', id, stuck: true, ...(title && { title }), ...more })

test('a started record is named by its kind and its title, and one of an unknown kind is a new item', () => {
  const kinds = { eng: 'issue', 'eng:2': 'issue', 'factory:new:requirement:p': 'requirement', 'factory:new:blueprint:any': 'blueprint', 'factory:new:workOrder:p': 'work order', 'factory:new:workOrder-from:wor-1:2:0': 'work order', 'factory:new:testCase:p': 'test case', 'factory:new:testRun:p': 'test run', 'factory:new:theme:p': 'theme', 'factory:new:sheet:p': 'item', 'factory:new:constructor:p': 'item', 'factory:new:': 'item' }
  for (const [id, kind] of Object.entries(kinds)) assert.deepEqual([unsentName(begun(id), state), unsentName(begun(id, 'Order cups'), state)], [`A new ${kind}`, `New ${kind} “Order cups”`], id)
  assert.deepEqual(['factory:new:feedback:p', 'factory:new:feedback-many:p'].map(id => unsentName(begun(id), state)), ['New feedback', 'New feedback'])
  assert.equal(unsentName(begun('factory:new:blueprint:p', 'Cups', { app: 'factory', where: 'the Factory' }), state), 'New blueprint “Cups” in the Factory')
})

test('a title of several lines, or one that reads from right to left, stays one line in its quotes', () => {
  assert.deepEqual([unsentName(begun('eng', 'Order\n\tcups\u2029today'), state), unsentName(begun('eng', 'חוזה!'), state)], ['New issue “Order cups today”', 'New issue “\u2068חוזה!\u2069”'])
})

test('the files and the fields of a started form are the same line as the form, and only at the same product', () => {
  const unsent = (id: string, more: object = {}) => ({ collection: 'unsent', id, stuck: true, ...more })
  const told = (...left: Parameters<typeof toTell>[0]) => toTell(left).map(({ collection, id }) => `${collection} ${id}`)
  assert.deepEqual(told(begun('eng'), unsent('issue:eng')), ['started eng'])
  assert.deepEqual(told(begun('eng'), unsent('issue:eng', { app: 'task' }), unsent('issue:mkt')), ['started eng', 'unsent issue:eng', 'unsent issue:mkt'])
  assert.deepEqual(told(begun('factory:new:feedback:how-many'), unsent('factory:feedback-form:how-many')), ['started factory:new:feedback:how-many'])
  assert.deepEqual(told(begun('factory:new:feedback-many:p'), unsent('factory:feedback-form:p'), unsent('factory:feedback-form:q')), ['started factory:new:feedback-many:p', 'unsent factory:feedback-form:q'])
  assert.equal(named('factory:feedback-form:q'), 'New feedback')
})

test('the logout question distinguishes comments and updates on projects and initiatives', () => {
  const known = { ...state, projects: [{ id: 'p', name: 'Launch' }], initiatives: [{ id: 'p', name: 'Expansion' }] }
  const name = (id: string) => unsentName({ collection: 'unsent', id, stuck: true }, known)
  assert.equal(name('activity:comment:project:p'), 'Comment (draft) “Launch”')
  assert.equal(name('activity:update:initiative:p'), 'Update (draft) “Expansion”')
  assert.equal(name('activity:update:project:gone'), 'Update (draft)')
})
