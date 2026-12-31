#!/usr/bin/env node
import { fork } from 'node:child_process'
import { randomBytes, randomInt } from 'node:crypto'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { loadavg, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'
import { benchBackend } from './backend.mjs'
import { E2E_ROWS, e2eOnce, openStack, stackUp } from './e2e.mjs'
import { ROWS, score, summarize, table } from './score.mjs'
import { TIMELINES, inCwd, readTimeline, timelinePath } from './timeline.mjs'

const HERE = import.meta.dirname
const FOLDER = 'task-fixture'
const ENDED = new Set(['done', 'failed', 'stopped', 'question'])

export async function eventLinesOf(runnerDir, timeline, cwd) {
  const { AGENTS } = await import(pathToFileURL(join(runnerDir, 'agents.mjs')).href)
  const parse = AGENTS[timeline.agent].parser({ cwd })
  const lines = []
  let end = null
  timeline.lines.forEach(({ line }, i) => {
    for (const event of parse(inCwd(line, cwd))) {
      if (!ENDED.has(event.type)) lines.push(i)
      else end ??= i
    }
  })
  return Object.assign(lines, { end })
}

function bins(dir, env) {
  const make = agent => {
    const file = join(dir, `fake-${agent}`)
    const vars = Object.entries({ ...env, LEGAN_BENCH_AGENT: agent }).map(([k, v]) => `${k}=${JSON.stringify(String(v))}`).join(' ')
    writeFileSync(file, `#!/bin/sh\n${vars} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(HERE, 'fake-agent.mjs'))} "$@"\n`)
    chmodSync(file, 0o755)
    return file
  }
  return { claude: make('claude'), codex: make('codex') }
}

function csv(bytes) {
  const rows = ['date,office,seats,price_vnd,note']
  let size = rows[0].length + 1
  for (let i = 0; size < bytes; i++) {
    const row = `2026-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')},site-${i % 37},${(i * 7) % 120},${randomInt(9000000)},${randomBytes(9).toString('hex')}`
    rows.push(row)
    size += row.length + 1
  }
  return Buffer.from(rows.join('\n') + '\n').subarray(0, bytes)
}

const extraInputs = (count, mb) => Array.from({ length: count }, (_, i) => ({ path: `inputs/data-${i + 1}.csv`, bytes: csv(Math.round(mb * 1024 * 1024)) }))

export async function benchOnce({ runnerDir, timelineName = 'document', speed = 1, inputs = 3, inputMb = 1, keep = false, tools = null }) {
  const timelineFile = existsSync(timelineName) ? resolve(timelineName) : timelinePath(timelineName)
  const timeline = readTimeline(timelineFile)
  const scratch = mkdtempSync(join(tmpdir(), 'legan-bench-'))
  const home = join(scratch, 'home')
  const agentLog = join(scratch, 'agent.json')
  const backend = await benchBackend({ tools })
  let child
  try {
    const { legan } = await import(pathToFileURL(join(runnerDir, 'home.mjs')).href)
    legan(home).writeConfig({ server: backend.url, machineId: backend.machineId, name: 'bench', token: backend.token })
    const fakes = bins(scratch, { LEGAN_BENCH_TIMELINE: timelineFile, LEGAN_BENCH_SPEED: speed, LEGAN_BENCH_PROBE: join(TIMELINES, 'probe.json'), LEGAN_BENCH_LOG: agentLog })
    const cwd = join(home, 'tasks', FOLDER)
    const eventLines = await eventLinesOf(runnerDir, timeline, cwd)

    child = fork(join(HERE, 'runner-child.mjs'), [resolve(runnerDir), home, fakes.claude, fakes.codex], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
    let stderr = ''
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000) })
    const message = type => new Promise((ok, no) => {
      const on = m => { if (m.type === type) { child.off('message', on); ok(m) } }
      child.on('message', on)
      child.once('exit', code => no(new Error(`The runner exited (${code}) before "${type}": ${stderr}`)))
    })
    const { startAt: runnerStartAt } = await message('ready')
    await backend.until(() => backend.machine.polls.length && backend.machine.agents.length, 30000, 'the first poll with agents')

    child.send({ type: 'mark', name: 'queue' })
    const files = [...Object.entries(timeline.inputs ?? {}).map(([path, text]) => ({ path, bytes: Buffer.from(text) })), ...extraInputs(inputs, inputMb)]
    const resume = timeline.args?.includes('resumed-session-id')
    const run = backend.queueRun({ prompt: timeline.prompt, agent: timeline.agent, folder: FOLDER, inputs: files, model: timeline.model, resumeSessionId: resume ? 'bench-resumed-session' : null })
    await backend.until(() => ENDED.has(run.status), timeline.exitMs / speed + 60000, `run ${run.id} to end`)
    await sleep(400)
    const report = message('report')
    child.send({ type: 'report' })
    const { writes, marks, cpu: end, logs } = await report
    const start = marks.queue
    if (!existsSync(agentLog)) throw new Error(`The agent never started: ${backend.events(run.id).at(-1)?.error ?? run.status}`)
    const agent = JSON.parse(readFileSync(agentLog, 'utf8'))
    const result = score({
      runnerStartAt, queuedAt: run.queuedAt, claimAt: run.claimAt, requests: backend.requests, events: backend.events(run.id), eventLines, endLine: eventLines.end,
      agent, writes, cpu: { user: end.user - start.user, system: end.system - start.system }, uploads: run.uploads, expectedFiles: timeline.files ?? {}, status: run.status,
    })
    return { ...result, logs: keep ? logs : undefined }
  } finally {
    if (child && child.exitCode === null) {
      const exited = new Promise(ok => child.once('exit', ok))
      child.send({ type: 'close' })
      await Promise.race([exited, sleep(10000, null, { ref: false })])
      if (child.exitCode === null) child.kill('SIGKILL')
    }
    await backend.close()
    if (!keep) rmSync(scratch, { recursive: true, force: true })
  }
}

