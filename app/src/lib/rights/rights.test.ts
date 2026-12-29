import assert from 'node:assert/strict'
import { test } from 'node:test'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
const { logAudit } = await import('../audit.ts')
const { getState, startStore, update } = await import('../store.ts')
const { besideOthers, isOwnChat } = await import('./rights.ts')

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
