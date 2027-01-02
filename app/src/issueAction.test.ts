import test from 'node:test'
import assert from 'node:assert/strict'
import { issueOnDemand } from './issueAction.ts'
import { actions } from './shell/actions.ts'
import { getState, startStore, update } from './lib/store.ts'

globalThis.location ??= { search: '?in' } as Location

function setup() {
  startStore([])
  const gate = Promise.withResolvers<void>()
  const opened: unknown[] = []
  const open = issueOnDemand(() => gate.promise, () => assert.fail('loading failed'))
  actions.newIssue = open
  const loaded = () => {
    actions.newIssue = options => opened.push(options)
    gate.resolve()
  }
  return { open, loaded, opened }
}

test('the first click opens the issue editor once with the requested team after loading', async () => {
  const { open, loaded, opened } = setup()
  const first = open({ team: 'ale' })
  await open()
  assert.deepEqual(opened, [])
  loaded()
  await first
  assert.deepEqual(opened, [{ team: 'ale' }])
})

for (const change of [{ signedIn: false }, { me: 'other' }, { email: 'another@example.test' }, { workspace: 'elsewhere' }]) {
  test(`an issue waits only while the same session is active when ${Object.keys(change)[0]} changes`, async () => {
    const { open, loaded, opened } = setup()
    const first = open({ team: 'ale' })
    update({ session: { ...getState().session, ...change } })
    loaded()
    await first
    assert.deepEqual(opened, [])
  })
}

test('an unavailable editor can be opened on the next click', async t => {
  startStore([])
  const failed = t.mock.fn()
  const opened = t.mock.fn()
  const open = issueOnDemand(async () => {
    if (!failed.mock.callCount()) throw new Error('offline')
    actions.newIssue = opened
  }, failed)
  await open()
  assert.equal(failed.mock.callCount(), 1)
  await open()
  assert.equal(opened.mock.callCount(), 1)
})
