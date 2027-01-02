import assert from 'node:assert/strict'
import { test } from 'node:test'
import { searchHits } from './search.ts'

const PAGES = { account: 'Profile', connections: 'Integrations', general: 'Workspace', notifications: 'Notifications', preferences: 'Preferences', import: 'Import', router: 'Router' }
const found = (query: string, has: boolean, builds = has) =>
  Object.entries(PAGES).flatMap(([id, label]) => {
    const hits = searchHits({ id, label }, text => text.toLowerCase().includes(query), builds, { has: () => has })
    return hits ? [[label, ...hits]] : []
  })

test('a signed-in search finds no service, row or word that its pages do not have', () => {
  for (const query of ['outlook', 'microsoft teams', 'dropbox', 'zoom', 'drive', 'calendar', 'fiscal', 'region', 'sheets', 'digest']) assert.deepEqual(found(query, false), [], query)
  assert.deepEqual(found('default home view', false), [['Preferences', 'Default home view']])
  assert.deepEqual(found('delete', false), [['Profile']])
})

test('a workspace that has them still finds them', () => {
  assert.deepEqual(found('zoom', true), [['Integrations', 'Zoom']])
  assert.deepEqual(found('calendar', true), [['Integrations']])
  assert.deepEqual(found('fiscal', true), [['Workspace', 'First month of the fiscal year']])
  assert.deepEqual(found('delete', true), [['Profile'], ['Workspace', 'Delete workspace']])
})

test('what every workspace has is found by its row and by its words', () => {
  assert.deepEqual(found('time zone', false), [['Workspace', 'Time zone']])
  assert.deepEqual(found('connections', false), [['Integrations']])
})

test('Profile is found by "picture" and "photo", though it offers only a color', () => {
  assert.deepEqual(found('picture', false), [['Profile']])
  assert.deepEqual(found('photo', false), [['Profile']])
  assert.deepEqual(found('avatar color', false), [['Profile', 'Avatar color']])
})

test('Profile is found by what a person types to have their data deleted or sent', () => {
  for (const query of ['delete account', 'delete my account', 'export my data', 'privacy']) assert.deepEqual(found(query, false), [['Profile']], query)
  assert.deepEqual(found('your data', false), [['Profile', 'Your data']])
})

test('rows about building software are found only where software is built', () => {
  assert.deepEqual(found('repositories', false, false), [])
  assert.deepEqual(found('repositories', false, true), [['Router', 'Repositories']])
})

test('while Office is closed a search finds no choice that only counts in Office, and finds what moved', () => {
  const closed = (id: string, label: string, query: string) => searchHits({ id, label }, text => text.toLowerCase().includes(query), true, { officeClosed: true, has: () => true })
  assert.equal(closed('preferences', 'Preferences', 'default home view')?.length ?? 0, 0)
  assert.equal(closed('appearance', 'Appearance', 'app sidebar'), null)
  assert.equal(closed('general', 'General', 'fiscal'), null)
  assert.equal(closed('notifications', 'Notifications', 'digest'), null)
  assert.deepEqual(closed('account', 'Profile', 'licenses'), ['Open-source licenses'])
  assert.deepEqual(closed('general', 'General', 'address'), ['Address'])
  assert.deepEqual(closed('preferences', 'Preferences', 'language'), ['Language'])
})
