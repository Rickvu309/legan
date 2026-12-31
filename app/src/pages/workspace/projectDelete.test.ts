import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Doc } from '../../../../shared/index.ts'
import { saveDraft } from '../../lib/drafts.ts'
import { getState, update as reset } from '../../lib/store.ts'
import { commentKey, removeActivityDrafts } from './activityDrafts.ts'
import { detachProject } from './projectDelete.ts'

const state = () => ({
  projects: [{ id: 'a', name: 'A' }, { id: 'p', name: 'Thẩm định', files: [{ id: 'f1', fileId: 'f1', name: 'hợp-đồng.docx' }] }, { id: 'b', name: 'B' }],
  initiatives: [{ id: 'i1', projects: ['p', 'a'] }, { id: 'i2', projects: ['b'] }],
  updates: [{ id: 'u1', kind: 'project', target: 'p' }, { id: 'u2', kind: 'project', target: 'a' }],
  issues: [{ id: 'X-1', project: 'p' }, { id: 'X-2', project: 'a' }],
  documents: [{ id: 'd1', project: 'p', team: 't' }, { id: 'd2', project: 'a' }],
  drafts: { p: 'note', a: 'other' },
})

const apply = <S extends object>(s: S, changes: object | null): S => ({ ...s, ...changes })

test('deleting a project can be undone, and Undo brings back its files and everything it held', () => {
  const before = state()
  const detached = detachProject(before, 'p')
  assert.ok(detached)
  const { changes, restore } = detached
  const after = apply(before, changes)
  assert.equal(after.projects.some(x => x.id === 'p'), false)
  assert.equal(after.issues.find(i => i.id === 'X-1')?.project, null)
  assert.equal(after.documents.find(d => d.id === 'd1')?.project, undefined)
  assert.deepEqual(after.initiatives[0]?.projects, ['a'])
  const back = apply(after, restore(after))
  assert.deepEqual(back.projects, before.projects)
  assert.deepEqual(back.projects[1]?.files, before.projects[1]?.files)
  assert.deepEqual(back.issues, before.issues)
  assert.deepEqual(back.documents, before.documents)
  assert.deepEqual(back.initiatives[0]?.projects.sort(), ['a', 'p'])
  assert.deepEqual(back.updates.map(u => u.id).sort(), ['u1', 'u2'])
  assert.deepEqual(back.drafts, before.drafts)
})

test('Undo leaves alone what the person changed after the delete', () => {
  const before = state()
  const detached = detachProject(before, 'p')
  assert.ok(detached)
  const { changes, restore } = detached
  const after = apply(before, changes)
  const moved = { ...after, issues: after.issues.map(i => i.id === 'X-1' ? { ...i, project: 'a' } : i) }
  assert.equal(apply(moved, restore(moved)).issues.find(i => i.id === 'X-1')?.project, 'a')
  const twice = apply(moved, restore(moved))
  assert.equal(restore(twice), null)
})

test('a project that is not there cannot be deleted', () => {
  assert.equal(detachProject(state(), 'missing'), null)
})

const placed = () => ({
  ...state(),
  documents: ([
    { id: 'team', title: 'Team plan', owner: 'one', project: 'p', team: 't', visibility: 'Marketing', draft: false, pinnedToTeam: 't' },
    { id: 'deck', kind: 'deck', owner: 'one', project: 'p', visibility: 'A', access: [{ person: 'one', role: 'Owner' }, { person: 'two', role: 'Can view' }] },
    { id: 'own', owner: 'one', project: 'p', visibility: 'Only you', draft: true },
    { id: 'other', owner: 'one', project: 'a', team: 't', visibility: 'Marketing' },
  ] satisfies Partial<Doc>[]) as Doc[],
})

test('the documents and decks of a deleted project are Restricted without a team, and Undo gives back their place', () => {
  const before = placed()
  const detached = detachProject(before, 'p')
  assert.ok(detached)
  const after = apply(before, detached.changes)
  const [team, deck, own, other] = before.documents
  assert.deepEqual(after.documents, [
    { ...team, project: undefined, team: undefined, visibility: 'Restricted', pinnedToTeam: null },
    { ...deck, project: undefined, team: undefined, visibility: 'Restricted' },
    { ...own, project: undefined, team: undefined },
    other,
  ])
  const synced = { ...after, documents: after.documents.map(d => ({ ...JSON.parse(JSON.stringify(d)) as Doc, viewed: 1 })) }
  const places = (s: typeof before) => s.documents.map(({ project, team, visibility, pinnedToTeam }) => ({ project, team, visibility, pinnedToTeam }))
  assert.deepEqual(places(apply(synced, detached.restore(synced))), places(before))
})

test('Undo keeps later changes to a document', () => {
  const before = placed()
  const detached = detachProject(before, 'p')
  assert.ok(detached)
  const after = apply(before, detached.changes)
  const edits: Partial<Doc>[] = [{ title: 'New title' }, { access: [{ person: 'three', role: 'Can view' }] }, { team: 'u', visibility: 'Operations' }, { owner: 'two' }, { visibility: 'Only you' }]
  for (const change of edits) {
    const changed = { ...after, documents: after.documents.map(d => d.id === 'team' ? { ...d, ...change } : d) }
    const documents: Doc[] | undefined = detached.restore(changed)?.documents
    assert.deepEqual(documents?.[0], changed.documents[0])
    assert.equal(documents?.[1]?.project, 'p')
  }
})

test('undoing project deletion restores its activity comment unless a newer one exists', () => {
  reset({ composerDrafts: {} })
  const key = commentKey('project', 'p')
  saveDraft(key, 'First')
  const undo = removeActivityDrafts('project', 'p')
  assert.equal(getState().composerDrafts[key], undefined)
  undo()
  assert.equal(getState().composerDrafts[key], 'First')
  const again = removeActivityDrafts('project', 'p')
  saveDraft(key, 'Newer')
  again()
  assert.equal(getState().composerDrafts[key], 'Newer')
  saveDraft(key, '')
})

test('beside others the server takes the updates along, so the page sends none of them', () => {
  const before = { ...state(), workspace: { isShared: true } }
  const detached = detachProject(before, 'p')
  assert.ok(detached)
  assert.equal('updates' in detached.changes, false)
  const back = detached.restore(apply(before, detached.changes))
  assert.ok(back && !('updates' in back))
  assert.ok('projects' in back && 'issues' in back)
})

test('beside others only the Owner takes a project out of its initiative and puts it back with Undo', () => {
  for (const [role, changes] of [['Owner', true], ['Admin', false], ['Member', false]] as const) {
    const before = { ...state(), workspace: { isShared: true, role } }
    const detached = detachProject(before, 'p')
    assert.ok(detached)
    assert.equal('initiatives' in detached.changes, changes)
    const after = apply(before, detached.changes)
    assert.equal(after.projects.some(x => x.id === 'p'), false)
    const restored = detached.restore(after)
    assert.ok(restored)
    assert.equal('initiatives' in restored, changes)
    assert.deepEqual(apply(after, restored).projects, before.projects)
  }
})

test('a deleted project changes no document that the person may only view', () => {
  const before = state()
  const detached = detachProject(before, 'p', doc => doc.id !== 'd1')
  assert.ok(detached)
  const after = apply(before, detached.changes)
  assert.deepEqual(after.documents, before.documents)
  assert.deepEqual(apply(after, detached.restore(after)).documents, before.documents)
})
