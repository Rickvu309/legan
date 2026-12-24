import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { SourceRoutes, WorkKind } from '../../../../shared/index.ts'
import { settingFor } from './setting.ts'

const routes = JSON.parse(readFileSync(new URL('./testing/saved-routes.json', import.meta.url), 'utf8')) as SourceRoutes
const person = { agent: 'claude', models: { claude: 'opus', codex: 'gpt-6.2-sol' }, routes }

test('the server uses what the Router page saves for each kind of work, and the default for a kind that is not set', () => {
  for (const kind of ['chat', 'message', 'factory_chat'] satisfies WorkKind[]) assert.deepEqual(settingFor(kind, person), routes[kind], kind)
  assert.deepEqual(settingFor('document', person), { agent: 'claude', source: null, model: 'opus' })
})
