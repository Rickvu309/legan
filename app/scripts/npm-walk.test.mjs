import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { walkNpm } from './npm-walk.mjs'

const app = join(import.meta.dirname, '..')

test('the Storybook release builds under the guard with its own reason, and waits for a slot', () => {
  const walk = walkNpm(['run', 'deploy'], { cwd: app })
  assert.equal(walk.status, 0, walk.output)
  assert.deepEqual(walk.guarded.map(step => [step.label, step.status, step.reason, step.wait]), [
    ['bun run build-storybook', 0, 'release build of the Storybook being shipped', '1800'],
  ])
  assert.deepEqual(walk.granted.map(run => run.reason), ['release build of the Storybook being shipped'])
})

test('a guarded build outside a release still needs a reason', () => {
  const walk = walkNpm(['run', 'build-storybook'], { cwd: app })
  assert.equal(walk.status, 77)
  assert.deepEqual(walk.granted, [])
})
