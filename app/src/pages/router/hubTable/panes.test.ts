import assert from 'node:assert/strict'
import test from 'node:test'
import type { Week } from '../hubTokens.ts'
import { detailsMovedTo } from '../moved.ts'
import { actionOf, approvedOn, dialogAt, isSame, openOf, paneAt, questionOf, usedIn, type Pane } from './panes.ts'

test('a pane has an address, and an address that names nothing opens none', () => {
  const panes: Pane[] = [{ is: 'hub', id: null }, { is: 'computer', id: 'laptop' }, { is: 'account', id: 'claude/mark/one:two' }]
  for (const pane of panes) assert.deepEqual(paneAt(openOf(pane), 'desktop'), pane)
  assert.deepEqual(paneAt('computer:desktop', 'desktop'), { is: 'hub', id: null })
  for (const open of [undefined, '', 'computer:', 'teammate:laptop', 'computer']) assert.equal(paneAt(open, 'desktop'), null)
  assert.equal(isSame(panes[1]!, { is: 'account', id: 'laptop' }), false)
  assert.equal(isSame(panes[1]!, { is: 'computer', id: 'laptop' }), true)
  assert.equal(isSame(null, panes[0]!), false)
})

test('the address opens only a dialog that fits the hub as it is now', () => {
  assert.deepEqual(['counts', 'invite', 'restart', 'off', 'on', undefined, 'toString', 'delete'].map(show => dialogAt(show, true, true)), ['counts', 'invite', 'restart', 'off', null, null, null, null])
  assert.deepEqual(['counts', 'invite', 'restart', 'off', 'on'].map(show => dialogAt(show, false, false)), ['counts', null, null, null, 'on'])
  assert.deepEqual((['on', 'restart', 'off', 'counts', 'invite'] as const).map(actionOf), ['hub_on', 'hub_restart', 'hub_off', null, null])
  assert.deepEqual((['hub_on', 'hub_restart', 'hub_off'] as const).map(questionOf), ['on', 'restart', 'off'])
})

test('an old address of the details leads to the same thing on the hub’s page', () => {
  assert.deepEqual([undefined, 'computers', 'accounts', 'teammates', 'tokens', 'toString'].map(part => detailsMovedTo('desk/top', part)), [
    '/router/hub/desk%2Ftop', '/router/hub/desk%2Ftop', '/router/hub/desk%2Ftop', '/router/hub/desk%2Ftop?open=hub&part=teammates', '/router/hub/desk%2Ftop?show=counts', '/router/hub/desk%2Ftop',
  ])
})

const row = (caller: string | null, account: string, tokens: number | null, requests = 10) => ({
  day: '2026-12-15', caller, account, model: 'one', kind: null, requests, ...(tokens === null ? { fresh: null, cached: null, written: null, output: null, notCounted: requests } : { fresh: tokens, cached: 0, written: 0, output: 0, notCounted: 0 }),
}) as unknown as Week['rows'][number]
const week = (rows: Week['rows']): Week => ({
  from: '2026-12-14', first: '2026-12-02', rows, accounts: [{ id: 'deepseek', name: 'DeepSeek' }, { id: 'glm', name: 'GLM' }],
  callers: [{ id: 'join-old', name: 'Laptop', machine: 'laptop' }, { id: 'join-new', name: 'Laptop', machine: 'laptop' }, { id: 'join-studio', name: 'Studio', machine: 'studio' }],
}) as unknown as Week
const ALL = week([row('join-old', 'deepseek', 100), row('join-new', 'deepseek', 200), row('join-new', 'glm', 100), row('join-studio', 'glm', 600)])

test('a computer keeps its counts when it joined again, and each pane counts only its own', () => {
  const laptop = usedIn(ALL, { is: 'computer', id: 'laptop' })
  assert.deepEqual([laptop.requests, laptop.tokens, laptop.notCounted], [30, 400, 0])
  assert.deepEqual(laptop.shares.map(({ name, percent }) => [name, percent]), [['DeepSeek', '75%'], ['GLM', '25%']])
  const glm = usedIn(ALL, { is: 'account', id: 'glm' })
  assert.deepEqual([glm.requests, glm.tokens, glm.shares.map(({ percent }) => percent)], [20, 700, ['86%', '14%']])
  assert.deepEqual([usedIn(ALL, { is: 'hub', id: null }).tokens, usedIn(ALL, { is: 'account', id: 'claude' }).requests], [1000, 0])
})

test('a request without counts is said, and is no zero', () => {
  assert.deepEqual(usedIn(week([row('join-studio', 'glm', null)]), { is: 'account', id: 'glm' }), { requests: 10, tokens: null, notCounted: 10, shares: [] })
  assert.deepEqual(usedIn(week([row('join-studio', 'glm', 9_999), row('join-new', 'glm', 1)]), { is: 'account', id: 'glm' }).shares.map(({ percent }) => percent), ['100%', 'Under 1%'])
})

test('the day a computer was let in is read from its join, or left out', () => {
  const now = new Date(2026, 11, 18, 13)
  const stamp = (at: Date) => {
    const digits = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
    return `join_${Array.from({ length: 10 }, (_, i) => digits[Math.floor(at.getTime() / 32 ** (9 - i)) % 32]).join('')}ABCDEFGHJKMNPQRS`
  }
  assert.equal(approvedOn(stamp(new Date(2026, 11, 12, 9)), now), 'Dec 12')
  assert.equal(approvedOn(stamp(new Date(2027, 0, 1)), now), null)
  for (const join of [null, 'join-laptop', 'join_SHORT']) assert.equal(approvedOn(join, now), null)
})
