import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkspaceSettings } from '../../../../shared/index.ts'
import { workspaceZone } from './workspaceZone.ts'

const zones = ['America/New_York', 'Asia/Saigon', 'Europe/London']

function picker(workspace?: Partial<WorkspaceSettings>) {
  const writes: Partial<WorkspaceSettings>[] = []
  const row = workspaceZone(workspace, zones, (group, changes) => {
    assert.equal(group, 'workspace')
    writes.push(changes)
  })
  return { row, writes }
}

test('the workspace shows its saved time zone once with spaces in the city name', () => {
  const { row } = picker({ timeZone: 'America/New_York' })
  assert.equal(row.value, 'America/New_York')
  assert.equal(row.description, 'Decides when work is due on Home. Legan’s notices use it too, unless you choose another time zone in Bot settings.')
  assert.deepEqual(row.options.filter(option => option.value === row.value), [
    { value: 'America/New_York', label: 'America/New York' },
  ])
})

test('the picker shows UTC when the workspace has no saved time zone', () => {
  for (const workspace of [undefined, {}, { timeZone: '' }]) {
    const { row, writes } = picker(workspace)
    assert.equal(row.description, 'No time zone chosen. Work on Home is due by UTC, which is London time in winter.')
    assert.equal(row.value, 'UTC')
    assert.deepEqual(row.options.find(option => option.value === row.value), { value: 'UTC', label: 'UTC' })
    assert.deepEqual(writes, [])
  }
})

test('an unreadable time zone shows the UTC default without changing the workspace', () => {
  const { row, writes } = picker({ timeZone: 'unknown' })
  assert.equal(row.description, 'No time zone chosen. Work on Home is due by UTC, which is London time in winter.')
  assert.equal(row.value, 'UTC')
  assert.ok(!row.options.some(option => option.value === 'unknown'))
  assert.deepEqual(writes, [])
})

test('opening an old time zone label shows its real zone without saving it', () => {
  assert.equal(picker({ timeZone: 'Berlin' }).row.value, 'Europe/Berlin')
  assert.equal(picker({ timeZone: 'Berlin (GMT+2)' }).row.value, 'Europe/Berlin')
  const workspace = { timeZone: 'Ho Chi Minh City (GMT+7)' }
  const { row, writes } = picker(workspace)
  assert.equal(row.value, 'Asia/Ho_Chi_Minh')
  assert.equal(row.description, 'Decides when work is due on Home. Legan’s notices use it too, unless you choose another time zone in Bot settings.')
  assert.deepEqual(row.options.find(option => option.value === row.value), {
    value: 'Asia/Ho_Chi_Minh', label: 'Asia/Ho Chi Minh',
  })
  assert.equal(workspace.timeZone, 'Ho Chi Minh City (GMT+7)')
  assert.deepEqual(writes, [])
})

test('a saved time zone stays in the picker when the browser lists a different name', () => {
  const { row } = picker({ timeZone: 'Asia/Ho_Chi_Minh' })
  assert.equal(row.value, 'Asia/Ho_Chi_Minh')
  assert.deepEqual(row.options.filter(option => option.value === row.value), [
    { value: 'Asia/Ho_Chi_Minh', label: 'Asia/Ho Chi Minh' },
  ])
  assert.ok(row.options.some(option => option.value === 'Europe/London'))
})

test('picking a time zone changes only that workspace setting', () => {
  const workspace = { fiscalMonth: 'April', region: 'Singapore', timeZone: 'Europe/London' } as const
  const { row, writes } = picker(workspace)
  row.onChange('America/New_York')
  assert.deepEqual(writes, [{ timeZone: 'America/New_York' }])
  assert.deepEqual({ ...workspace, ...writes[0] }, {
    fiscalMonth: 'April', region: 'Singapore', timeZone: 'America/New_York',
  })
})

test('picking a time zone works without previous workspace settings', () => {
  const { row, writes } = picker()
  row.onChange('Europe/London')
  assert.deepEqual(writes, [{ timeZone: 'Europe/London' }])
})
