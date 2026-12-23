import assert from 'node:assert/strict'
import { test } from 'node:test'
import { collect, duration, pool, isMergeOfMain, MAX_MAIN_PAGES, measure, percentile, readPages, redSpells, render } from './metrics.mjs'

const at = text => Date.parse(`2026-12-22T${text}:00Z`)
const iso = text => `2026-12-22T${text}:00Z`
const run = (created, updated, conclusion, message = 'feat(app): a change', head_branch = 'b') =>
  ({ id: created, created_at: iso(created), updated_at: iso(updated), status: 'completed', conclusion, head_branch, message })

test('a merge of main into a branch counts as a refresh, any other commit does not', () => {
  assert.equal(isMergeOfMain("Merge branch 'main' into minhquanvu3902/leg-315"), true)
  assert.equal(isMergeOfMain("Merge remote-tracking branch 'origin/main' into minhquanvu3902/leg-315"), true)
  assert.equal(isMergeOfMain("Merge branch 'feature' into main"), false)
  assert.equal(isMergeOfMain('feat(ci): Merge branch \'main\' into x'), false)
  assert.equal(isMergeOfMain(undefined), false)
})

test('main is red from a failed run finishing to the next green run finishing, clipped to the window', () => {
  const runs = [
    run('00:30', '00:50', 'failure'),
    run('01:00', '01:20', 'success'),
    run('02:00', '02:20', 'failure'),
    run('02:10', '02:30', 'cancelled'),
    run('02:15', '02:35', 'failure'),
    run('03:00', '03:30', 'success'),
    run('05:00', '05:10', 'failure'),
  ]
  assert.deepEqual(redSpells(runs, at('01:00'), at('06:00')), [
    [at('01:00'), at('01:20')],
    [at('02:20'), at('03:30')],
    [at('05:10'), at('06:00')],
  ])
  assert.deepEqual(redSpells([run('01:00', '01:03', 'timed_out'), run('01:04', '01:06', 'success')], at('00:00'), at('06:00')), [[at('01:03'), at('01:06')]])
})

test('a window with only green runs has no red spell', () => {
  assert.deepEqual(redSpells([run('01:00', '01:20', 'success')], at('00:00'), at('06:00')), [])
})

test('percentiles take the nearest rank', () => {
  assert.equal(percentile([], 0.5), null)
  assert.equal(percentile([5], 0.9), 5)
  assert.equal(percentile([4, 1, 3, 2], 0.5), 2)
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9), 9)
})

test('the numbers count runs per merged PR, refresh share, red minutes and time to merge', () => {
  const prs = [
    { number: 1, head: 'a', merged_at: iso('04:00') },
    { number: 2, head: 'b', merged_at: iso('05:00') },
    { number: 3, head: 'c', merged_at: iso('05:30') },
  ]
  const runsByPr = new Map([
    [1, [run('01:00', '01:30', 'success'), run('02:00', '02:30', 'success', "Merge branch 'main' into a")]],
    [2, [run('04:00', '04:30', 'success'), run('04:10', '04:40', 'success', "Merge branch 'main' into b"), run('04:20', '04:50', 'success', "Merge branch 'main' into b")]],
    [3, []],
  ])
  const main = [run('02:00', '02:20', 'failure'), run('02:30', '03:00', 'success')]
  const numbers = measure({ prs, runsByPr, main, since: at('00:00'), until: at('06:00') })
  assert.deepEqual(numbers, {
    since: at('00:00'),
    until: at('06:00'),
    merged: 3,
    runs: 5,
    refreshes: 3,
    redMs: 40 * 60 * 1000,
    redSpells: 1,
    timed: 2,
    p50: 60 * 60 * 1000,
    p90: 3 * 60 * 60 * 1000,
  })
  const table = render(numbers)
  assert.match(table, /\| PR ci runs per merged PR \| 1\.7 \(5 runs, 3 merged PRs\) \|/)
  assert.match(table, /\| Share of those runs on merge-of-main commits \| 60% \(3 of 5\) \|/)
  assert.match(table, /\| Minutes main was red \| 40 \(1 red spell\) \|/)
  assert.match(table, /\| First ci run to merge, p50 \| 1 h 0 min \(2 PRs\) \|/)
  assert.match(table, /\| First ci run to merge, p90 \| 3 h 0 min \|/)
})

