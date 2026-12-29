import assert from 'node:assert/strict'
import { test } from 'node:test'
import { searchHits } from './search.ts'

const PAGES = { account: 'Profile', connections: 'Integrations', general: 'Workspace', notifications: 'Notifications', preferences: 'Preferences', import: 'Import', router: 'Router' }
const found = (query: string, has: boolean, builds = has) =>
  Object.entries(PAGES).flatMap(([id, label]) => {
    const hits = searchHits({ id, label }, text => text.toLowerCase().includes(query), builds, () => has)
    return hits ? [[label, ...hits]] : []
  })

test('a signed-in search finds no service, row or word that its pages do not have', () => {
  for (const query of ['outlook', 'microsoft teams', 'dropbox', 'zoom', 'drive', 'calendar', 'fiscal', 'region', 'delete', 'sheets', 'digest']) assert.deepEqual(found(query, false), [], query)
  assert.deepEqual(found('default home view', false), [['Preferences', 'Default home view']])
})

test('a workspace that has them still finds them', () => {
  assert.deepEqual(found('zoom', true), [['Integrations', 'Zoom']])
  assert.deepEqual(found('calendar', true), [['Integrations']])
  assert.deepEqual(found('fiscal', true), [['Workspace', 'First month of the fiscal year']])
  assert.deepEqual(found('delete', true), [['Workspace', 'Delete workspace']])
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

test('rows about building software are found only where software is built', () => {
  assert.deepEqual(found('repositories', false, false), [])
  assert.deepEqual(found('repositories', false, true), [['Router', 'Repositories']])
})
