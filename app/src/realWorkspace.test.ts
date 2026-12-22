import test from 'node:test'
import assert from 'node:assert/strict'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
const { freshState, startStore } = await import('./lib/store.ts')
const pages = await Promise.all(['assist', 'issue', 'issues-list', 'org', 'reviews', 'settings', 'workspace'].map(page => import(`./pages/${page}/data.ts`)))

const STARTERS = ['people', 'teams', 'labels', 'workspaces', 'documentTemplates', 'documentGuidelines', 'deckTemplates']

test('without the demo rows, a workspace starts with one person, one team, starter labels and templates, and nothing else', () => {
  startStore(pages)
  const state = freshState({ name: 'An Tran', workspace: 'Tran Advisory', email: 'an@tran.example' })
  const filled = Object.entries(state).filter(([, value]) => Array.isArray(value) && value.length).map(([key]) => key)
  assert.deepEqual(filled.sort(), [...STARTERS].sort())
  assert.deepEqual([state.people.map(p => p.name), state.teams.map(t => t.name)], [['An Tran'], ['Tran Advisory']])
  assert.deepEqual(state.labels.map(l => l.id).sort(), Object.keys(state.labelMeta).sort())
  assert.equal(state.settings.billing.billingEmail, 'an@tran.example')
  assert.doesNotMatch(JSON.stringify(state), /kestrel\.example|Tuấn|Lotus/)
})
