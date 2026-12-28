import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Need as Listed } from '../../../../shared/index.ts'
import type { AccountId } from '../../platform/index.ts'
import { behindNeeds, nowText, nowWithin, readNeeds, type Records } from './needs.ts'

const row = (id: string, more: Partial<Listed>): Listed =>
  ({ id, since: '2026-12-16T10:00:00.000Z', reason: 'waiting', product: 'factory', title: '', key: null, project: 'portal', path: '/', step: '', count: 1, issue: null, session: null, run: null, ...more })

const asked: unknown[] = []
const reader = (rows: Listed[]) => readNeeds({ zone: async () => null, list: async () => rows }, {
  closedIssues: async () => new Set<string>(),
  list: (async (_accountId: AccountId, _collection: string, options: unknown) => {
    asked.push(options)
    return [{ collection: 'projects', id: 'portal', data: { name: 'Client portal' }, rev: 1, deleted: false }, { collection: 'projects', id: 'crm', data: { name: 'CRM' }, rev: 1, deleted: false }]
  }) as never,
} as Partial<Records> as Records, { latest: async () => [], closedRuns: async () => new Set<string>() })

test('a row without an id names its project, so the same row of two projects can be told apart', async () => {
  const rows = [row('a', { title: '2 new pieces of feedback', step: 'Read and sort' }), row('b', { title: '2 new pieces of feedback', step: 'Read and sort', project: 'crm' }), row('c', { title: 'Tidy the logs', key: 'WO-3', step: 'Build it' })]
  assert.equal(nowText(await reader(rows).list('acct_1' as AccountId)), 'Needs you\n• 2 new pieces of feedback in Client portal: Read and sort\n• 2 new pieces of feedback in CRM: Read and sort\n• WO-3 Tidy the logs: Build it')
  assert.deepEqual(asked.splice(0), [{ ids: ['portal', 'crm'], fields: ['name'] }])
  await reader(rows.slice(2)).list('acct_1' as AccountId)
  assert.deepEqual(asked, [], 'rows with an id need no other read')
})

test('a line reads well when the title is empty or ends a sentence', () => {
  const lines = nowText([
    row('a', { key: 'WO-3', step: 'Build it' }),
    row('b', { key: 'WO-14', title: 'Run the tests twice.', step: 'Keep this lesson?' }),
    row('c', { key: 'WO-15', title: 'Is the total right?', step: 'Answer the agent' }),
    row('d', { key: 'WO-16', title: 'Send it at 9 a.m.' }),
  ]).split('\n').slice(1)
  assert.deepEqual(lines, ['• WO-3 Untitled: Build it', '• WO-14 Run the tests twice: Keep this lesson?', '• WO-15 Is the total right? Answer the agent', '• WO-16 Send it at 9 a.m.'])
})

test('what is behind a row is also read from its run, when neither the row nor its chat names it', async () => {
  const records = { list: async () => [] } as Partial<Records> as Records
  const behind = await behindNeeds(records, { latest: async () => [{ id: 'run-1', issueId: 'ABC-12', documentId: 'doc-1' }] as never }, 'acct_1' as AccountId, [row('a', { session: 'ses-1', run: 'run-1' }), row('b', {})])
  assert.deepEqual([behind('a'), behind('b')], [{ issues: ['ABC-12'], documents: ['doc-1'], runs: ['run-1'], chat: { session: 'ses-1', project: 'portal' } }, { issues: [], documents: [] }])
})

const others = (bullet: string) => [`Needs you\n${bullet} ABC-2 Send the bill: Try again\n${bullet} ABC-3 Pay the rent: Finish it\n${bullet} ABC-4 Q4 deck: Answer Legan`, `Working\n${bullet} ABC-5 Plan: Working`]

test('finished work stands under “To check”, the word Home has for it, for the person and for Legan’s answers', () => {
  const rows = [
    row('a', { reason: 'finished', key: 'ABC-1', title: 'Client memo', step: 'Check the result' }), row('b', { reason: 'failed', key: 'ABC-2', title: 'Send the bill', step: 'Try again' }),
    row('c', { reason: 'due', key: 'ABC-3', title: 'Pay the rent', step: 'Finish it' }), row('d', { key: 'ABC-4', title: 'Q4 deck', step: 'Answer Legan' }), row('e', { reason: 'working', key: 'ABC-5', title: 'Plan', step: 'Working' }),
  ]
  assert.equal(nowText(rows), [...others('•'), 'To check\n• ABC-1 Client memo: Check the result'].join('\n\n'))
  assert.equal(nowWithin(rows, 1000), [...others('-'), 'To check\n- ABC-1 Client memo: finished, ready to check'].join('\n'))
  assert.equal(nowText(rows.slice(0, 1)), 'To check\n• ABC-1 Client memo: Check the result')
})
