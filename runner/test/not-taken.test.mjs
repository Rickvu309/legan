import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { restarts } from '../restart.mjs'

const back = version => ({ version, why: 'went_back' })
const unstarted = version => ({ version, why: 'not_started' })

function computer(t) {
  const home = mkdtempSync(join(tmpdir(), 'legan-not-taken-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const at = version => restarts({ home }, version)
  const says = version => at(version).notTaken()
  const keepsStopping = version => {
    const last = [1, 2, 3].map(() => at(version).failed().back).at(-1)
    at(version).skip()
    return last
  }
  const worksWell = async version => {
    at(version).forgetOnce({ wellFor: () => 10 }, { wellMs: 10, everyMs: 5 })
    await sleep(50)
  }
  return { at, says, keepsStopping, worksWell }
}

test('a computer that took every version says nothing, and a version it left is one fact, only while the version before it runs', async t => {
  const { at, says, keepsStopping, worksWell } = computer(t)
  assert.equal(says('1.0.0'), null)
  at('1.0.0').switched('1.1.0')
  for (const stops of [1, 2]) {
    at('1.1.0').failed()
    assert.deepEqual([says('1.0.0'), says('1.1.0')], [null, null], `after ${stops} stops`)
  }
  assert.equal(at('1.1.0').failed().back, '1.0.0')
  at('1.1.0').skip()
  assert.equal(at('1.0.0').skipped(), '1.1.0')
  assert.deepEqual([says('1.0.0'), says('1.0.0'), says('1.1.0'), says('1.2.0')], [back('1.1.0'), back('1.1.0'), null, null])
  await worksWell('1.0.0')
  assert.deepEqual(says('1.0.0'), back('1.1.0'))
  at('1.0.0').switched('1.2.0')
  assert.deepEqual([says('1.0.0'), says('1.2.0')], [null, null])
  assert.equal(keepsStopping('1.2.0'), '1.0.0')
  assert.deepEqual(says('1.0.0'), back('1.2.0'))
})

test('a version that did not start is told, and one that gave no answer only once it is not tried again', async t => {
  const { at, says, worksWell } = computer(t)
  at('1.0.0').tried('1.1.0', 'starts')
  at('1.0.0').tried('1.1.0', 'unsure')
  assert.equal(says('1.0.0'), null)
  at('1.0.0').tried('1.1.0', 'unsure')
  assert.deepEqual(says('1.0.0'), unstarted('1.1.0'))
  at('1.0.0').tried('1.2.0', 'broken')
  await worksWell('1.0.0')
  assert.deepEqual([says('1.0.0'), says('1.2.0'), says('1.3.0')], [unstarted('1.2.0'), null, null])
})

test('a version that ran and one that did not start are never told as each other, in both orders', async t => {
  for (const forgotten of [false, true]) {
    const ran = computer(t)
    ran.at('1.0.0').switched('1.1.0')
    ran.keepsStopping('1.1.0')
    if (forgotten) await ran.worksWell('1.0.0')
    ran.at('1.0.0').tried('1.2.0', 'unsure')
    assert.deepEqual(ran.says('1.0.0'), back('1.1.0'))
    ran.at('1.0.0').tried('1.2.0', 'broken')
    assert.deepEqual(ran.says('1.0.0'), unstarted('1.2.0'))
    if (forgotten) await ran.worksWell('1.0.0')
    ran.at('1.0.0').switched('1.3.0')
    assert.deepEqual([ran.says('1.0.0'), ran.says('1.3.0')], [null, null])
    ran.keepsStopping('1.3.0')
    assert.deepEqual(ran.says('1.0.0'), back('1.3.0'))

    const tried = computer(t)
    tried.at('1.0.0').tried('1.1.0', 'broken')
    if (forgotten) await tried.worksWell('1.0.0')
    tried.at('1.0.0').switched('1.2.0')
    assert.deepEqual([tried.says('1.0.0'), tried.says('1.2.0')], [null, null])
    tried.keepsStopping('1.2.0')
    if (forgotten) await tried.worksWell('1.0.0')
    assert.deepEqual(tried.says('1.0.0'), back('1.2.0'))
    tried.at('1.0.0').tried('1.3.0', 'broken')
    assert.deepEqual(tried.says('1.0.0'), unstarted('1.3.0'))
  }
})
