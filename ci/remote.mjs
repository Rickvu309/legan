import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkTask, describeTask, laneArgs, planOf } from './remote/tasks.mjs'
import { REPEAT_CAP, copiesOf } from './remote/repeat.mjs'
import { siteStepProblems } from './remote/site.mjs'
import { journeyNames, parseStep } from './verify/core/steps.mjs'

const root = resolve(import.meta.dirname, '..')
const USAGE = 'Usage: node ci/remote.mjs plan|run\nThe remote workflow runs it. It reads REMOTE_TASK, REMOTE_OPTIONS (a JSON object) and REMOTE_SHA from the environment. Agents start it with node ci/dev.mjs remote.'
export const BENCH_NOTE = 'GitHub runners are shared machines, so timings move by 10% or more between runs. Read a difference this size as noise, and confirm a smaller one on one quiet machine.'

export function readTask(env, journeys = journeyNames()) {
  let options
  try {
    options = JSON.parse(env.REMOTE_OPTIONS?.trim() || '{}')
  } catch {
    return { problems: ['REMOTE_OPTIONS is not JSON.'] }
  }
  const checked = checkTask({ task: env.REMOTE_TASK, options, journeys })
  if (checked.options?.site && checked.options.steps) checked.problems.push(...siteStepProblems(checked.options.steps, parseStep))
  const total = copiesOf(env.REMOTE_COPIES)
  if (!total) checked.problems.push(`REMOTE_COPIES must be the list 1 to n with n at most ${REPEAT_CAP}.`)
  if (checked.options?.machines) {
    const copy = Number(env.REMOTE_COPY)
    if (total !== checked.options.machines || !Number.isInteger(copy) || copy < 1 || copy > total) {
      checked.problems.push('The job number and matrix must match --machines.')
    } else {
      delete checked.options.machines
      checked.options.shard = `${copy}/${total}`
      if (checked.task !== 'server' && env.REMOTE_STORYBOOK === 'success') checked.options.noBuild = true
    }
  }
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim()
  if (env.REMOTE_SHA && !/^[0-9a-f]{40}$/.test(env.REMOTE_SHA)) checked.problems.push('REMOTE_SHA is not a full commit id.')
  else if (env.REMOTE_SHA && head && env.REMOTE_SHA !== head) checked.problems.push(`The scratch ref moved: it holds ${head.slice(0, 7)}, and the run was asked for ${env.REMOTE_SHA.slice(0, 7)}. Run node ci/dev.mjs remote again.`)
  return checked
}

const exec = (cmd, args, { cwd = root, env = process.env, keep = null } = {}) => new Promise(done => {
  console.log(`$ ${[cmd, ...args].map(a => /[\s"']/.test(a) ? JSON.stringify(a) : a).join(' ')}`)
  const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', keep ? 'pipe' : 'inherit', 'inherit'] })
  child.stdout?.on('data', chunk => {
    process.stdout.write(chunk)
    appendFileSync(keep, chunk)
  })
  child.on('error', error => {
    console.log(error.message)
    done(1)
  })
  child.on('close', (code, signal) => done(code ?? (signal ? 1 : 0)))
})

async function drive(steps) {
  const { stackDown, stackUp } = await import('./verify/core/stack-control.mjs')
  const { run } = await import('./verify/drive.mjs')
  const { needsTwoAddresses, parseSteps } = await import('./verify/core/steps.mjs')
  const io = { out: line => console.log(line), err: line => console.log(line), env: process.env, cwd: root }
  let stack
  try {
    stack = await stackUp({ build: true, twoAddresses: needsTwoAddresses(parseSteps(steps)) })
  } catch (error) {
    console.log(error.message)
    return 2
  }
  console.log(`stack ${stack.run} up in ${stack.seconds} s at commit ${stack.commit.slice(0, 7)}`)
  try {
    return await run([stack.run, ...steps], io)
  } finally {
    await stackDown(stack.run).catch(error => console.log(`stack down ${stack.run} failed: ${error.message}`))
  }
}

async function driveSite(site, steps) {
  const { run } = await import('./verify/drive.mjs')
  const io = { out: line => console.log(line), err: line => console.log(line), env: process.env, cwd: root }
  const signedOut = join(mkdtempSync(join(tmpdir(), 'legan-remote-site-')), 'no-session')
  writeFileSync(signedOut, '', { mode: 0o600 })
  console.log(`driving ${site} signed out, with no stack`)
  return run(['--site', site, '--cookie-file', signedOut, '--slug', 'public', ...steps], io)
}

async function checkEvidence(out) {
  const from = process.env.LEGAN_VERIFY_OUT
  if (!from) return 0
  console.log('Checking the evidence before it is uploaded')
  return exec(process.execPath, ['ci/verify.mjs', 'evidence', from, '--check', '--copy-to', join(out, 'evidence')])
}

