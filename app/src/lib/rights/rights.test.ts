import assert from 'node:assert/strict'
import { test } from 'node:test'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
const { logAudit } = await import('../audit.ts')
const { getState, startStore, update } = await import('../store.ts')
const { besideOthers, followed, isOwnChat, may } = await import('./rights.ts')

startStore([])
const place = (isShared: boolean) => update(s => ({ workspace: { ...s.workspace, isShared } }))

test('alone every chat is the person’s own, beside others only the marked one', () => {
  place(false)
  assert.deepEqual([besideOthers(), isOwnChat({ id: 'a' }), isOwnChat(null)], [false, true, true])
  place(true)
  assert.equal(besideOthers(), true)
  for (const [chat, own] of [[{ id: 'a' }, false], [{ id: 'a', mine: false }, false], [{ id: 'a', mine: 'yes' }, false], [{ id: 'a', mine: true }, true], [null, false]] as const) assert.equal(isOwnChat(chat), own)
})

test('the page writes the audit line only alone', () => {
  update({ auditLog: [] })
  place(true)
  logAudit('acct_1', 'Changed status to Done', 'A-1')
  assert.deepEqual(getState().auditLog, [])
  place(false)
  logAudit('mv', 'Changed status to Done', 'A-1')
  assert.deepEqual(getState().auditLog.map(line => [line.actor, line.event, line.issue]), [['mv', 'Changed status to Done', 'A-1']])
})

test('alone everything may be written, beside others each role has its own part', () => {
  const kinds = ['labels', 'labelGroups', 'labelMeta', 'templates', 'documentTemplates', 'workspace', 'region', 'pins', 'importJob', 'initiatives', 'teamHome', 'accessRequests', 'subscriptions'] as const
  const allowed = (isShared: boolean, role?: 'Owner' | 'Admin' | 'Member') => {
    update(s => ({ workspace: { ...s.workspace, isShared, role } as typeof s.workspace }))
    return kinds.flatMap(kind => (['create', 'change', 'delete'] as const).filter(action => may(kind, action)).map(action => `${kind} ${action}`))
  }
  const all = kinds.flatMap(kind => ['create', 'change', 'delete'].map(action => `${kind} ${action}`))
  const nobody = (one: string) => /^(accessRequests|subscriptions) /.test(one)
  const owners = (one: string) => /^(workspace|region|pins|importJob|initiatives) /.test(one)
  assert.deepEqual(allowed(false, 'Owner'), all)
  assert.deepEqual(allowed(false), all)
  assert.deepEqual(allowed(true, 'Owner'), all.filter(one => !nobody(one)))
  assert.deepEqual(allowed(true, 'Admin'), all.filter(one => !nobody(one) && !owners(one)))
  assert.deepEqual(allowed(true, 'Member'), ['labels create', 'teamHome create', 'teamHome change', 'teamHome delete'])
  assert.deepEqual(allowed(true), [])
})

test('an issue says that somebody follows it only alone', () => {
  place(false)
  assert.deepEqual(followed(), { subscribed: true })
  place(true)
  assert.deepEqual(followed(), {})
})

test('beside others feedback may be changed by whoever has Factory, whatever the role', () => {
  for (const role of ['Owner', 'Admin', 'Member'] as const) {
    for (const workspaceFactory of [true, false]) {
      update(s => ({ workspace: { ...s.workspace, isShared: true, role }, workspaceFactory }))
      assert.deepEqual([may('feedback', 'change'), may('feedbackThemes', 'change'), may('feedback', 'create')], [workspaceFactory, workspaceFactory, false], `${role} ${workspaceFactory}`)
    }
  }
  update({ workspaceFactory: undefined })
})
