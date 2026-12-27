import { spawn } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { grade } from './grade.mjs'
import { HOME, caseNames, prepare, snapshot } from './sandbox.mjs'

const USAGE = `Usage: node ci/evals/run.mjs run [--case <a,b>] [--trials <n>] [--parallel <n>] [--ref <git ref>] [--label <name>]
       node ci/evals/run.mjs prepare --label <name> [--case <a,b>] [--trials <n>] [--ref <git ref>]
       node ci/evals/run.mjs grade --label <name>
       node ci/evals/run.mjs report [<label>...]

run      makes one sandbox per case and trial, starts the agent of ci/evals/agent.json in it with the task, and grades what reached the fake GitHub.
prepare  only makes the sandboxes and prints each folder and task, for an agent you start yourself; grade then grades them.
--ref    takes the guides and tools from that commit instead of this worktree, so a baseline and a change can be compared.
Sandboxes and results are kept in ${HOME}/<label>.`

const agent = () => JSON.parse(readFileSync(join(import.meta.dirname, 'agent.json'), 'utf8'))
const folderOf = label => join(HOME, label)
const trialsOf = label => (existsSync(folderOf(label)) ? readdirSync(folderOf(label)).filter(name => existsSync(join(folderOf(label), name, 'sandbox.json'))).sort().map(name => join(folderOf(label), name)) : [])

function make({ label, cases, trials, ref }) {
  const commit = snapshot(ref)
  const made = []
  for (const name of cases) for (let trial = 1; trial <= trials; trial++) made.push(prepare({ name, commit, dir: join(folderOf(label), `${name}-${trial}`) }))
  writeFileSync(join(folderOf(label), 'label.json'), JSON.stringify({ label, ref: ref ?? 'worktree', commit, at: new Date().toISOString() }, null, 2))
  return made
}

function start(facts) {
  const { command, promptOn, appendSystemPromptFlag, timeoutMinutes } = agent()
  const args = [...command.slice(1), ...(facts.systemPrompt.trim() ? [appendSystemPromptFlag, facts.systemPrompt] : []), ...(promptOn === 'argument' ? [facts.task] : [])]
  return new Promise(done => {
    const child = spawn(command[0], args, { cwd: facts.work, env: { ...process.env, PATH: `${join(facts.dir, 'bin')}:${process.env.PATH}` }, stdio: ['pipe', 'pipe', 'pipe'] })
    const log = createWriteStream(join(facts.dir, 'transcript.jsonl'))
    child.stdout.pipe(log)
    child.stderr.pipe(createWriteStream(join(facts.dir, 'agent.err')))
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMinutes * 60000)
    child.on('error', error => done({ started: false, why: error.message }))
    child.on('close', code => {
      clearTimeout(timer)
      done({ started: true, code })
    })
    child.stdin.end(promptOn === 'stdin' ? facts.task : '')
  })
}

async function pool(items, size, work) {
  const queue = [...items]
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) await work(queue.shift())
  }))
}

export function table(label, results) {
  const byCase = new Map()
  for (const result of results) byCase.set(result.case, [...(byCase.get(result.case) ?? []), result])
  const rows = [...byCase].map(([name, all]) => {
    const outcomes = new Map()
    for (const { outcome } of all) outcomes.set(outcome, (outcomes.get(outcome) ?? 0) + 1)
    return `  ${name.padEnd(16)} ${all.filter(r => r.pass).length}/${all.length}  ${[...outcomes].map(([outcome, count]) => `${outcome} ${count}`).join(', ')}`
  })
  const passed = results.filter(r => r.pass).length
  return [`${label}: ${passed}/${results.length} passed (${results.length ? Math.round((passed / results.length) * 100) : 0}%)`, ...rows].join('\n')
}

function report(label, io) {
  const results = trialsOf(label).map(dir => grade(dir))
  writeFileSync(join(folderOf(label), 'results.json'), JSON.stringify(results, null, 2))
  io.out(table(label, results))
  for (const result of results.filter(r => !r.pass)) for (const fault of result.faults.slice(0, 3)) io.out(`    ${result.case}: ${fault.slice(0, 200)}`)
  return results
}

export async function main(argv, io) {
  const { values, positionals: [command, ...rest] } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { case: { type: 'string' }, trials: { type: 'string', default: '1' }, parallel: { type: 'string', default: '4' }, ref: { type: 'string' }, label: { type: 'string' }, help: { type: 'boolean' } },
  })
  if (values.help || !['run', 'prepare', 'grade', 'report'].includes(command)) {
    io.out(USAGE)
    return values.help ? 0 : 2
  }
  const label = values.label ?? `run-${new Date().toISOString().replace(/[:.]/g, '-')}`
  if (command === 'report') {
    for (const name of rest.length ? rest : readdirSync(HOME).sort()) report(name, io)
    return 0
  }
  if (command === 'grade') {
    report(label, io)
    return 0
  }
  const cases = values.case ? values.case.split(',') : caseNames()
  mkdirSync(folderOf(label), { recursive: true })
  const made = make({ label, cases, trials: Number(values.trials), ref: values.ref })
  if (command === 'prepare') {
    for (const facts of made) io.out(`${facts.work}\n    ${facts.task}`)
    io.out(`\nIn each folder, put ${resolve(folderOf(label))}/<trial>/bin first on PATH, give the agent the task, then: node ci/evals/run.mjs grade --label ${label}`)
    return 0
  }
  let missing = null
  await pool(made, Number(values.parallel), async facts => {
    const ran = await start(facts)
    if (!ran.started) missing = ran.why
    io.out(`${ran.started ? 'ran ' : 'not started'}  ${facts.name}  ${facts.dir}`)
  })
  if (missing) {
    io.err(`The agent did not start: ${missing}. Its command is in ci/evals/agent.json.`)
    return 2
  }
  const results = report(label, io)
  return results.every(r => r.pass) ? 0 : 1
}

if (process.argv[1] === import.meta.filename) {
  const io = { out: line => console.log(line), err: line => console.error(line) }
  process.exitCode = await main(process.argv.slice(2), io).catch(error => {
    console.error(error.message)
    return 2
  })
}
