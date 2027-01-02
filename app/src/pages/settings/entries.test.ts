import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppState } from '../../lib/store.ts'
import { crumbsAt, entryAt, mayOpen, shownGroups } from './entries.ts'

type Viewer = Pick<AppState, 'workspace' | 'officeClosed'>

const as = (isShared: boolean, role: string, officeClosed = false) => ({ workspace: { isShared, role }, officeClosed }) as unknown as Viewer
const OWNERS = ['connections', 'email', 'telegram', 'import', 'factory']
const seen = (state: Viewer & { agentsListed?: boolean }) => Object.fromEntries(shownGroups(state).map(g => [g.group ?? '', g.items.map(i => i.label)]))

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
  const groups = shownGroups(as(false, 'Owner'))
  assert.deepEqual(groups.map(g => g.group), [undefined, 'My account', 'Workspace', 'Office', 'Factory'])
  const to = Object.fromEntries(groups.flatMap(g => g.items).map(i => [i.label, i.to]))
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

test('while Office is closed an Owner sees Account, Workspace and Factory, and no page that only counts in Office', () => {
  const owner = seen(as(true, 'Owner', true))
  assert.deepEqual(Object.keys(owner), ['Account', 'Workspace', 'Factory'])
  assert.deepEqual(owner['Account'], ['Profile', 'Preferences', 'Notifications', 'Appearance'])
  assert.deepEqual(owner['Workspace']!.slice(0, 5), ['General', 'Members', 'Teams', 'Computers', 'Import'])
  assert.deepEqual(owner['Factory'], ['AI & agents', 'Documents', 'Software factory'])
})

test('while Office is closed an Admin and a Member see neither Import nor Software factory', () => {
  for (const role of ['Admin', 'Member']) {
    const other = seen(as(true, role, true))
    assert.deepEqual(other['Workspace']!.slice(0, 4), ['General', 'Members', 'Teams', 'Computers'], role)
    assert.ok(!other['Workspace']!.includes('Import'), role)
    assert.deepEqual(other['Factory'], ['AI & agents', 'Documents'], role)
  }
})

test('Connected agents is in the menu of everyone, with Office open or closed, and only while agents can connect', () => {
  for (const officeClosed of [false, true]) for (const role of ['Owner', 'Member']) {
    const state = as(true, role, officeClosed)
    const group = officeClosed ? 'Account' : 'My account'
    assert.ok(!seen(state)[group]!.includes('Connected agents'))
    assert.equal(seen({ ...state, agentsListed: true })[group]!.at(-1), 'Connected agents')
  }
  assert.deepEqual(crumbsAt('/settings/connected-agents', as(true, 'Member', true)), [{ label: 'Account', to: '/settings/account' }, { label: 'Connected agents' }])
})

test('every page below a page belongs to the entry that leads to it', () => {
  const at = { '/person/one': 'members', '/invitation/one': 'members', '/teams': 'teams', '/settings/teams/one': 'teams', '/settings/import/map': 'import', '/settings/audit': 'security', '/settings/workspace': 'general' }
  for (const [path, entry] of Object.entries(at)) assert.equal(entryAt(path), entry, path)
})

test('the title bar names the group and the page, and the group leads to the first page the person may open', () => {
  const owner = as(true, 'Owner', true)
  assert.deepEqual(crumbsAt('/members', owner), [{ label: 'Workspace', to: '/settings/workspace' }, { label: 'Members' }])
  assert.deepEqual(crumbsAt('/person/one', owner, 'Lan'), [{ label: 'Workspace', to: '/settings/workspace' }, { label: 'Members', to: '/members' }, { label: 'Lan' }])
  assert.deepEqual(crumbsAt('/settings/preferences', owner), [{ label: 'Account', to: '/settings/account' }, { label: 'Preferences' }])
  assert.deepEqual(crumbsAt('/settings/factory', as(true, 'Member', true)), [{ label: 'Factory', to: '/settings/agents' }, { label: 'Software factory' }])
  assert.deepEqual(crumbsAt('/settings/no-such-page', owner), [])
})
