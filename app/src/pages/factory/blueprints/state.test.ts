import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Blueprint, Requirement } from '../../../../../shared/index.ts'
import { markOf } from '../kit/spec.ts'
import { blueprintState, changedSentence, freezesSentence, marksOf, toggleLink } from './state.ts'

const base = { project: 'portal', body: [{ id: 'b1', type: 'p' as const, text: 'Một việc chạy hằng đêm.' }], createdAt: '2026-12-20T00:00:00.000Z' }
const requirement = (n: number, extra: Partial<Requirement> = {}): Requirement =>
  ({ ...base, id: `r${n}`, key: `REQ-${n}`, title: `Requirement ${n}`, criteria: [{ id: `c${n}`, text: 'It works.' }], revision: null, revisionMark: null, ...extra })
const draft = (extra: Partial<Blueprint> = {}): Blueprint =>
  ({ ...base, id: 'b', key: 'BP-1', title: 'Reminder job', requirements: ['r1'], revision: null, revisionMark: null, approved: null, ...extra })

function approved(blueprint: Blueprint, requirements: Requirement[], n = 1) {
  const mark = markOf(blueprint)
  const kept = [{ id: `${blueprint.id}:${n}`, mark }, ...requirements.map(r => ({ id: `${r.id}:${n}`, mark: markOf(r) }))]
  const pins = requirements.map(r => ({ id: r.id, revision: n }))
  return { blueprint: { ...blueprint, revision: n, revisionMark: mark, approved: { revision: n, at: base.createdAt, by: 'an', requirements: pins } }, kept }
}

test('approve says what is missing, in the order a person fixes it', () => {
  const one = requirement(1)
  const why = (b: Partial<Blueprint>, r: Requirement[] = [one]) => blueprintState(draft(b), r, []).blocked
  assert.equal(why({ requirements: [] }), 'Link a requirement first.')
  assert.equal(why({ body: [{ id: 'b1', type: 'p', text: ' ' }] }), 'Write how it will be built first.')
  assert.equal(why({}, [requirement(1, { criteria: [{ id: 'c', text: ' ' }] })]), 'REQ-1 has no acceptance criteria yet.')
  assert.equal(why({}, [requirement(1, { archivedAt: base.createdAt })]), 'REQ-1 is archived. Remove the link first.')
  assert.equal(why({}, []), 'A linked requirement is gone. Remove the link first.')
  assert.equal(why({}), null)
})

test('an edit to the text, the links or a requirement ends "Approved", and undoing it brings it back', () => {
  const one = requirement(1), two = requirement(2)
  const { blueprint, kept } = approved(draft(), [one])
  const words = (b: Blueprint, r: Requirement[]) => blueprintState(b, r, kept).words
  assert.equal(words(blueprint, [one, two]), 'Approved')
  assert.equal(words({ ...blueprint, title: 'Another job' }, [one]), 'Edited since revision 1')
  assert.equal(words(blueprint, [{ ...one, title: 'Changed' }]), 'Edited since revision 1')
  const linked = { ...blueprint, requirements: toggleLink(blueprint, 'r2', [one, two]) }
  assert.deepEqual(blueprintState(linked, [one, two], kept).linked.map(r => r.words), ['Revision 1', 'Added since revision 1'])
  assert.equal(words({ ...linked, requirements: toggleLink(linked, 'r2', [one, two]) }, [one, two]), 'Approved')
})

test('a requirement frozen again by another blueprint still shows as changed here', () => {
  const one = requirement(1)
  const { blueprint, kept } = approved(draft(), [one])
  const later = { ...one, title: 'Changed' }
  const mark = markOf(later)
  const state = blueprintState(blueprint, [{ ...later, revision: 2, revisionMark: mark }], [...kept, { id: 'r1:2', mark }])
  assert.deepEqual([state.state, state.moved.map(r => r.words)], ['edited', ['Edited since revision 1']])
  assert.equal(changedSentence(state, 1), 'REQ-1 changed since you approved this. Work orders keep using the approved revisions until you approve again.')
})

test('an approved revision that is not here never counts as approved', () => {
  const one = requirement(1)
  const { blueprint } = approved(draft(), [one])
  assert.equal(blueprintState(blueprint, [one], []).state, 'edited')
})

test('links keep the order of the keys, so taking one out and putting it back changes nothing', () => {
  const all = [requirement(2), requirement(10), requirement(1)]
  const both = draft({ requirements: ['r1', 'r2', 'r10'] })
  const without = { ...both, requirements: toggleLink(both, 'r1', all) }
  assert.deepEqual(toggleLink(without, 'r1', all), ['r1', 'r2', 'r10'])
})

test('approve sends the marks of the blueprint and of every requirement on the page', () => {
  const one = requirement(1)
  const b = draft()
  const { linked } = blueprintState(b, [one], [])
  assert.deepEqual(marksOf(b, linked), { b: markOf(b), r1: markOf(one) })
  assert.equal(freezesSentence(linked), 'Freezes this blueprint and REQ-1 as they are now.')
  const two = blueprintState(draft({ requirements: ['r1', 'r2'] }), [one, requirement(2)], [])
  assert.equal(freezesSentence(two.linked), 'Freezes this blueprint, REQ-1 and REQ-2 as they are now.')
})

test('archiving a linked requirement leaves the blueprint approved, and an edit before that still shows', () => {
  const one = requirement(1)
  const { blueprint, kept } = approved(draft(), [one])
  const archivedAt = base.createdAt
  assert.equal(blueprintState(blueprint, [{ ...one, archivedAt }], kept).state, 'approved')
  assert.equal(blueprintState(blueprint, [{ ...one, title: 'Changed', archivedAt }], kept).state, 'edited')
})
