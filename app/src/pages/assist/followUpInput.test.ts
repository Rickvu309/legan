import { test } from 'node:test'
import assert from 'node:assert/strict'
import { followUpInput } from './followUpInput.ts'

type FollowUp = Parameters<typeof followUpInput>[0]

const session: FollowUp['session'] = { id: 'ses-1', issue: 'ADV-1', project: null, agent: 'claude', model: null }
const run: FollowUp['run'] = { agent: 'claude', model: 'sonnet' }

test('a follow-up’s run request carries the documents and files added to the reply', () => {
  const input = followUpInput({ session, run, requestId: 'req-1', documentId: 'deck-1', message: 'Check it', machineId: 'mach-1',
    sources: ['doc-2', 'deck-1', 'doc-2', null], files: [{ fileId: 'file-1', name: 'Send dates.csv' }, { name: 'not ready' }] })
  assert.deepEqual(input.sources, ['doc-2'])
  assert.deepEqual(input.files, [{ fileId: 'file-1' }])
  assert.equal(input.documentId, 'deck-1')
  assert.equal(input.model, 'sonnet')
})

test('a follow-up with nothing added sends neither field', () => {
  const input = followUpInput({ session, run, requestId: 'req-2', documentId: null, message: 'Again', machineId: 'mach-1' })
  assert.equal('sources' in input, false)
  assert.equal('files' in input, false)
  assert.equal('tool' in input, false)
})

test('a follow-up that starts a ready-made tool names it with its template', () => {
  const input = followUpInput({ session, run, requestId: 'req-3', documentId: null, message: 'Proposal', machineId: 'mach-1', tool: { id: 'proposal', template: 'lease' } })
  assert.deepEqual(input.tool, { id: 'proposal', template: 'lease' })
})
