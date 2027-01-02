import { execFileSync } from 'node:child_process'
import { chmodSync, writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    runner: { type: 'string', multiple: true, default: [resolve(import.meta.dirname, '..')] },
    runs: { type: 'string', default: '5' },
    rtt: { type: 'string', default: '150' },
    real: { type: 'string' },
  },
})
const runners = values.runner.map(folder => resolve(folder))
const load = (folder, name) => import(pathToFileURL(join(folder, name)).href)
const STEPS = ['new pull request', 'update pull request', 'read comments and checks', 'read pull request']
const ROUND_TRIPS = { 'repo view': 3, 'pr list': 3, 'pr view': 3, api: 3, 'pr create': 4, 'ls-remote': 5, fetch: 5, push: 5 }

const gitAt = (folder, ...args) => execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim()

function commitOn(folder, parent, file, text) {
  const blob = execFileSync('git', ['-C', folder, 'hash-object', '-w', '--stdin'], { input: text, encoding: 'utf8' }).trim()
  const entries = gitAt(folder, 'ls-tree', parent).split('\n').filter(Boolean)
  const tree = execFileSync('git', ['-C', folder, 'mktree'], { input: [...entries.filter(line => line.split('\t')[1] !== file), `100644 blob ${blob}\t${file}`, ''].join('\n'), encoding: 'utf8' }).trim()
  return gitAt(folder, 'commit-tree', tree, '-p', parent, '-m', `Bench: ${file}`)
}

async function timed(times, name, work) {
  const from = performance.now()
  const done = await work()
  times[name] = performance.now() - from
  if (done.type !== 'done') throw new Error(`${name}: ${done.reason} ${done.error}`)
  return done
}

async function round(folder, { repo, commands, key, base, branchOf, answers = () => {} }) {
  const [{ deliver }, { feedback }] = await Promise.all([load(folder, 'deliver.mjs'), load(folder, 'feedback.mjs')])
  const times = {}
  const first = commitOn(repo.path, base, 'bench.txt', 'one\n')
  const second = commitOn(repo.path, base, 'bench.txt', 'two\n')
  const [one, two] = [branchOf(1), branchOf(2)]
  gitAt(repo.path, 'update-ref', `refs/heads/${one}`, first)
  gitAt(repo.path, 'update-ref', `refs/heads/${two}`, second)
  const work = { action: 'deliver', order: 'wo_bench', key: 'WO-1', attempt: 1, repository: key, branch: one, base, head: first, title: 'Bench: delivery timing, closed by the bench', body: 'A timing run. It is closed right away.', pullRequest: null }
  const opened = await timed(times, STEPS[0], () => deliver(work, { repo, commands }))
  const { number } = opened.pullRequest
  try {
    await timed(times, STEPS[1], () => deliver({ ...work, attempt: 2, branch: two, head: second, onto: { number, head: first } }, { repo, commands }))
    answers(number)
    await timed(times, STEPS[2], () => feedback({ action: 'feedback', order: 'wo_bench', key: 'WO-1', attempt: 2, repository: key, pullRequest: number }, { repo, commands }))
    answers()
    await timed(times, STEPS[3], () => deliver({ ...work, branch: one, head: second, pullRequest: number }, { repo, commands }))
  } finally {
    gitAt(repo.path, 'update-ref', '-d', `refs/heads/${one}`)
    gitAt(repo.path, 'update-ref', '-d', `refs/heads/${two}`)
  }
  return { times, number, branch: one }
}

function delayed(dir, name, program, cases) {
  const file = join(dir, `delayed-${name}`)
  writeFileSync(file, `#!/bin/sh\ncase " $* " in\n${cases.map(([pattern, trips]) => `  ${pattern}) sleep ${(trips * Number(values.rtt)) / 1000} ;;`).join('\n')}\nesac\nexec '${program.replaceAll("'", `'\\''`)}' "$@"\n`)
  chmodSync(file, 0o755)
  return file
}

function answersFor(hub, number) {
  if (!number) return hub.set(() => ({ graphql: {}, rest: {} }))
  const head = hub.remote(`refs/heads/legan/wo-1-attempt-1`)
  const pull = { number, url: `https://github.com/acme/app/pull/${number}`, state: 'OPEN', headRefOid: head }
  const none = { totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] }
  const identity = { data: { repository: { pullRequest: pull } } }
  const page = { data: { repository: { pullRequest: { ...pull, reviewThreads: none, reviews: none, comments: none } } } }
  return hub.set(() => ({ name: 'acme/app', graphql: { [number]: [identity, page, identity] }, rest: { [`repos/acme/app/commits/${head}/check-runs`]: { total_count: 0, check_runs: [] }, [`repos/acme/app/commits/${head}/status`]: { statuses: [] } } }))
}

