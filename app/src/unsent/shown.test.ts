import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shownAfter, type Answer, type Shown } from './shown.ts'

const as = (id: string): Answer => ({ ok: true, status: 200, data: { account: { id, email: `${id}@example.com` } } })
const refused = (status: number): Answer => ({ ok: false, status, code: 'x', retryAfter: 0, message: '', suggestion: null })
const NETWORK: Answer = { ok: false, status: 0, code: 'network' }
const textOf = (account: string) => [{ store: 'composerDrafts' as const, id: 'comment:1', text: `Words of ${account}` }]
const listed: Shown = { state: 'signed-in', email: 'one@example.com', left: textOf('one') }

test('a look that fails keeps the text that is already shown, and says so only when nothing is shown', () => {
  for (const answer of [NETWORK, refused(503), refused(429)]) {
    assert.deepEqual(shownAfter(listed, answer, textOf), listed)
    assert.deepEqual(shownAfter({ state: 'checking' }, answer, textOf), { state: 'failed' })
  }
})

test('a signed-out answer and another account take the text away at once', () => {
  assert.deepEqual(shownAfter(listed, refused(401), textOf), { state: 'signed-out' })
  assert.deepEqual(shownAfter(listed, as('two'), textOf), { state: 'signed-in', email: 'two@example.com', left: textOf('two') })
})
