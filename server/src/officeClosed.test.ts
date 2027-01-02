import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workspaceSwitch } from './platform/testing/index.ts'
import type { Person } from './testing/addresses.ts'
import { invitedWorkspace } from './testing/invited.ts'

const session = async (who: Person, headers: Record<string, string>) => {
  Object.assign(who.headers, headers)
  return who.ok<{ officeClosed?: true }>('GET', '/auth/session')
}

test('the session says that Office is closed only for the workspace that is read, and nothing while it is open', async t => {
  const { owner, member, named, platform } = await invitedWorkspace()
  t.after(() => platform.close())
  const workspace = owner.accountId
  const own = { 'x-legan-account': member.accountId, 'x-legan-workspace': member.accountId }
  const closed = async () => [await session(owner, named(owner)), await session(member, named(member)), await session(member, own)].map(answer => answer.officeClosed)
  assert.ok(!('officeClosed' in await session(owner, named(owner))))
  assert.deepEqual(await closed(), [undefined, undefined, undefined])
  platform.config.office = workspaceSwitch('list', new Set([workspace]))
  assert.deepEqual(await closed(), [undefined, undefined, true])
  platform.config.office = workspaceSwitch('off', new Set())
  assert.deepEqual(await closed(), [true, true, true])
})
