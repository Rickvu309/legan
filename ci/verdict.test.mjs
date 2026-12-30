import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { HALT_STEP } from './not-yours.mjs'
import { UI_SLOW, uiTestTitles } from './remote/ui-tests.mjs'
import { JOBS, envName, verdict, withNotes } from './verdict.mjs'

const env = (results, lanes = ['server']) => ({
  LANES: JSON.stringify({ lanes, stories: null }),
  ...Object.fromEntries(JOBS.map(job => [envName(job), results[job] ?? 'skipped'])),
})

test('the ci check passes when every selected lane passed', () => {
  assert.equal(verdict(env({ changes: 'success', comments: 'success', server: 'success' })).error, null)
})

test('the ci check names failed and cancelled jobs and the command that reads them', () => {
  assert.equal(
    verdict(env({ changes: 'success', comments: 'failure', server: 'cancelled' })).error,
    'Failed: comments, server. Read the failing lines with: node ci/dev.mjs land --status',
  )
  assert.equal(
    verdict(env({ changes: 'success', comments: 'success', title: 'success', 'pr-body': 'failure', server: 'cancelled' })).error,
    'Failed: pr-body, server. Read the failing lines with: node ci/dev.mjs land --status',
  )
})

test('the ci check fails a selected lane that was skipped, and a failed change map', () => {
  assert.equal(verdict(env({ changes: 'success', comments: 'success' })).error, 'Lane server was selected but ended as skipped.')
  assert.equal(verdict(env({ changes: 'failure' })).error, 'The change map failed, so no lane ran.')
  assert.match(verdict({ ...env({ changes: 'success' }), LANES: 'oops' }).error, /no valid lane list: 'oops'/)
})

test('the ci check fails closed when a job result is not passed to it', () => {
  const partial = env({ changes: 'success', comments: 'success', server: 'success' })
  delete partial.RESULT_WINDOWS
  assert.match(verdict(partial).error, /gets no result for windows\. Add RESULT_WINDOWS/)
})

test('the workflow passes every job the ci check needs as its own result line', () => {
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/ci.yml'), 'utf8')
  const job = workflow.slice(workflow.indexOf('\n  ci:\n'))
  const needs = job.match(/needs: \[(.+)\]/)[1].split(', ')
  assert.deepEqual([...needs].sort(), [...JOBS].sort())
  for (const name of JOBS) assert.ok(job.includes(`${envName(name)}: \${{ needs.${name}.result }}`), name)
  assert.match(job, /run: node ci\/verdict\.mjs/)
})

