import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { EXPECTS, TERMINAL, checkHistory, loadHistory, saveHistory } from './core/history.mjs'
import { agentStarts, knownRunners } from './core/runners.mjs'
import { processesUnder } from './core/homes.mjs'
import { startEvidence } from './core/evidence.mjs'
import { evidenceDir, evidenceRoot, readAccount } from './core/runs.mjs'
import { client, target as resolveTarget } from './core/session.mjs'
import { proof } from './core/stack-control.mjs'

export const summary = 'start a run through the public API, follow it, save its event history and check it; check a saved history'

const NEMESES = ['restart-server', 'kill-runner']
const USAGE = `Usage:
  node ci/verify.mjs run <run> "<message>" [--expect <state>] [--file <name>]... [--nemesis restart-server|kill-runner]
                     [--runner <id>] [--project <id>] [--issue <id>] [--timeout <s>] [--json]
  node ci/verify.mjs run --site <origin> --cookie-file <file> "<message>" [--expect <state>] [--file <name>]... [--runner <id>]
  node ci/verify.mjs run check <history.jsonl> [--expect <state>] [--file <name>]... [--json]

It starts the run with POST /api/runs, follows it to a final state, saves history.jsonl (event kinds, sequence
numbers and times only) and run.json under the run's evidence folder, then checks: sequence numbers contiguous and
unique, the final state is --expect (default done), each --file is present, and the agent started once.
--runner <id> sends the run to that throwaway computer from runner up. --nemesis works on a local run only:
restart-server stops the server mid-run and starts it again on the same database; kill-runner SIGKILLs the runner
and its agent (pick the runner with --runner when there are several). A lost run never reruns by itself, so with
kill-runner expect lost. States: ${EXPECTS.join(', ')}. Exit 0 when every check passed, 1 when one failed.`

const sleep = ms => new Promise(r => setTimeout(r, ms))

