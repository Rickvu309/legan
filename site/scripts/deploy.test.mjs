import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { walkNpm } from '../../app/scripts/npm-walk.mjs'

const site = join(import.meta.dirname, '..')

test('the release build runs the browser check under the guard with its own reason, and waits for a slot', () => {
  const walk = walkNpm(['run', 'deploy'], { cwd: site })
  assert.equal(walk.status, 0, walk.output)
  assert.deepEqual(walk.guarded.map(step => [step.label, step.status, step.reason, step.wait]), [
    ['check-browser.mjs', 0, 'release build checks the exact files being shipped', '1800'],
  ])
  assert.deepEqual(walk.granted.map(run => [run.label, run.reason]), [['check-browser.mjs', 'release build checks the exact files being shipped']])
  assert.deepEqual(walk.steps.filter(step => step.tool === 'npx').map(step => step.args.join(' ')), ['--yes wrangler@4.173.1 deploy'])
})

test('a reason the caller gives wins, and the browser check alone still needs one', t => {
  const slots = mkdtempSync(join(tmpdir(), 'site-deploy-test-'))
  t.after(() => rmSync(slots, { recursive: true, force: true }))
  const own = walkNpm(['run', 'deploy'], { cwd: site, env: { LEGAN_LOCAL: 'hotfix release of the sign-in page', LEGAN_HEAVY_DIR: slots } })
  assert.equal(own.status, 0, own.output)
  assert.deepEqual(own.granted.map(run => run.reason), ['hotfix release of the sign-in page'])
  const alone = walkNpm(['run', 'check:browser'], { cwd: site })
  assert.equal(alone.status, 77)
  assert.match(alone.guarded[0].stderr, /Not started: "check-browser\.mjs" is a heavy check/)
})
