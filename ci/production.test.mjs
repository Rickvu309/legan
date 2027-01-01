import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { makeRepo } from './ops/release/harness.mjs'

const { parse } = createRequire(new URL('../app/package.json', import.meta.url))('yaml')
const workflow = parse(readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8'))
const job = workflow.jobs.release
const { build, release } = parse(readFileSync(new URL('../.github/workflows/release-component.yml', import.meta.url), 'utf8')).jobs

test('only scheduled or manually requested protected main releases can publish after an isolated build', () => {
  assert.deepEqual(Object.keys(workflow.on).sort(), ['schedule', 'workflow_dispatch'])
  assert.deepEqual(workflow.on.schedule, [{ cron: '7,22,37,52 * * * *' }])
  assert.deepEqual(workflow.permissions, { contents: 'read', actions: 'read' })
  assert.match(job.if, /github.ref_protected/)
  assert.match(job.if, /LEGAN_AUTO_DEPLOY == 'on'/)
  assert.match(build.if, /github.workflow_ref/)
  assert.equal(job.concurrency['cancel-in-progress'], false)
  assert.equal(job.concurrency.group, 'production-${{ matrix.component }}')
  assert.equal(job.uses, './.github/workflows/release-component.yml')
  assert.equal(release.needs, 'build')
  assert.match(release.environment, /rehearse.*release-rehearsal.*production/)
  assert.equal(build.environment, undefined)
  assert.ok(!JSON.stringify(build).includes('secrets.'))
  assert.ok(!JSON.stringify(release.steps.slice(0, -1)).includes('secrets.'))
  assert.ok(!JSON.stringify(release).includes('bun install'))
  assert.match(release.steps.at(-1).if, /!= 'rehearse'/)
  for (const stage of [build, release]) assert.equal(stage.steps[0].with['persist-credentials'], false)
})

test('a changed release controller needs a newly reviewed main ancestor', t => {
  const repo = makeRepo({ backendOrigin: 'https://api.example.org' })
  t.after(repo.remove)
  const app = repo.commit({ 'app/a': 'new app' })
  const controller = repo.commit({ 'ci/production.mjs': 'changed' })
  const gate = release.steps.find(step => step.env?.REVIEWED)
  const run = (reviewed, selected) => spawnSync('bash', ['-eo', 'pipefail', '-c', 'gh() { echo success; }\n' + gate.run], {
    cwd: repo.work, env: { ...process.env, OPERATION: 'auto', REVIEWED: reviewed, SELECTED: selected },
  })
  assert.equal(run(repo.first, app).status, 0)
  assert.notEqual(run('', app).status, 0)
  assert.notEqual(run(repo.first, controller).status, 0)
  assert.equal(run(controller, controller).status, 0)
  assert.notEqual(run(controller, app).status, 0)
})

test('choose the newest green main ancestor by Git order, then check its own push run again', t => {
  const repo = makeRepo({ backendOrigin: 'https://api.example.org' })
  t.after(repo.remove)
  const second = repo.commit({ 'app/a': 'two' })
  const third = repo.commit({ 'app/a': 'three' })
  const select = build.steps.find(step => step.name === 'Select a tested main commit')
  const stub = `gh() {
    [[ "$2" == *'ci.yml/runs?branch=main&event=push&'* ]] || return 1
    case "$2" in
      *per_page*) printf '%s\\n' "$first" "$second" ;;
      *head_sha="$third") echo failure ;;
      *head_sha=*) echo success ;;
      *) return 1 ;;
    esac
  }`
  const run = (operation, requested) => spawnSync('bash', ['-eo', 'pipefail', '-c', stub + '\n' + select.run], {
    cwd: repo.work, env: { ...process.env, OPERATION: operation, REQUESTED: requested, RUNNER_TEMP: repo.dir, GITHUB_OUTPUT: join(repo.dir, 'output'), GITHUB_STEP_SUMMARY: join(repo.dir, 'summary'), first: repo.first, second, third },
  })
  assert.equal(run('auto', '').status, 0)
  assert.equal(repo.git('rev-parse', 'HEAD'), second)
  assert.notEqual(run('approve', third).status, 0)
  assert.notEqual(run('approve', 'main').status, 0)
  assert.equal(run('approve', repo.first).status, 0)
  assert.equal(repo.git('rev-parse', 'HEAD'), repo.first)
})
