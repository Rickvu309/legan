import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SpecRevision } from '../../../../../shared/index.ts'
import { whatChanged } from './revisionWords.ts'

const revision = (fields: Partial<SpecRevision> = {}): SpecRevision => ({
  id: 'r:1', kind: 'requirement', of: 'r', key: 'REQ-1', project: 'p', n: 1, title: 'Reminders', criteria: [{ id: 'a', text: 'One email' }, { id: 'b', text: 'Not twice' }], requirements: [], mark: 'm1', at: '', by: 'me', cause: 'approved', ...fields,
})

test('one line says what changed since the revision before', () => {
  assert.equal(whatChanged(undefined, revision()), 'First revision')
  assert.equal(whatChanged(revision(), revision({ mark: 'm2' })), 'Text edited')
  assert.equal(whatChanged(revision(), revision({ mark: 'm2', title: 'Remind', criteria: [{ id: 'a', text: 'Two emails' }, { id: 'c', text: 'x' }, { id: 'd', text: 'y' }] })), 'New title, 2 criteria added, 1 criterion edited, 1 criterion removed')
  assert.equal(whatChanged(revision(), revision({ mark: 'm2', requirements: [{ id: 'q', revision: 1 }] })), 'Requirements changed')
  assert.equal(whatChanged(revision(), revision()), 'No change in the text')
})
