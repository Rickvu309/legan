import assert from 'node:assert/strict'
import { test } from 'node:test'
import { textLeft } from '../lib/remote/leftText.ts'
import { nameOf } from './names.ts'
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

test('text kept in New issue under Chat and Code stands in the list as a message to Legan', () => {
  const box = new Map([['legan.drafts.one.acct_1.composerDrafts.work:new-issue', JSON.stringify({ composerDrafts: { 'work:new-issue': 'Compare the three offers' } })]])
  const storage = { get length() { return box.size }, key: (i: number) => [...box.keys()][i] ?? null, getItem: (key: string) => box.get(key) ?? null, setItem: (key: string, text: string) => void box.set(key, text), removeItem: (key: string) => void box.delete(key) }
  assert.deepEqual(textLeft(storage, 'acct_1').map(left => [nameOf(left), left.text]), [['Message to Legan', 'Compare the three offers']])
})

test('an unfinished comment or update in Activity is named by what it is on', () => {
  const named = (id: string) => nameOf({ store: 'composerDrafts', id, text: 'Half a sentence' })
  assert.deepEqual(['comment:project', 'update:project', 'comment:initiative', 'update:initiative'].map(on => named(`activity:${on}:p`)),
    ['Comment on a project', 'Update on a project', 'Comment on an initiative', 'Update on an initiative'])
})
