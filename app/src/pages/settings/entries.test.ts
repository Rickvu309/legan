import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppState } from '../../lib/store.ts'
import { mayOpen, SETTINGS_GROUPS, shownGroups } from './entries.ts'

const as = (isShared: boolean, role: string) => ({ workspace: { isShared, role } }) as unknown as Pick<AppState, 'workspace'>
const OWNERS = ['connections', 'email', 'telegram', 'import', 'factory']
const seen = (state: Pick<AppState, 'workspace'>) => Object.fromEntries(shownGroups(SETTINGS_GROUPS, state).map(g => [g.group ?? '', g.items.map(i => i.label)]))

test('alone, and for the Owner beside others, every settings page is offered', () => {
  for (const state of [as(false, 'Owner'), as(true, 'Owner')]) for (const id of [...OWNERS, 'labels']) assert.equal(mayOpen(id, state), true)
})

test('beside others Integrations, Email, Telegram, Import and Factory are offered to nobody but the Owner', () => {
  for (const role of ['Admin', 'Member', 'Guest']) {
    for (const id of OWNERS) assert.equal(mayOpen(id, as(true, role)), false)
    for (const id of ['labels', 'members', 'router']) assert.equal(mayOpen(id, as(true, role)), true)
  }
})

test('Settings has four groups, and Members and Teams open the one page of each', () => {
  assert.deepEqual(SETTINGS_GROUPS.map(g => g.group), [undefined, 'My account', 'Workspace', 'Office', 'Factory'])
  const to = Object.fromEntries(SETTINGS_GROUPS.flatMap(g => g.items).map(i => [i.label, i.to]))
  assert.equal(to['Members'], '/members')
  assert.equal(to['Teams'], '/teams')
  assert.equal(to['Computers'], '/router')
})

test('the Owner sees every group, and an Admin and a Member see what they can open and no empty group', () => {
  const owner = seen(as(true, 'Owner'))
  assert.deepEqual(Object.keys(owner), ['', 'My account', 'Workspace', 'Office', 'Factory'])
  assert.deepEqual(owner['Workspace']!.slice(0, 5), ['Workspace', 'Members', 'Teams', 'Computers', 'Import'])
  assert.ok(owner['Office']!.includes('Email') && owner['Factory']!.includes('Software factory'))
  for (const role of ['Admin', 'Member']) {
    const other = seen(as(true, role))
    assert.deepEqual(Object.keys(other), ['', 'My account', 'Workspace', 'Office'], role)
    assert.deepEqual(other['Workspace']!.slice(0, 4), ['Workspace', 'Members', 'Teams', 'Computers'], role)
    for (const label of ['Import', 'Integrations', 'Email', 'Telegram', 'Software factory']) assert.ok(!Object.values(other).flat().includes(label), `${role} sees ${label}`)
    assert.ok(other['Office']!.includes('Labels'), role)
  }
})
