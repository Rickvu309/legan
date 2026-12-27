import assert from 'node:assert/strict'
import test from 'node:test'
import { scanRuntime, scanStory } from './clocks.mjs'

test('flags new Date() and Date.now() at story module top level', () => {
  const bad = `
    export const A = { args: { minDate: new Date() } }
    const deletedAt = Date.now() - 1000
  `
  const hits = scanStory('app/src/Foo.stories.tsx', bad)
  assert.equal(hits.length, 2)
  assert.match(hits[0], /story-top-level-date/)
  assert.match(hits[1], /story-top-level-date/)
})

test('allows new Date() and Date.now() inside story render, setup, or play functions', () => {
  const good = `
    const ago = (m: number) => new Date(Date.now() - m * 60000).toISOString()
    export const A = { render: () => <Clock at={new Date()} />, play: async () => { const t = Date.now() } }
  `
  assert.deepEqual(scanStory('app/src/Foo.stories.tsx', good), [])
})

test('flags Date.now() deadlines and elapsed timers in server and runner', () => {
  const bad = `
    export async function wait(ms) {
      const deadline = Date.now() + ms
      while (Date.now() < deadline) await tick()
    }
  `
  const hits = scanRuntime('runner/wait.mjs', bad)
  assert.equal(hits.length, 2)
  assert.match(hits[0], /monotonic-deadline/)
})

test('allows performance.now() deadlines and Date.now() wall-clock timestamps', () => {
  const good = `
    export async function wait(ms) {
      const deadline = performance.now() + ms
      while (performance.now() < deadline) await tick()
    }
    export const expired = (expiresAt) => Date.parse(expiresAt) <= Date.now()
    export const daysAgo = (days) => new Date(Date.now() - days * DAY_MS).toISOString()
  `
  assert.deepEqual(scanRuntime('runner/wait.mjs', good), [])
})
