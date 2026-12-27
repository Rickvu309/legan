import assert from 'node:assert/strict'
import { test } from 'node:test'
import { outboxMessages } from '../../platform/testing/index.ts'
import { claimedRun, setup } from './testing/setup.ts'

for (const [what, sent, converts] of [
  ['a report', { path: 'report.md', draft: false }, true],
  ['a deck', { path: 'deck.json', draft: false }, true],
  ['another file', { path: 'data/report.md', draft: false }, false],
  ['no file', null, false],
  ['only the draft of a report', { path: 'report.md', draft: true }, true],
] as const) {
  test(`the message about a run that ended with ${what} says ${converts ? 'that a file is converted' : 'that no file is converted'}`, async () => {
    const s = await setup()
    const { token, spec } = await claimedRun(s)
    const files: string[] = []
    if (sent) {
      const form = new FormData()
      form.set('leaseToken', spec.leaseToken)
      form.set('path', sent.path)
      if (sent.draft) form.set('draft', '1')
      form.set('file', new Blob(['text']), sent.path)
      const res = await s.app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form })
      assert.equal(res.status, 200)
      files.push(((await res.json()) as { fileId: string }).fileId)
    }
    if (sent?.draft) {
      s.platform.clock.advance(61_000)
      await s.runs.sweep()
    } else assert.equal((await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'done', text: 'Done.', files }])).status, 200)
    const told = (await outboxMessages(s.platform)).filter(({ topic }) => topic.startsWith('runs.settled.')).map(({ key, payload }) => [key, (payload as { converts?: boolean }).converts])
    assert.deepEqual(told, sent?.draft ? [[`${spec.id}:draft`, true]] : [[spec.id, converts], [spec.id, converts]])
  })
}
