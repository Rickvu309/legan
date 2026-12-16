import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { LeaseLost, Refused, Revoked, Unreachable } from './api.mjs'
import { AGENTS, invalidRun, probeAgents, questionOf, quiet, wrapPrompt } from './agents.mjs'
import { changedFiles, inside, sha256, validFolder } from './files.mjs'
import { alive } from './home.mjs'
import { UNSETTLED, transition } from './run-machine.mjs'

// The poll loop: asks the server for work, runs each claimed run with its agent in tasks/<folder>, and sends the
// run's events in order. What a run does next is decided only by run-machine.mjs; this file carries out its effects.
//
// Events carry seq 1, 2, 3… per run and stay in the run's outbox, saved to runner-state.json, until the server has
// answered for them. A batch that got no answer is sent again with the same seqs, so nothing is lost or doubled.
// While an agent works quietly, an empty batch every heartbeat keeps the run's lease.
const TERMINAL = new Set(['done', 'failed'])
const BATCH = 100

export function createRunner({
  home, api, commands = { claude: 'claude', codex: 'codex' }, log = line => console.log(line),
  killGraceMs = 3000, heartbeatMs = 20000, retryMs = [250, 500, 1000, 2000, 5000], pollRetryMs = [1000, 2000, 5000, 10000, 30000],
  probeEveryMs = 10 * 60 * 1000,
} = {}) {
  const state = home.readState()
  state.folders ??= {}
  const runs = new Map()
  const lifetime = new AbortController()
  let agents = []
  let finished
  const done = new Promise(ok => { finished = ok })

  const save = () => home.writeState({
    runs: Object.fromEntries([...runs.values()].filter(r => UNSETTLED.has(r.state)).map(r => [r.id, {
      id: r.id, leaseToken: r.leaseToken, folder: r.folder, agent: r.agent, state: r.state, seq: r.seq, pending: r.pending,
      ...(r.pid && { pid: r.pid, command: r.command }),
    }])),
    folders: state.folders,
  })
  const known = folder => (state.folders[folder] ??= { files: {} }).files

  function dispatch(run, input) {
    const next = transition(run.state, input)
    if (!next) return false
    if (input.type !== 'acked') log(`run ${run.id}: ${run.state} → ${next.state}`)
    run.state = next.state
    for (const effect of next.effects) {
      if (effect === 'kill') kill(run)
      else if (effect === 'abort') run.work.abort()
      else if (effect === 'drop') run.pending = []
      else if (effect === 'start') void start(run)
      else if (effect === 'upload') void upload(run)
      else if (effect.send) queue(run, effect.send)
    }
    if (run.state === 'ended') Object.assign(known(run.folder), run.sent)
    if (run.state === 'ended' || run.state === 'lost') {
      clearInterval(run.beat)
      runs.delete(run.id)
    }
    save()
    void flush(run)
    return true
  }

  function queue(run, event) {
    run.seq += 1
    run.pending.push({ seq: run.seq, ...event })
  }

  // An event the agent reported while it works. Only a running run sends them; a stop silences the agent at once.
  function emit(run, event) {
    if (run.state !== 'running') return
    queue(run, event)
    save()
    void flush(run)
  }

  async function flush(run, beat = false) {
    if (run.flushing || lifetime.signal.aborted) return
    run.flushing = true
    let attempt = 0
    try {
      while (run.state !== 'lost' && !lifetime.signal.aborted && (run.pending.length || beat)) {
        const batch = run.pending.slice(0, BATCH)
        let answer
        try {
          answer = await api.events(run.id, run.leaseToken, batch)
        } catch (error) {
          if (error instanceof Unreachable && batch.length) {
            if (attempt === 0) log(`run ${run.id}: couldn't send events (${error.message}). Trying again.`)
            await pause(retryMs[Math.min(attempt++, retryMs.length - 1)])
            continue
          }
          if (!(error instanceof Unreachable)) handleError(run, error)
          return
        }
        beat = false
        attempt = 0
        run.sentAt = Date.now()
        const last = batch.at(-1)?.seq ?? 0
        run.pending = run.pending.filter(e => e.seq > last)
        save()
        if (answer?.stop) dispatch(run, { type: 'stop' })
        if (run.state === 'settling' && !run.pending.length) dispatch(run, { type: 'acked' })
      }
    } finally {
      run.flushing = false
    }
  }

  // Revoked ends everything; a lost lease or a refused request ends only this run.
  function handleError(run, error) {
    if (error instanceof Revoked) return revoke()
    if (error instanceof LeaseLost) {
      log(`run ${run.id}: the server gave this run up (lease_lost). Ending the agent.`)
      return dispatch(run, { type: 'leaseLost' })
    }
    if (error instanceof Refused) {
      log(`run ${run.id}: the server refused it (${error.status} ${error.code ?? ''}). Giving the run up.`)
      return dispatch(run, { type: 'leaseLost' })
    }
    if (!lifetime.signal.aborted && !run.work.signal.aborted) log(`run ${run.id}: ${error.message}`)
  }

  // Tries a request again while the server can't be reached, a few times, then lets the run fail.
  async function retrying(run, request) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await request()
      } catch (error) {
        if (!(error instanceof Unreachable) || attempt >= retryMs.length) throw error
        await pause(retryMs[attempt], run.work.signal)
      }
    }
  }

  function claim(command) {
    const spec = command.run ?? {}
    if (typeof spec.id !== 'string' || typeof spec.leaseToken !== 'string') return log('The server sent a run without an id or lease. Ignored.')
    if (runs.has(spec.id)) return
    const run = {
      id: spec.id, leaseToken: spec.leaseToken, folder: spec.folder, agent: spec.agent, model: spec.model ?? null,
      prompt: spec.prompt, resumeSessionId: spec.resumeSessionId ?? null, inputs: Array.isArray(spec.inputs) ? spec.inputs : [],
      state: 'claimed', seq: 0, pending: [], sent: {}, work: new AbortController(),
    }
    runs.set(run.id, run)
    log(`run ${run.id}: claimed for ${AGENTS[run.agent]?.name ?? run.agent} in tasks/${run.folder}`)
    watch(run)
    if (!validFolder(run.folder)) return dispatch(run, { type: 'fail', error: 'The run names a folder the runner cannot use.' })
    run.cwd = join(home.tasks, run.folder)
    const problem = invalidRun(run)
    if (problem) return dispatch(run, { type: 'fail', error: problem })
    if (!agents.some(a => a.id === run.agent)) return dispatch(run, { type: 'fail', error: `${AGENTS[run.agent].name} is not installed on this computer.`, reason: 'agent_missing' })
    const busy = [...runs.values()].some(r => r !== run && r.folder === run.folder && UNSETTLED.has(r.state) && r.state !== 'settling')
    if (busy) return dispatch(run, { type: 'fail', error: 'Another run is still working in this session’s folder.', reason: 'folder_busy' })
    dispatch(run, { type: 'prepare' })
  }

  // The lease lasts 60 seconds and each event batch renews it. An agent can think quietly for longer than that.
  function watch(run) {
    run.sentAt = Date.now()
    run.beat = setInterval(() => {
      if (!run.flushing && Date.now() - run.sentAt >= heartbeatMs && run.state !== 'settling') void flush(run, true)
    }, Math.max(50, heartbeatMs / 4))
    run.beat.unref()
  }

  async function start(run) {
    try {
      const inputs = join(run.cwd, 'inputs')
      await mkdir(run.cwd, { recursive: true })
      for (const input of run.inputs) {
        const target = inside(inputs, input?.path)
        if (!target || typeof input.fileId !== 'string') throw new Refused(400, 'bad_input', 'The run names an input file outside its folder.')
        const bytes = await retrying(run, () => api.input(run.id, input.fileId))
        if (run.state !== 'preparing') return
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, bytes)
        const name = relative(run.cwd, target).split(sep).join('/')
        known(run.folder)[name] = sha256(bytes)
        log(`run ${run.id}: got ${name} (${bytes.length} bytes)`)
      }
    } catch (error) {
      if (error instanceof Revoked || error instanceof LeaseLost) return handleError(run, error)
      if (run.state === 'preparing') dispatch(run, { type: 'fail', error: `Couldn't get the input files: ${error.message}` })
      return
    }
    if (run.state === 'preparing') spawnAgent(run)
  }

  function spawnAgent(run) {
    const { name, args, parser, defaultModel } = AGENTS[run.agent]
    const model = run.model ?? defaultModel
    const command = commands[run.agent]
    const child = spawn(command, args({ model, sessionId: run.resumeSessionId }), { cwd: run.cwd, stdio: ['pipe', 'pipe', 'pipe'] })
    Object.assign(run, { child, pid: child.pid, command })
    if (!child.pid) {
      child.once('error', error => dispatch(run, { type: 'fail', error: `Couldn't start ${name}: ${error.message}` }))
      return
    }
    dispatch(run, { type: 'spawned' })
    const parse = parser({ cwd: run.cwd })
    // Codex doesn't say which model it runs, so started names the one it was given.
    const named = event => event.type === 'started' && !event.model && model ? { ...event, model } : event
    let outcome = null
    let stderr = ''
    const lines = createInterface({ input: child.stdout })
    lines.on('line', line => {
      for (const event of parse(line)) {
        if (TERMINAL.has(event.type)) outcome ??= event
        else emit(run, named(event))
      }
    })
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000) })
    child.on('error', error => { stderr ||= error.message })
    child.stdin.on('error', () => {})
    child.stdin.end(wrapPrompt(run))
    // close comes after stdout is fully read, so every event the agent printed is in before the run ends.
    // A runner that is shutting down leaves the run for the next start to report.
    child.on('close', code => {
      if (lifetime.signal.aborted) return
      if (run.state === 'stopping') return dispatch(run, { type: 'closed' })
      if (run.state !== 'running') return
      if (outcome?.type === 'done') {
        const question = questionOf(outcome.text)
        if (question) return dispatch(run, { type: 'ended', event: { type: 'question', text: question } })
        run.outcome = outcome
        return dispatch(run, { type: 'finished' })
      }
      const error = outcome?.error ?? (stderr.trim().split('\n').at(-1) || `${name} exited with code ${code} before it finished.`)
      dispatch(run, { type: 'ended', event: { ...outcome, type: 'failed', error } })
    })
  }

  // Result files go up before done, and done lists their ids. A file the server already has is not sent again.
  async function upload(run) {
    try {
      const { changed, skipped } = await changedFiles(run.cwd, known(run.folder))
      const files = []
      for (const file of changed) {
        const { fileId } = await retrying(run, () => api.artifact(run.id, run.leaseToken, file.path, file.bytes))
        if (run.state !== 'uploading') return
        run.sent[file.path] = file.sha
        files.push(fileId)
        log(`run ${run.id}: sent ${file.path} (${file.bytes.length} bytes)`)
      }
      for (const path of skipped) log(`run ${run.id}: ${path} is over 50 MB, so it stays on this computer.`)
      dispatch(run, { type: 'uploaded', event: { ...run.outcome, files } })
    } catch (error) {
      if (error instanceof Revoked || error instanceof LeaseLost) return handleError(run, error)
      if (run.state === 'uploading') dispatch(run, { type: 'fail', error: `Couldn't send the result files: ${error.message}` })
    }
  }

  // SIGTERM, then SIGKILL if the agent is still there after the grace period. The machine hears 'closed' from the child.
  function kill(run) {
    const { child } = run
    if (!child || child.exitCode !== null || child.signalCode !== null) return
    child.kill('SIGTERM')
    setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL') }, killGraceMs).unref()
  }

  // An agent a killed runner left behind. Only a process still running that agent's command is ended.
  async function killOrphan(pid, command) {
    if (!pid || !command || !alive(pid) || process.platform === 'win32') return
    const { stdout } = await quiet('ps', ['-o', 'args=', '-p', String(pid)])
    if (!stdout.includes(basename(command))) return
    log(`Ending agent process ${pid}, left from before the runner restarted.`)
    try { process.kill(pid, 'SIGTERM') } catch {}
    for (const end = Date.now() + killGraceMs; Date.now() < end && alive(pid);) await sleep(50)
    if (alive(pid)) try { process.kill(pid, 'SIGKILL') } catch {}
    for (const end = Date.now() + 2000; Date.now() < end && alive(pid);) await sleep(50)
  }

  // Runs the last runner left unsettled. A run that was working is reported, never run again.
  async function recover() {
    for (const saved of Object.values(state.runs ?? {})) {
      const run = { ...saved, pending: saved.pending ?? [], sent: {}, work: new AbortController() }
      runs.set(run.id, run)
      watch(run)
      if (run.state === 'settling') {
        log(`run ${run.id}: sending what the last runner left unsent.`)
        void flush(run)
        continue
      }
      await killOrphan(run.pid, run.command)
      log(`run ${run.id}: it was working when the runner stopped, so it is reported as failed (runner_restarted).`)
      dispatch(run, { type: 'restarted' })
    }
  }

  function revoke() {
    if (lifetime.signal.aborted) return
    log('This computer is no longer linked to Legan: the server refused its device token. Polling stopped.')
    log('To link it again, get a new pairing code in Legan and run: node runner pair <code> --server <url>')
    for (const run of [...runs.values()]) dispatch(run, { type: 'revoked' })
    stop('revoked')
  }

  function stop(reason) {
    if (lifetime.signal.aborted) return
    lifetime.abort()
    finished(reason)
  }

  function pause(ms, signal) {
    return sleep(ms, undefined, { signal: signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal }).catch(() => {})
  }

  async function probe() {
    agents = await probeAgents(commands, home.tasks)
    log(`Agents on this computer: ${agents.map(a => `${a.name} ${a.version}${a.problem ? ` (${a.problem} problem)` : ''}`).join(', ') || 'none'}`)
  }

  async function loop() {
    let attempt = 0
    while (!lifetime.signal.aborted) {
      let answer
      try {
        const running = [...runs.values()].filter(r => UNSETTLED.has(r.state)).map(r => r.id)
        answer = await api.poll({ agents, running }, lifetime.signal)
      } catch (error) {
        if (lifetime.signal.aborted) break
        if (error instanceof Revoked) return revoke()
        if (attempt === 0) log(`Couldn't poll ${api.origin}: ${error.message} Trying again.`)
        await pause(pollRetryMs[Math.min(attempt++, pollRetryMs.length - 1)])
        continue
      }
      if (attempt > 0) log(`Polling ${api.origin} again.`)
      attempt = 0
      for (const command of Array.isArray(answer?.commands) ? answer.commands : []) {
        if (command?.type === 'run') claim(command)
        else if (command?.type === 'stop') {
          const run = runs.get(command.runId)
          if (run) dispatch(run, { type: 'stop' })
        } else log(`Ignored a command the runner doesn't know: ${command?.type}`)
      }
    }
  }

  return {
    // Polls until close() or a revoked token. Settles with 'closed' or 'revoked'.
    async run() {
      const holder = home.lock()
      if (holder) throw new Error(`Another runner (process ${holder}) is already working from ${home.home}.`)
      lifetime.signal.addEventListener('abort', () => home.unlock(), { once: true })
      await probe()
      setInterval(() => void probe(), probeEveryMs).unref()
      log(`Polling ${api.origin} for work.`)
      await recover()
      loop().catch(error => { log(`The runner stopped: ${error.message}`); stop('crashed') })
      return done
    },
    // Ends every agent and stops polling. A run cut off here is reported by the next start as runner_restarted.
    async close() {
      const children = [...runs.values()].map(r => r.child).filter(c => c && c.exitCode === null && c.signalCode === null)
      stop('closed')
      for (const run of runs.values()) { clearInterval(run.beat); kill(run) }
      await Promise.all(children.map(c => new Promise(ok => c.once('close', ok))))
    },
    runs,
  }
}
