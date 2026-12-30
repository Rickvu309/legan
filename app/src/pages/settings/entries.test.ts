import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppState } from '../../lib/store.ts'
import { mayOpen } from './entries.ts'

const as = (isShared: boolean, role: string) => ({ workspace: { isShared, role } }) as unknown as Pick<AppState, 'workspace'>
const OWNERS = ['connections', 'email', 'telegram', 'import', 'factory']

test('alone, and for the Owner beside others, every settings page is offered', () => {
  for (const state of [as(false, 'Owner'), as(true, 'Owner')]) for (const id of [...OWNERS, 'labels']) assert.equal(mayOpen(id, state), true)
})

test('beside others Integrations, Email, Telegram, Import and Factory are offered to nobody but the Owner', () => {
  for (const role of ['Admin', 'Member', 'Guest']) {
    for (const id of OWNERS) assert.equal(mayOpen(id, as(true, role)), false)
    for (const id of ['labels', 'members', 'router']) assert.equal(mayOpen(id, as(true, role)), true)
  }
})