test('a failed title or body stops sibling jobs without cancelling the run, and the ci job still writes the verdict', () => {
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/ci.yml'), 'utf8')
  assert.match(workflow, /permissions:\n  contents: read\n  actions: read\n/)
  const halt = workflow.slice(workflow.indexOf('\n  halt:\n'), workflow.indexOf('\n  ci:\n'))
  assert.match(halt, /needs: \[title, pr-body\]/)
  assert.match(halt, /needs\.title\.result == 'failure' \|\| needs\.pr-body\.result == 'failure'/)
  assert.match(halt, /node ci\/halt\.mjs report/)
  assert.doesNotMatch(workflow, /\/actions\/runs\/.*\/cancel/)
  assert.doesNotMatch(halt, /force-cancel/)
  assert.doesNotMatch(readFileSync(join(import.meta.dirname, 'halt.mjs'), 'utf8'), /pkill|taskkill|Runner\.Worker|detached/)
  for (const name of ['static', 'ui', 'storybook', 'stories', 'parity', 'cli-unit', 'cli', 'server', 'runner', 'site', 'docs', 'journeys', 'factory', 'image', 'install', 'windows']) {
    const start = workflow.indexOf(`\n  ${name}:\n`)
    const job = workflow.slice(start, workflow.indexOf('\n\n  ', start + 1))
    assert.doesNotMatch(job, /needs: \[.*(?:title|pr-body|halt)/, name)
    assert.match(job, /halt-watch|node ci\/halt\.mjs start/, name)
  }
  for (const name of ['changes', 'comments', 'title', 'pr-body', 'halt', 'ci']) {
    const start = workflow.indexOf(`\n  ${name}:\n`)
    const job = workflow.slice(start, workflow.indexOf('\n\n  ', start + 1) < 0 ? undefined : workflow.indexOf('\n\n  ', start + 1))
    assert.doesNotMatch(job, /halt-watch|node ci\/halt\.mjs start/, name)
  }
  const watch = workflow.slice(workflow.indexOf('&halt-watch'), workflow.indexOf('node ci/halt.mjs start'))
  assert.ok(watch.includes(`name: ${HALT_STEP}\n`))
  assert.match(watch, /HALT: \$\{\{ needs\.storybook\.outputs\.halt \|\| needs\.changes\.outputs\.halt \}\}/)
  assert.doesNotMatch(watch, /GH_TOKEN/)
  assert.equal(workflow.match(/[&*]halt-look\b/g).length, 2)
  assert.equal(workflow.match(/halt: \$\{\{ steps\.halt\.outputs\.halt \}\}/g).length, 2)
  const ci = workflow.slice(workflow.indexOf('\n  ci:\n'))
  assert.match(ci, /if: always\(\)/)
  assert.match(ci, /run: node ci\/verdict\.mjs/)
})

test('a story lane the selection dropped passes as skipped, and one failed shard fails its lane', () => {
  const lanes = ['static', 'stories']
  const withShards = results => ({
    ...env(results, lanes),
    LANES: JSON.stringify({ lanes, stories: 'affected', shards: { stories: [1, 2], parity: [1] }, selection: { all: false, files: [], docs: true, because: ['x'], total: 1 } }),
  })
  assert.equal(verdict(withShards({ changes: 'success', comments: 'success', static: 'success', storybook: 'success', stories: 'success' })).error, null)
  assert.match(verdict(withShards({ changes: 'success', comments: 'success', static: 'success', storybook: 'success', stories: 'failure' })).error, /^Failed: stories\./)
})

test('each browser lane takes its shard matrix and its story selection from the change map', () => {
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/ci.yml'), 'utf8')
  for (const lane of ['stories', 'parity']) {
    const start = workflow.indexOf(`\n  ${lane}:\n`)
    const job = workflow.slice(start, workflow.indexOf('\n\n  ', start + 1))
    assert.ok(job.includes(`shard: \${{ fromJSON(needs.changes.outputs.lanes).shards.${lane} }}`), lane)
    assert.ok(job.includes('LEGAN_STORIES: ${{ toJSON(fromJSON(needs.changes.outputs.lanes).selection) }}'), lane)
    assert.ok(job.includes(`node ci/run.mjs ${lane} --shard "\${{ matrix.shard }}/\${{ strategy.job-total }}" --no-build`), lane)
  }  const jobOf = lane => {
    const start = workflow.indexOf(`\n  ${lane}:\n`)
    return start < 0 ? null : workflow.slice(start, workflow.indexOf('\n\n  ', start + 1))
  }
  assert.ok(jobOf('stories').includes("LEGAN_A11Y_CHECKS: ${{ github.event_name == 'push' && '1' || '' }}"))
})

test('the server lane runs its cached steps in one part and its tests in the parts the change map names', () => {
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/ci.yml'), 'utf8')
  const start = workflow.indexOf('\n  server:\n')
  const job = workflow.slice(start, workflow.indexOf('\n\n  ', start + 1))
  assert.ok(job.includes('part: ${{ fromJSON(needs.changes.outputs.lanes).server }}'))
  assert.ok(job.includes("- run: exec node ci/run.mjs server:static\n        if: matrix.part == 'static'\n"))
  assert.ok(job.includes("- if: matrix.part == 'sandbox'\n        run: exec node ci/run.mjs server:sandbox\n        env:\n          LEGAN_CHECK_SUDO: '1'\n      - "))
  assert.equal(job.match(/LEGAN_CHECK_SUDO/g).length, 1)
  assert.ok(job.includes("- if: matrix.part != 'static' && matrix.part != 'sandbox'\n        run: exec node ci/run.mjs server --shard \"${{ matrix.part }}\"\n"))
  assert.equal(job.match(/ci\/run\.mjs/g).length, 3)
})

test('each group of steps of the install check runs in one job on every system, and both halves of the runner tests run on macOS', () => {
  const read = path => readFileSync(join(import.meta.dirname, path), 'utf8')
  const workflow = read('../.github/workflows/ci.yml')
  const start = workflow.indexOf('\n  install:\n')
  const job = workflow.slice(start, workflow.indexOf('\n\n  ', start + 1))
  const names = (text, found) => text.match(found)[1].split(', ').map(name => name.replaceAll("'", ''))
  const check = read('../runner/install/check.mjs')
  const groups = names(check, /const GROUPS = \[(.+)\]/)
  const parts = Object.fromEntries([...check.match(/const PARTS = \{ (.+) \}/)[1].matchAll(/(\w+): \[(.+?)\]/g)].map(m => [m[1], m[2].split(', ').map(name => name.replaceAll("'", ''))]))
  assert.deepEqual(names(read('run.mjs'), /const INSTALL_PARTS = \[(.+)\]/), [...Object.keys(parts), 'tests-builds', 'tests-hub-job', 'tests-proxy', 'tests-deliver', 'tests-rest'])
  const linux = names(job, /\n {8}part: \[(.+)\]/)
  const mac = [...job.matchAll(/- os: macos-latest\n {12}part: (.+)/g)].map(m => m[1])
  assert.deepEqual(names(job, /\n {8}os: \[(.+)\]/), ['ubuntu-latest', 'ubuntu-24.04'])
  assert.deepEqual(linux.flatMap(part => parts[part]).sort(), [...groups].sort())
  assert.deepEqual(mac.flatMap(part => parts[part] ?? part).sort(), [...groups, 'tests-builds', 'tests-hub-job', 'tests-proxy', 'tests-deliver', 'tests-rest'].sort())
  const builds = [...new Set([...linux, ...mac])].filter(part => parts[part]?.includes('build'))
  const needsPrompt = builds.map(part => `matrix.part == '${part}'`).join(' || ')
  for (const step of ['uses: oven-sh/setup-bun@', 'run: bun install --frozen-lockfile --cwd server', 'run: |\n          node server/src/modules/factory/testing/secondPrompt.ts']) {
    assert.ok(job.includes(`- if: ${needsPrompt}\n        ${step}`), step)
  }
  assert.equal(job.match(/macos/g).length, mac.length)
  assert.ok(job.includes('node ci/run.mjs install --only ${{ matrix.part }}\n'))
})

test('a note about main leads the error, so the annotation carries it, and its lines are printed', () => {
  const told = withNotes('Failed: stories.', [{ headline: "Not this change's failure: every failing test also fails on main at a8bbe4f.", lines: ['  also on main  stories: x'] }, null])
  assert.equal(told.error, "Not this change's failure: every failing test also fails on main at a8bbe4f. Failed: stories.")
  assert.deepEqual(told.lines, ['  also on main  stories: x'])
  assert.deepEqual(withNotes('Failed: stories.', [null]), { error: 'Failed: stories.', lines: [] })
})

test('the ci job can read its own run to compare with main, the PR\'s files and the shaky list to judge a shaky entry, and nothing more', () => {
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/ci.yml'), 'utf8')
  const job = workflow.slice(workflow.indexOf('\n  ci:\n'))
  assert.match(job, /permissions:\n {6}contents: read\n {6}pull-requests: read\n {6}actions: read\n {6}issues: read\n {4}steps:/)
  for (const line of ['GH_TOKEN: ${{ github.token }}', 'RUN_ID: ${{ github.run_id }}', 'BASE_REF: ${{ github.event.pull_request.base.ref }}', 'EVENT: ${{ github.event_name }}']) assert.ok(job.includes(line), line)
})

test('the ui lane runs its one slow test in a job of its own, and every other test in the other job', () => {
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/ci.yml'), 'utf8')
  const start = workflow.indexOf('\n  ui:\n')
  const job = workflow.slice(start, workflow.indexOf('\n\n  ', start + 1))
  assert.ok(job.includes('part: [slow, rest]\n'))
  assert.ok(job.includes('- run: exec node ci/run.mjs "ui:$PART"\n'))
  assert.deepEqual(uiTestTitles().filter(title => new RegExp(UI_SLOW).test(title)).length, 1)
  const run = readFileSync(join(import.meta.dirname, 'run.mjs'), 'utf8')
  assert.ok(run.includes("--test-name-pattern='${UI_SLOW}' ${UI_TEST_FILES}"))
  assert.ok(run.includes("--test-skip-pattern='${UI_SLOW}' ${UI_TEST_FILES}"))
})
