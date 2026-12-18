import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, openSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { evidenceDir, ownsPid, readState, repo, runsHere, scratchDir, statePath } from './runs.mjs'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export function proof(run, line) {
  mkdirSync(evidenceDir(run), { recursive: true })
  appendFileSync(join(evidenceDir(run), 'proof.md'), `${line}\n`)
}

export async function stackUp({ port, build = true, claude = null, limitMs = 240_000 } = {}) {
  const run = `v-${randomBytes(3).toString('hex')}`
  const work = scratchDir(run)
  mkdirSync(work, { recursive: true })
  mkdirSync(evidenceDir(run), { recursive: true })
  const log = openSync(join(work, 'stack.log'), 'a')
  const child = spawn(process.execPath, [join(import.meta.dirname, 'supervisor.mjs'), run, JSON.stringify({ port, build, claude })], { detached: true, stdio: ['ignore', log, log], cwd: repo })
  child.unref()
  const started = Date.now()
  for (;;) {
    await sleep(500)
    if (existsSync(statePath(run))) {
      const state = readState(run)
      if (state.ready) {
        proof(run, `# Legan verify run ${run}\n\n- Commit ${state.commit}, up at ${state.startedAt}, agent ${state.agent}, site ${state.site}`)
        return { run, site: state.site, agent: state.agent, evidence: state.evidence, seconds: Math.round((Date.now() - started) / 1000) }
      }
      if (state.failed) throw new Error(`stack up failed: ${state.failed}\nlog: ${join(work, 'stack.log')}\nthen run: node ci/verify.mjs stack down ${run}`)
    }
    if (child.exitCode !== null) throw new Error(`the stack exited ${child.exitCode}; log: ${join(work, 'stack.log')}`)
    if (Date.now() - started > limitMs) throw new Error(`not ready after ${limitMs / 1000} s; log: ${join(work, 'stack.log')}; run: node ci/verify.mjs stack down ${run}`)
  }
}

export function processesIn(folder) {
  const table = execFileSync('ps', ['-eo', 'pid=,command='], { encoding: 'utf8' })
  return table.split('\n').map(line => line.trim().match(/^(\d+) (.*)$/)).filter(m => m && m[2].includes(folder) && Number(m[1]) !== process.pid).map(m => Number(m[1]))
}

export async function stackDown(run) {
  const state = readState(run)
  if (ownsPid(state.pid, run)) {
    process.kill(state.pid, 'SIGTERM')
    for (let i = 0; i < 80 && ownsPid(state.pid, run); i++) await sleep(250)
    if (ownsPid(state.pid, run)) process.kill(state.pid, 'SIGKILL')
  }
  let left = processesIn(scratchDir(run))
  for (let i = 0; i < 40 && left.length; i++) {
    await sleep(250)
    left = processesIn(scratchDir(run))
  }
  for (const pid of left) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
  rmSync(scratchDir(run), { recursive: true, force: true })
  proof(run, `- Stack down ${new Date().toISOString()}${left.length ? `, killed ${left.length} process${left.length === 1 ? '' : 'es'} that outlived it` : ''}`)
  return { run, stopped: true, killed: left.length, evidence: evidenceDir(run), kept: existsSync(evidenceDir(run)) ? readdirSync(evidenceDir(run)) : [] }
}

export const stackList = () => runsHere().map(s => ({ run: s.run, up: ownsPid(s.pid, s.run), site: s.site, commit: s.commit, startedAt: s.startedAt }))