async function standIn(folder) {
  const { fakeGitHub } = await load(folder, 'test/fake-github.mjs')
  const cleanups = []
  const hub = fakeGitHub({ after: done => cleanups.push(done) })
  const commands = {
    git: delayed(hub.dir, 'git', 'git', ['ls-remote', 'fetch', 'push'].map(verb => [`*" ${verb} "*`, ROUND_TRIPS[verb]])),
    gh: delayed(hub.dir, 'gh', hub.gh, [['*" auth "*', 0], ...['repo view', 'pr list', 'pr view', 'pr create'].map(verb => [`" ${verb} "*`, ROUND_TRIPS[verb]]), ['*', ROUND_TRIPS.api]]),
  }
  try {
    return await round(folder, { repo: hub.repo, commands, key: hub.repo.key, base: hub.base, branchOf: n => `legan/wo-1-attempt-${n}`, answers: number => answersFor(hub, number) })
  } finally {
    for (const done of cleanups) done()
  }
}

let opened = 0
async function real(folder) {
  const path = resolve(values.real)
  const slug = /github\.com[:/](.+?)(?:\.git)?$/.exec(gitAt(path, 'remote', 'get-url', 'origin'))?.[1]
  if (!slug) throw new Error('--real needs a clone whose origin is on github.com.')
  gitAt(path, 'fetch', '-q', 'origin')
  const stamp = `${Date.now().toString(36)}-${++opened}`
  const names = [1, 2].map(n => `legan/wo-1-attempt-${n}-bench-${stamp}`)
  const repo = { key: `github.com/${slug}`, path, remote: 'origin', defaultBranch: 'main', checks: [] }
  try {
    return await round(folder, { repo, commands: {}, key: repo.key, base: gitAt(path, 'rev-parse', 'origin/HEAD'), branchOf: n => names[n - 1] })
  } finally {
    const [listed] = JSON.parse(execFileSync('gh', ['pr', 'list', '-R', slug, '--head', names[0], '--state', 'open', '--json', 'number'], { encoding: 'utf8' }))
    if (listed) execFileSync('gh', ['pr', 'close', String(listed.number), '-R', slug], { stdio: 'ignore' })
    for (const name of names) {
      if (gitAt(path, 'ls-remote', '--heads', 'origin', `refs/heads/${name}`)) gitAt(path, 'push', '-q', 'origin', `:refs/heads/${name}`)
    }
  }
}

const samples = runners.map(() => [])
for (let n = 0; n < Number(values.runs); n++) {
  for (const [at, folder] of runners.entries()) {
    const done = await (values.real ? real(folder) : standIn(folder))
    samples[at].push(done.times)
    console.error(`run ${n + 1}, ${folder}: ${STEPS.map(step => done.times[step].toFixed(0)).join(' ')}${values.real ? ` (#${done.number}, closed)` : ''}`)
  }
}
const median = all => all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)]
console.log(`\n${values.real ? 'Real GitHub' : `Stand-in GitHub, ${values.rtt} ms a round trip`}, ${values.runs} runs a side, load ${loadavg().map(n => n.toFixed(1)).join(' ')}. ms: median (range)`)
for (const [at, folder] of runners.entries()) {
  console.log(folder)
  for (const step of STEPS) {
    const all = samples[at].map(sample => sample[step])
    console.log(`  ${step.padEnd(26)} ${median(all).toFixed(0).padStart(6)}  (${Math.min(...all).toFixed(0)}-${Math.max(...all).toFixed(0)})`)
  }
}
