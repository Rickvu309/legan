import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import type { Issue } from '../../../../shared/index.ts'
import { seed } from '../../data/seed.ts'
import { getState, update, type AppState } from '../../lib/store.ts'
import { data } from './demo.ts'

const hooks = registerHooks({
  load(url, context, next) {
    if (url.endsWith('/design-system/index.ts')) return { format: 'module', shortCircuit: true, source: 'export const toast = () => {}' }
    return next(url, context)
  },
})
const { returnToOwner } = await import('./model.ts')
hooks.deregister()

const issue: Issue = { id: 'ADV-1', team: null, title: 'Tax alert', status: 'todo', priority: 'none', creator: 'mv', assignee: 'mv', labels: [] }

const settings = { notifications: { agentInput: true } } as AppState['settings']

test('a request for changes sends a notice that names its comment', () => {
  update({ ...data(), settings, people: seed().people, issues: [issue], activity: {}, inbox: [] })
  returnToOwner('ADV-1', 'Leave out the two clients who asked.')
  const { activity, inbox } = getState()
  const comment = activity['ADV-1']!.find(item => item.kind === 'comment')
  assert.equal(comment?.text, 'Leave out the two clients who asked.')
  assert.equal(inbox[0]?.kind, 'mention')
  assert.equal(inbox[0]?.comment, comment.id)
})