async function bench({ rounds, issues }, out) {
  const scratch = mkdtempSync(join(tmpdir(), 'legan-remote-bench-'))
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  const base = git('merge-base', 'origin/main', 'HEAD').stdout.trim()
  if (!base) {
    console.log('No merge base with origin/main, so there is nothing to compare against.')
    return 2
  }
  console.log(BENCH_NOTE)
  const tree = join(scratch, 'base')
  const added = await exec('git', ['worktree', 'add', '--detach', tree, base])
  if (added !== 0) return added
  const installStep = existsSync(join(tree, 'app/bun.lock'))
    ? ['bun', ['install', '--frozen-lockfile', '--cwd', join(tree, 'app')]]
    : ['npm', ['ci', '--prefix', join(tree, 'app')]]
  const steps = [
    installStep,
    [process.execPath, ['scripts/bench.mjs', 'build', join(scratch, 'base.html')], join(tree, 'app')],
    [process.execPath, ['scripts/bench.mjs', 'build', join(scratch, 'change.html')], join(root, 'app')],
    [process.execPath, ['scripts/bench.mjs', '--rounds', String(rounds), '--issues', String(issues), '--json', join(out, 'bench.json'), `base=${join(scratch, 'base.html')}`, `change=${join(scratch, 'change.html')}`], join(root, 'app'), join(out, 'report.md')],
  ]
  for (const [cmd, args, cwd, keep] of steps) {
    const code = await exec(cmd, args, { cwd, keep })
    if (code !== 0) return code
  }
  appendFileSync(join(out, 'report.md'), `\nbase is ${base.slice(0, 7)}, the merge base with origin/main. ${BENCH_NOTE}\n`)
  console.log(`base is ${base.slice(0, 7)}, the merge base with origin/main. ${BENCH_NOTE}`)
  return 0
}

export async function perform({ task, options }, out, runLane = exec) {
  if (task === 'static') return exec(process.execPath, ['--import=../ci/calendar-clock.mjs', '--test', '--test-timeout=60000', '--test-force-exit', 'src/**/*.test.ts', 'scripts/**/*.test.mjs'], { cwd: join(root, 'app') })
  const lane = laneArgs({ task, options })
  if (lane) {
    const check = task === 'server' && options.shard?.startsWith('1/') ? await runLane(process.execPath, ['ci/run.mjs', 'server:static']) : 0
    return Math.max(check, await runLane(process.execPath, lane))
  }
  if (task === 'journey') {
    const code = await exec(process.execPath, ['ci/journeys.mjs', options.journey])
    return Math.max(code, await checkEvidence(out))
  }
  if (task === 'drive') {
    const code = await (options.site ? driveSite(options.site, options.steps) : drive(options.steps))
    return Math.max(code, await checkEvidence(out))
  }
  if (task === 'bench') return bench(options, out)
  if (task === 'proof') {
    const { shoot } = await import('./proof/shoot.mjs')
    const manifest = await shoot({ targets: options.targets, root, out: join(out, 'proof') })
    return manifest.pairs.every(pair => pair.after) ? 0 : 1
  }
  return 2
}

export function summaryMarkdown({ label, sha, code, seconds, problems = [] }) {
  const verdict = problems.length ? 'refused' : code === 0 ? 'passed' : 'failed'
  return [
    `### remote ${label}: ${verdict}`,
    '',
    `Commit \`${(sha || 'unknown').slice(0, 7)}\`${seconds === undefined ? '' : `, ${seconds} s`}.`,
    ...problems.map(problem => `- ${problem}`),
    ...(label.startsWith('bench') ? ['', BENCH_NOTE] : []),
    '',
  ].join('\n')
}

export function setupFor(install) {
  const scope = install.includes('site') ? 'app-server-site' : install.includes('server') ? 'app-server' : 'app'
  const extra = install.filter(dir => dir !== 'server' && dir !== 'site')
  return { scope, extra }
}

export async function main(mode, env = process.env) {
  if (!['plan', 'run'].includes(mode)) {
    console.error(USAGE)
    return 2
  }
  const out = resolve(root, env.REMOTE_OUT || 'remote-out')
  mkdirSync(out, { recursive: true })
  const checked = readTask(env)
  const label = checked.task ? describeTask(checked) : String(env.REMOTE_TASK)
  const sha = env.REMOTE_SHA
  const write = record => {
    writeFileSync(join(out, 'summary.json'), `${JSON.stringify(record, null, 2)}\n`)
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summaryMarkdown(record))
  }
  if (checked.problems.length) {
    for (const problem of checked.problems) console.log(`refused: ${problem}`)
    write({ label, sha, code: 2, problems: checked.problems })
    return 2
  }
  if (mode === 'plan') {
    const plan = planOf(checked)
    console.log(`task ${plan.label}; browser ${plan.browser}; installs ${plan.install.join(' ') || 'nothing more'}`)
    const { scope, extra } = setupFor(plan.install)
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `browser=${plan.browser}\nscope=${scope}\ninstall=${extra.join(' ')}\n`)
    return 0
  }
  const started = Date.now()
  const code = await perform(checked, out).catch(error => {
    console.log(`remote ${label} stopped: ${error.message}`)
    return 1
  })
  const seconds = Math.round((Date.now() - started) / 1000)
  write({ label, sha, code, seconds })
  console.log(`remote ${label}: ${code === 0 ? 'passed' : 'failed'} in ${seconds} s`)
  return code
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv[2])
}
