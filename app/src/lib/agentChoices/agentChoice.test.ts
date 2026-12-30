import assert from 'node:assert/strict'
import { test } from 'node:test'
import { placeName, problemWith } from './agentChoice.ts'

const many = (count: number) => Array.from({ length: count }, (_, n) => `${n}`)

test('a choice needs a project and names at most 150 projects and 150 repositories, while all of them is always fine', () => {
  assert.equal(problemWith({ projects: 'all', repositories: 'all' }), null)
  assert.equal(problemWith({ projects: many(150), repositories: many(150) }), null)
  assert.equal(problemWith({ projects: ['one'], repositories: [] }), null)
  assert.equal(problemWith({ projects: [], repositories: 'all' }), 'Choose at least one project.')
  assert.equal(problemWith({ projects: many(151), repositories: 'all' }), 'Choose at most 150 projects, or all of them.')
  assert.equal(problemWith({ projects: 'all', repositories: many(151) }), 'Choose at most 150 repositories, or all of them.')
})

test('the place an app goes back to is its host, or the whole address when it opens an app', () => {
  assert.deepEqual(['https://agent.example', 'http://127.0.0.1:8123', 'agent://callback'].map(placeName), ['agent.example', '127.0.0.1:8123', 'agent://callback'])
})
