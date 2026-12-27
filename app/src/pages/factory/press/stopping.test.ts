import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError } from '../../../lib/remote/index.ts'
import { createCalls } from '../calls.ts'
import { sendUntilAnswered } from './sender.ts'
import { stoppedWords } from './words.ts'

test('stop all asks again with the same id after a lost answer, and says stopped only after an answer', async () => {
  const sent: unknown[] = []
  const said: string[] = []
  const saidAtSend: number[] = []
  const calls = createCalls((async (method: string, path: string, { json }: { json: { requestId: string } }) => {
    sent.push([method, path, json.requestId])
    saidAtSend.push(said.length)
    if (sent.length === 1) throw new ApiError({ code: 'network', message: '', status: 0 })
    return { stopped: ['a', 'b', 'c'], removed: ['d'] }
  }) as Parameters<typeof createCalls>[0])
  let made = 0
  const answer = await sendUntilAnswered(requestId => calls.stopAll('portal', { requestId }), { newId: () => `stop-${++made}`, signal: new AbortController().signal, onWaiting: () => {}, wait: async () => {} })
  said.push(stoppedWords(answer))
  assert.deepEqual(sent, [['POST', '/factory/projects/portal/stop-all', 'stop-1'], ['POST', '/factory/projects/portal/stop-all', 'stop-1']])
  assert.deepEqual(saidAtSend, [0, 0])
  assert.deepEqual(said, ['3 stopped, 1 out of the line'])
  assert.deepEqual([[1, 0], [0, 2], [0, 0]].map(([a, b]) => stoppedWords({ stopped: Array(a).fill(''), removed: Array(b).fill('') })), ['1 build stopped', '2 out of the line', 'Nothing was running'])
})
