import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { createReader } from './reading.ts'
import { AT, chat, CLAUDE } from './testing/chat.ts'

test('the Bot reads a result made with an earlier outside text as work with material from others', async t => {
  const c = await chat(t, { ownRuns: true })
  const worker = await c.computer('Office', [CLAUDE], '1.0.0')
  const { accountId, runs: work, files, db, records } = c
  const busy = t.mock.method(c.platform.files, 'open', () => new Readable({ read() { this.destroy(new Error('Busy')) } }))
  const { id } = await files.put(accountId, { source: 'channel', name: 'report.docx', body: readFileSync(new URL('./fixtures/report.docx', import.meta.url)) })
  assert.equal((await files.text(accountId, id))?.status, 'waiting')
  busy.mock.restore()
  const sessionId = 'ses-report'
  const send = async (message: string, inputs: { fileId: typeof id; path: string }[]) => {
    const made = await work.start(accountId, { startedBy: accountId, sessionId, machineId: worker.machineId, agent: 'claude', message, inputs })
    const [run] = await worker.poll()
    assert.ok(run)
    assert.equal(await worker.report(run, [{ type: 'started' }, { type: 'done', text: 'Ready', files: [] }]), 200)
    return { made, run }
  }
  await send('Read', [{ fileId: id, path: 'inputs/report.docx' }])
  c.at(60_000)
  assert.equal((await files.text(accountId, id))?.status, 'ok')
  await worker.beat()
  const { made, run } = await send('Continue', [])
  assert.ok(run.inputs.some(f => f.path === 'inputs/report.docx.txt'))
  const put = async (collection: string, key: string, data: Record<string, unknown>) => {
    const [result] = await records.mutate(accountId, 'server:workspace', [{ mutationId: 'workspace:' + key, op: 'put', collection, id: key, data }])
    assert.equal(result?.status, 'applied')
  }
  const { id: resultId } = await files.put(accountId, { source: 'run', name: 'result.md', body: Buffer.from('Ready') })
  await put('issues', 'ISS-1', { title: 'Summary', status: 'done' })
  await put('activity', 'act-1', { issue: 'ISS-1', kind: 'comment', who: 'legan', text: 'Ready', at: AT.toISOString(), replies: [], run: made.id, session: sessionId, attach: [{ fileId: resultId, path: 'result.md', name: 'result.md' }] })
  const reader = createReader({ files, db, work, records, documents: { markdown: async () => [], slideWords: () => '', unjudged: async () => [], usedWeb: async () => new Map(), markedProposal: async () => false }, decks: { outline: async () => [] } })
  const page = await reader.read({ workspace: accountId, person: accountId }, 'ISS-1', { file: null, from: 0 })
  assert.ok(page?.text.includes(`File ${resultId}`))
  assert.equal(page?.ownOnly, false)
  assert.equal((await work.cleanSessions(accountId, [sessionId])).has(sessionId), false)
})
