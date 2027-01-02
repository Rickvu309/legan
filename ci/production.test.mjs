import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { makeRepo } from './ops/release/harness.mjs'

const { parse } = createRequire(new URL('../app/package.json', import.meta.url))('yaml')
const workflow = parse(readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8'))
const job = workflow.jobs.release
const { pace, build, release, alert } = parse(readFileSync(new URL('../.github/workflows/release-component.yml', import.meta.url), 'utf8')).jobs

test('only green pushes to main, the timer or a manual request can publish, after an isolated build', () => {
  assert.deepEqual(Object.keys(workflow.on).sort(), ['schedule', 'workflow_dispatch', 'workflow_run'])
  assert.deepEqual(workflow.on.workflow_run, { workflows: ['ci'], types: ['completed'], branches: ['main'] })
  for (const guard of [/workflow_run\.event == 'push'/, /workflow_run\.conclusion == 'success'/, /head_repository\.full_name == github\.repository/]) assert.match(job.if, guard)
  assert.deepEqual(workflow.permissions, { contents: 'read', actions: 'read' })
  assert.match(job.if, /github.ref_protected/)
  assert.match(job.if, /LEGAN_AUTO_DEPLOY == 'on'/)
  assert.match(pace.if, /github.workflow_ref/)
  assert.equal(build.needs, 'pace')
  assert.equal(job.concurrency['cancel-in-progress'], false)
  assert.equal(job.concurrency.queue, 'max')
  assert.equal(job.concurrency.group, 'production-${{ matrix.component }}')
  assert.equal(job.uses, './.github/workflows/release-component.yml')
  assert.equal(job.secrets, 'inherit')
  assert.equal(release.needs, 'build')
  assert.match(release.environment, /rehearse.*release-rehearsal.*production/)
  assert.equal(build.environment, undefined)
  const publishes = release.steps.find(step => step.id === 'release')
  for (const part of [pace, build, alert, release.steps.filter(step => step !== publishes)]) assert.ok(!JSON.stringify(part).includes('secrets.'))
  assert.ok(!JSON.stringify(release).includes('bun install'))
  assert.match(publishes.if, /!= 'rehearse'/)
  for (const stage of [build, release]) assert.equal(stage.steps[0].with['persist-credentials'], false)
})

const bash = (script, env) => spawnSync('bash', ['-eo', 'pipefail', '-c', script], { encoding: 'utf8', env: { ...process.env, ...env } })

test('an automatic release leaves 45 minutes after the last attempt, and a request by hand does not wait', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-pace-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const open = (operation, minutes) => {
    const output = join(dir, `${operation}-${minutes}`)
    const { status, stderr } = bash('gh() { echo "$LAST"; }\n' + pace.steps[0].run, { OPERATION: operation, COMPONENT: 'product', LAST: minutes === null ? 'not a time' : String(Math.floor(Date.now() / 1000) - minutes * 60), GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(dir, 'summary') })
    return status === 0 ? readFileSync(output, 'utf8').trim() : stderr
  }
  assert.equal(open('auto', 44), 'open=false')
  assert.equal(open('auto', 46), 'open=true')
  assert.equal(open('release', 1), 'open=true')
  assert.notEqual(open('auto', null), 'open=true')
})

test('a failed release opens one issue, a repeat updates it and a good release closes it', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-alert-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const title = 'Production releases of the product need attention'
  const issue = { number: 7, title, user: { login: 'github-actions[bot]' } }
  const others = [
    { ...issue, number: 4, title: title + ' today' },
    { ...issue, number: 5, user: { login: 'someone' } },
    { ...issue, number: 6, pull_request: {} },
  ]
  const tell = (isGood, ...pages) => {
    const calls = join(dir, 'calls')
    writeFileSync(calls, '')
    const stub = `gh() {
      case "$*" in
        "issue list --app github-actions "*) echo '[]' ;;
        "api repos/a/b/issues?state=open&creator=app/github-actions&per_page=100 --paginate") printf '%s' "$ISSUES" ;;
        "issue "*) printf '%s\\n' "$2 $3" >> "$CALLS" ;;
        *) return 1 ;;
      esac
    }`
    const { status, stderr } = bash(stub + '\n' + alert.steps[0].run, { COMPONENT: 'product', GH_REPO: 'a/b', IS_GOOD: String(isGood), PROBLEM: 'a `$(reason)`', ISSUES: pages.map(page => JSON.stringify(page)).join('\n'), CALLS: calls, RUNNER_TEMP: dir, GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'a/b', GITHUB_RUN_ID: '1' })
    assert.equal(status, 0, stderr)
    return readFileSync(calls, 'utf8').trim()
  }
  assert.equal(tell(false, []), 'create --title')
  assert.match(readFileSync(join(dir, 'body'), 'utf8'), /^a `\$\(reason\)`\n\nRun: https:\/\/github.com\/a\/b\/actions\/runs\/1/)
  assert.equal(tell(false, [...others, issue]), 'edit 7')
  assert.equal(tell(true, others, [issue]), 'close 7')
  assert.equal(tell(true, others), '')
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
