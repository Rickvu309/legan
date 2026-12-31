import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppState } from '../../lib/store.ts'
import { mayConnect, phoneIn } from './welcome.ts'

test('who may connect Telegram here is invited to, until it is connected', () => {
  assert.equal(phoneIn({ connected: false, mayConnect: true }), 'invite')
  assert.equal(phoneIn({ connected: true, mayConnect: true }), 'connected')
})

test('who may not connect Telegram here reads nothing about it', () => {
  for (const connected of [false, true]) assert.equal(phoneIn({ connected, mayConnect: false }), null)
})

test('beside others only the Owner may connect here, and alone everybody may', () => {
  const as = (isShared: boolean, role: string) => ({ workspace: { isShared, role } }) as unknown as Pick<AppState, 'workspace'>
  for (const state of [as(false, 'Owner'), as(true, 'Owner')]) assert.equal(mayConnect(state), true)
  for (const role of ['Admin', 'Member', 'Guest']) assert.equal(mayConnect(as(true, role)), false)
})