function report(io, values, checks, extra) {
  const ok = checks.every(c => c.ok)
  if (values.json) io.out(JSON.stringify({ ok, ...extra, checks }))
  else {
    for (const c of checks) io.out(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.detail ? ` (${c.detail})` : ''}`)
    io.out(ok ? `passed${extra.history ? `: ${extra.history}` : ''}` : `failed${extra.history ? `: ${extra.history}` : ''}`)
  }
  return ok ? 0 : 1
}

async function allEvents(api, runId) {
  const events = []
  for (let after = 0, page = 0; page < 1000; page++) {
    const { status, data } = await api.json('GET', `/runs/${runId}/events?after=${after}`)
    if (status !== 200) throw new Error(`/runs/${runId}/events answered ${status}`)
    events.push(...data.events)
    if (!data.more || !data.events.length) return events
    after = Math.max(...data.events.map(e => e.seq))
  }
  return events
}

async function get(api, path) {
  try {
    const { status, data } = await api.json('GET', path)
    return status === 200 ? data : null
  } catch {
    return null
  }
}

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({
      args: argv, allowPositionals: true,
      options: {
        expect: { type: 'string' }, file: { type: 'string', multiple: true, default: [] }, nemesis: { type: 'string' },
        runner: { type: 'string' }, project: { type: 'string' }, issue: { type: 'string' }, timeout: { type: 'string' },
        site: { type: 'string' }, 'cookie-file': { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' },
      },
    })
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE}`)
    return 2
  }
  const { values, positionals } = parsed
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  if (values.expect && !EXPECTS.includes(values.expect)) {
    io.err(`--expect is one of ${EXPECTS.join(', ')}`)
    return 2
  }
  if (positionals[0] === 'check') {
    if (positionals.length !== 2) {
      io.err(USAGE)
      return 2
    }
    let loaded
    try {
      loaded = loadHistory(resolve(io.cwd, positionals[1]))
    } catch (error) {
      io.err(error.message)
      return 2
    }
    const saved = loaded.run
    const checks = checkHistory(loaded.events, { ...saved, expect: values.expect ?? saved.expect, wantFiles: values.file.length ? values.file : saved.wantFiles })
    return report(io, values, checks, { history: resolve(io.cwd, positionals[1]) })
  }

  const [runId, message, ...extra] = values.site ? [null, ...positionals] : positionals
  if (!message || extra.length) {
    io.err(USAGE)
    return 2
  }
  if (values.nemesis && !NEMESES.includes(values.nemesis)) {
    io.err(`--nemesis is one of ${NEMESES.join(', ')}`)
    return 2
  }
  if (values.nemesis && values.site) {
    io.err('--nemesis works on a local run only; it never restarts or kills anything behind a deployed site')
    return 2
  }
  if (values.timeout !== undefined && !/^\d+$/.test(values.timeout)) {
    io.err('--timeout takes seconds')
    return 2
  }
  let t
  try {
    t = resolveTarget({ run: runId, site: values.site, cookieFile: values['cookie-file'] && resolve(io.cwd, values['cookie-file']) })
  } catch (error) {
    io.err(error.message)
    return 2
  }
  const runners = knownRunners().filter(r => r.site === t.site)
  let runner = null
  if (values.runner) {
    runner = runners.find(r => r.id === values.runner)
    if (!runner) {
      io.err(`no runner ${values.runner} for ${t.site}; node ci/verify.mjs runner list shows them`)
      return 2
    }
  } else if (values.nemesis === 'kill-runner') {
    const alive = runners.filter(r => r.alive)
    if (alive.length !== 1) {
      io.err(`kill-runner needs one runner to kill; ${alive.length} are alive for this run, so name one with --runner <id>`)
      return 2
    }
    runner = alive[0]
  }
  const expect = values.expect ?? (values.nemesis === 'kill-runner' ? 'lost' : 'done')
  const api = client(t.site, t.token)
  const step = line => !values.json && io.out(line)
  try {
    const sessionId = `ses-verify-${randomBytes(4).toString('hex')}`
    const started = await api.json('POST', '/runs', {
      requestId: `verify-${randomBytes(8).toString('hex')}`, sessionId, message, agent: 'claude',
      ...(values.project ? { projectId: values.project } : {}), ...(values.issue ? { issueId: values.issue } : {}), ...(runner ? { machineId: runner.machineId } : {}),
    })
    if (started.status !== 200) throw new Error(`POST /runs answered ${started.status}${started.data?.error?.code ? ` (${started.data.error.code})` : ''}`)
    const id = started.data.run.id
    step(`started ${id} in session ${sessionId}${runner ? ` on ${runner.name}` : ''}`)
    const dir = join(t.live ? join(evidenceRoot, `live-${new Date().toISOString().slice(0, 10)}`) : evidenceDir(t.run), 'runs', id)
    mkdirSync(dir, { recursive: true })
    const evidence = await startEvidence(dir, { run: t.run, site: t.site, live: t.live, kind: 'run', account: t.live ? {} : readAccount(t.run) })
    const facts = {}
    if (values.nemesis) {
      for (const end = Date.now() + 30_000; ; await sleep(250)) {
        const page = await get(api, `/runs/${id}/events?after=0`)
        if ((page?.events.length ?? 0) >= 3) break
        if (Date.now() > end) throw new Error('the run did not get under way within 30 s, so the nemesis never ran')
      }
      if (values.nemesis === 'restart-server') {
        const answer = await fetch(`${t.state.control}/server/restart`, { method: 'POST', body: JSON.stringify({ downMs: 3000 }), signal: AbortSignal.timeout(90_000) }).then(r => r.json())
        if (answer.error) throw new Error(`restart-server failed: ${answer.error}`)
        facts.nemesis = { kind: 'restart-server', ...answer }
        step(`nemesis restart-server: stopped in ${answer.stopMs} ms (exit ${answer.exitCode}), down 3 s, started in ${answer.startMs} ms`)
      } else {
        const pids = processesUnder(runner.home)
        for (const pid of pids) {
          try {
            process.kill(pid, 'SIGKILL')
          } catch {}
        }
        facts.nemesis = { kind: 'kill-runner', runner: runner.id, killed: pids.length }
        step(`nemesis kill-runner: SIGKILL to ${pids.length} process${pids.length === 1 ? '' : 'es'} of ${runner.name}`)
      }
    }
    const limit = Number(values.timeout ?? (values.nemesis === 'kill-runner' ? 180 : 120)) * 1000
    let record = null
    let last = ''
    for (const end = Date.now() + limit; ; await sleep(1000)) {
      record = (await get(api, `/runs/${id}`))?.run ?? record
      if (record && record.state !== last) {
        step(`state ${record.state}`)
        last = record.state
      }
      if (record && TERMINAL.includes(record.state)) break
      if (Date.now() > end) break
    }
    if (values.nemesis === 'kill-runner' && record?.state === 'lost') {
      await sleep(5000)
      record = (await get(api, `/runs/${id}`))?.run ?? record
      step(`5 s after lost: state ${record.state}`)
    }
    const events = await allEvents(api, id)
    const worker = runners.find(r => r.machineId && r.machineId === record?.machineId) ?? runner
    const summaryOf = {
      id, sessionId, state: record?.state ?? 'unknown', reason: record?.reason ?? null, lostWhile: record?.lostWhile ?? null,
      files: (record?.files ?? []).map(f => f.path), expect, wantFiles: values.file, runner: worker?.id ?? null,
      agentStarts: worker ? agentStarts(worker.home, sessionId) : null, ...facts,
    }
    saveHistory(dir, events, summaryOf)
    const checks = checkHistory(events, summaryOf)
    writeFileSync(join(dir, 'checks.json'), JSON.stringify(checks, null, 2) + '\n')
    await evidence.finish(checks.map(c => ({ step: c.name, ok: c.ok, ms: 0, ...(c.detail ? { error: c.detail } : {}) })), { runner: worker })
    if (!t.live) proof(t.run, `- run ${id}${values.nemesis ? ` with nemesis ${values.nemesis}` : ''}: ${checks.every(c => c.ok) ? 'passed' : 'failed'} (${summaryOf.state}, ${events.length} events), ${dir}`)
    return report(io, values, checks, { run: id, state: summaryOf.state, events: events.length, history: join(dir, 'history.jsonl') })
  } catch (error) {
    io.err(`run failed: ${error.message}`)
    return 1
  }
}