export async function e2eRun({ stack, runnerDir, timelineName = 'document', speed = 1, inputs = 3, inputMb = 1 }) {
  const timelineFile = existsSync(timelineName) ? resolve(timelineName) : timelinePath(timelineName)
  const timeline = readTimeline(timelineFile)
  const probe = join(TIMELINES, 'probe.json')
  const files = [...Object.entries(timeline.inputs ?? {}).map(([path, text]) => ({ path, bytes: Buffer.from(text) })), ...extraInputs(inputs, inputMb)]
  const eventLines = await eventLinesOf(runnerDir, timeline, join(tmpdir(), 'legan-bench-cwd'))
  return e2eOnce({ stack, runnerDir, timeline, timelineFile, eventLines, inputs: files, bins: (dir, env) => bins(dir, { LEGAN_BENCH_SPEED: speed, LEGAN_BENCH_PROBE: probe, ...env }) })
}

export async function bench({ sides, runs, ...options }, progress = () => {}) {
  const names = Object.keys(sides)
  const results = Object.fromEntries(names.map(n => [n, []]))
  for (let i = 0; i < runs; i++) {
    for (const name of i % 2 ? names.toReversed() : names) {
      const result = await (options.once ?? (options.stack ? e2eRun : benchOnce))({ ...options, runnerDir: sides[name] })
      results[name].push(result)
      progress(name, i, result)
    }
  }
  return results
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      runner: { type: 'string', default: resolve(HERE, '..') },
      before: { type: 'string' },
      after: { type: 'string' },
      timeline: { type: 'string', default: 'document' },
      speed: { type: 'string', default: '1' },
      runs: { type: 'string' },
      inputs: { type: 'string', default: '3' },
      'input-mb': { type: 'string' },
      json: { type: 'boolean', default: false },
      keep: { type: 'boolean', default: false },
      e2e: { type: 'boolean', default: false },
      tools: { type: 'string' },
      subagents: { type: 'boolean', default: false },
    },
  })
  if (values.tools && (values.e2e || !['up', 'refuses', 'silent'].includes(values.tools))) throw new Error('Give --tools up, --tools refuses or --tools silent, and not with --e2e.')
  if (values.subagents && (values.e2e || values.tools)) throw new Error('Give --subagents without --e2e and --tools. It starts a server and two computers of its own.')
  const paired = values.before || values.after
  if (paired && !(values.before && values.after)) throw new Error('Give both --before <runner dir> and --after <runner dir>.')
  const sides = paired ? { before: resolve(values.before), after: resolve(values.after) } : { runner: resolve(values.runner) }
  const runs = Number(values.runs ?? (paired ? 5 : 1))
  const options = { sides, runs, timelineName: values.timeline, speed: Number(values.speed), inputs: Number(values.inputs), inputMb: Number(values['input-mb'] ?? (values.e2e ? 0.5 : 1)), keep: values.keep, tools: values.tools ?? null }
  const stack = values.e2e ? openStack(await stackUp()) : null
  if (stack) { await stack.ready(); options.stack = stack }
  const team = values.subagents ? await import('./team.mjs') : null
  if (team) Object.assign(options, { once: team.teamOnce, team: await team.openTeam() })
  const rows = team ? team.TEAM_ROWS : stack ? E2E_ROWS : ROWS
  const load = loadavg()[0].toFixed(1)
  const progress = (name, i, r) => process.stderr.write(team ? `run ${i + 1}/${runs} ${name}: started after ${r.firstStart} to ${r.lastStart} ms, went on after ${r.wakes} ms\n` : `run ${i + 1}/${runs} ${name}: ${r.status}, first step ${Math.round(r.firstStep ?? r.screenFirstStep ?? -1)} ms, done ${Math.round(r.sendToDone ?? r.screenDone ?? -1)} ms\n`)
  const results = await bench(options, progress).finally(() => options.team?.close())
  const summary = Object.fromEntries(Object.entries(results).map(([n, r]) => [n, summarize(r, rows)]))
  const meta = { mode: team ? 'one chat with three sub-agents on two computers' : stack ? `e2e ${stack.site}` : 'fake backend', ...(!team && { timeline: values.timeline, speed: options.speed, inputs: `${options.inputs} × ${options.inputMb} MB` }), runs, loadAtStart: Number(load), node: process.version, sides }
  if (values.json) console.log(JSON.stringify({ meta, summary, runs: results }, null, 2))
  else {
    console.log(team ? `${meta.mode}, ${runs} run(s) per side${paired ? ' alternating' : ''}, load ${load}` : `timeline ${meta.timeline} at ${meta.speed}x, ${runs} run(s) per side${paired ? ' alternating' : ''}, inputs ${meta.inputs}, load ${load}${values.tools ? `, tools of Legan: ${values.tools}` : ''}`)
    console.log(table(summary, rows))
  }
  stack?.close()
}
