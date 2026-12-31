import assert from 'node:assert/strict'
import test from 'node:test'
import { api } from '../../lib/remote/index.ts'
import { getState, startStore, update } from '../../lib/store.ts'
import { readConversation } from './readConversation.ts'
import { talkFor } from './talkPlace.ts'

test('a failed request leaves the answer unknown, so the next opening of the panel asks again', async t => {
  globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
  startStore([])
  let asked = 0
  t.mock.method(api(), 'request', async () => {
    asked++
    if (asked === 1) throw new TypeError('offline')
    return { on: true }
  })
  const opening = () => talkFor({ item: false, type: undefined, quoted: false }, getState().conversation, true)
  assert.deepEqual(await Promise.all([readConversation(), readConversation()]), [null, null])
  assert.deepEqual([asked, getState().conversation, opening()], [1, undefined, 'asking'])
  assert.equal(await readConversation(), true)
  assert.deepEqual([asked, getState().conversation, opening()], [2, true, 'on'])
})

test('a joined workspace does not request the Owner’s conversation', async t => {
  globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
  startStore([])
  const request = t.mock.method(api(), 'request', async () => ({ on: true }))
  for (const role of ['Admin', 'Member'] as const) {
    update({ workspaceInvites: role === 'Admin', workspace: { ...getState().workspace, role, isShared: true } })
    assert.equal(await readConversation(), false)
    assert.equal(getState().conversation, undefined)
  }
  assert.equal(request.mock.callCount(), 0)
})

test('the same answer says whether the workspace has sub-agents, and an answer without it means no', async t => {
  startStore([])
  const answers = [{ on: true, subagents: true }, { on: true }]
  t.mock.method(api(), 'request', async () => answers.shift())
  const seen: unknown[] = []
  for (let i = 0; i < 2; i++) {
    await readConversation()
    seen.push(getState().subagentsHere)
  }
  assert.deepEqual(seen, [true, false])
})
