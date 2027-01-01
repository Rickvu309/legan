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

test('only protected production releases receive credentials and uploads cannot be interrupted by another push', () => {
  assert.deepEqual(workflow.on.workflow_run, { workflows: ['ci'], types: ['completed'], branches: ['main'] })
  assert.deepEqual(workflow.permissions, { contents: 'read', actions: 'read' })
  assert.equal(job.environment, 'production')
  assert.match(job.if, /github.ref_protected/)
  assert.match(job.if, /workflow_run.event == 'push'/)
  assert.match(job.if, /workflow_run.head_repository.full_name == github.repository/)
  assert.match(job.if, /workflow_run.conclusion == 'success'/)
  assert.match(job.if, /LEGAN_AUTO_DEPLOY == 'on'/)
  assert.equal(job.concurrency['cancel-in-progress'], false)
  assert.equal(job.concurrency.group, 'production-${{ matrix.component }}')
  assert.equal(job.steps[0].with['persist-credentials'], false)
  assert.ok(!JSON.stringify(job.steps.slice(0, -1)).includes('secrets.'))
})

test('choose the newest green main ancestor by Git order, then check its own push run again', t => {
  const repo = makeRepo({ backendOrigin: 'https://api.example.org' })
  t.after(repo.remove)
  const second = repo.commit({ 'app/a': 'two' })
  const third = repo.commit({ 'app/a': 'three' })
  const select = job.steps.find(step => step.name === 'Select a tested main commit')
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
    cwd: repo.work, env: { ...process.env, OPERATION: operation, REQUESTED: requested, RUNNER_TEMP: repo.dir, GITHUB_STEP_SUMMARY: join(repo.dir, 'summary'), first: repo.first, second, third },
  })
  assert.equal(run('auto', '').status, 0)
  assert.equal(repo.git('rev-parse', 'HEAD'), second)
  assert.notEqual(run('approve', third).status, 0)
  assert.notEqual(run('approve', 'main').status, 0)
  assert.equal(run('approve', repo.first).status, 0)
  assert.equal(repo.git('rev-parse', 'HEAD'), repo.first)
})