test('an empty window renders without dividing by zero', () => {
  const table = render(measure({ prs: [], runsByPr: new Map(), main: [], since: at('00:00'), until: at('06:00') }))
  assert.match(table, /\| PR ci runs per merged PR \| none \(0 runs, 0 merged PRs\) \|/)
  assert.match(table, /\| First ci run to merge, p90 \| none \|/)
  assert.equal(duration(45 * 60 * 1000), '45 min')
})

test('reading pages stops at a short page, at the page limit, or when told', async () => {
  const calls = []
  const full = Array.from({ length: 100 }, (_, index) => ({ index }))
  const call = args => {
    calls.push(args[1])
    return JSON.stringify(full)
  }
  assert.equal((await readPages(call, 'repos/o/r/pulls?state=closed', '.', { max: 3 })).length, 300)
  assert.deepEqual(calls, ['repos/o/r/pulls?state=closed&per_page=100&page=1', 'repos/o/r/pulls?state=closed&per_page=100&page=2', 'repos/o/r/pulls?state=closed&per_page=100&page=3'])
  calls.length = 0
  await readPages(call, 'repos/o/r/x', '.', { done: () => true })
  assert.deepEqual(calls, ['repos/o/r/x?per_page=100&page=1'])
  assert.equal((await readPages(() => '[{"a":1}]', 'p', '.')).length, 1)
})

test('collect asks GitHub for merged PRs, each head branch\'s pull_request runs and main\'s push runs, and nothing else', async () => {
  const now = at('06:00')
  const paths = []
  const call = args => {
    const path = args[1]
    paths.push(path)
    assert.equal(args[0], 'api')
    if (path.startsWith('repos/o/r/pulls')) {
      return JSON.stringify([
        { number: 7, created_at: iso('02:50'), merged_at: iso('05:00'), updated_at: iso('05:00'), base: 'main', head: 'feat/x' },
        { number: 8, merged_at: null, updated_at: iso('04:00'), base: 'main', head: 'closed' },
        { number: 6, merged_at: '2026-12-20T05:00:00Z', updated_at: iso('03:00'), base: 'main', head: 'old' },
      ])
    }
    if (path.includes('event=pull_request')) {
      return JSON.stringify([
        run('01:30', '01:40', 'success', 'feat: an older PR on the same branch', 'feat/x'),
        run('03:00', '03:30', 'success', 'feat: x', 'feat/x'),
        run('05:30', '05:40', 'success', 'feat: x', 'feat/x'),
        run('03:10', '03:40', 'success', 'feat: x', 'other'),
      ])
    }
    return JSON.stringify([run('01:00', '01:10', 'failure'), run('02:00', '02:10', 'success')])
  }
  const numbers = await collect('o/r', { days: 0.25, now, call })
  assert.deepEqual(paths, [
    'repos/o/r/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=100&page=1',
    'repos/o/r/actions/workflows/ci.yml/runs?event=pull_request&branch=feat%2Fx&per_page=100&page=1',
    'repos/o/r/actions/workflows/ci.yml/runs?event=push&branch=main&per_page=100&page=1',
  ])
  assert.equal(numbers.merged, 1)
  assert.equal(numbers.runs, 1)
  assert.equal(numbers.redMs, 60 * 60 * 1000)
  assert.equal(numbers.p50, 2 * 60 * 60 * 1000)
  assert.ok(MAX_MAIN_PAGES >= 1)
})

test('the pool keeps results in order and runs no more than its size at once', async () => {
  let busy = 0
  let most = 0
  const results = await pool([3, 1, 2, 5, 4], async value => {
    busy++
    most = Math.max(most, busy)
    await new Promise(resolve => setTimeout(resolve, value))
    busy--
    return value * 10
  }, 2)
  assert.deepEqual(results, [30, 10, 20, 50, 40])
  assert.equal(most, 2)
  assert.deepEqual(await pool([], async value => value), [])
})
