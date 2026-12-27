import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { linkRuns, type RunLink } from './runLinks.ts'

const id = (n: number) => `run_${n}` as RunId
const run = (n: number, change: Partial<RunLink> = {}): RunLink => ({ id: id(n), root: id(n), state: 'done', session_id: 'one', tool: null, ...change })

test('a retry follows its own work before an answer in the same session', () => {
  const work = linkRuns([
    run(1, { state: 'waiting_input' }),
    run(2),
    run(3, { root: id(1), state: 'waiting_input' }),
    run(4, { session_id: 'two' }),
    run(5, { state: 'waiting_input' }),
    run(6, { root: id(5) }),
  ])
  assert.deepEqual(work(id(1)), [1, 3, 5, 6].map(id))
  assert.deepEqual(work(id(2)), [id(2)])
  assert.deepEqual(work(id(3)), [3, 5, 6].map(id))
  assert.deepEqual(work(id(4)), [id(4)])
  assert.deepEqual(work(id(7)), [])
})

test('another tool or a retry of unrelated work ends the chain of answers', () => {
  for (const next of [run(3, { tool: 'other' }), run(3, { root: id(1) })]) {
    const work = linkRuns([run(1), run(2, { state: 'waiting_input' }), next])
    assert.deepEqual(work(id(2)), [id(2)])
  }
})

test('asking about every past run reads the history once', () => {
  let reads = 0
  const links = Array.from({ length: 500 }, (_, n) => ({
    ...run(n),
    get root() {
      reads++
      return id(n)
    },
  }))
  const work = linkRuns(links)
  for (const link of links) assert.deepEqual(work(link.id), [link.id])
  assert.ok(reads <= 3 * links.length, `read ${reads} roots`)
})
