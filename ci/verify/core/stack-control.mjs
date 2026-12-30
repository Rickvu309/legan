import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, openSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { heavySlot, slotHandOff } from '../../../app/scripts/heavy-slot.mjs'
import { processesUnder } from './homes.mjs'
import { evidenceDir, ownsPid, readState, repo, runsHere, scratchDir, statePath } from './runs.mjs'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export function proof(run, line) {
  mkdirSync(evidenceDir(run), { recursive: true })
  appendFileSync(join(evidenceDir(run), 'proof.md'), `${line}\n`)
}

export async function stackUp({ port, build = true, claude = null, model = null, ref = null, twoAddresses = false, invitations = false, switches = [], openPages = false, limitMs = ref ? 900_000 : 240_000 } = {}) {
  await heavySlot(`node ci/verify.mjs stack up${ref ? ' --ref' : ''}`, { stack: true })
  const run = `v-${randomBytes(3).toString('hex')}`
  const work = scratchDir(run)
  mkdirSync(work, { recursive: true })
  mkdirSync(evidenceDir(run), { recursive: true })
  const log = openSync(join(work, 'stack.log'), 'a')
  const child = spawn(process.execPath, [join(import.meta.dirname, 'supervisor.mjs'), run, JSON.stringify({ port, build, claude, model, ref, twoAddresses, invitations, switches, openPages })], { detached: true, stdio: ['ignore', log, log], cwd: repo, env: { ...process.env, ...slotHandOff() } })
  child.unref()
  const started = Date.now()
  for (;;) {
    await sleep(500)
    if (existsSync(statePath(run))) {
      const state = readState(run)
      if (state.ready) {
        proof(run, `# Legan verify run ${run}\n\n- Commit ${state.commit}${state.ref ? ' (a --ref stack)' : ''}, up at ${state.startedAt}, agent ${state.agent}${state.model ? ` capped at --model ${state.model}` : ''}, site ${state.site}${Object.values(state.apps ?? {}).map(address => ` and ${address}`).join('')}`)
        return { run, site: state.site, apps: state.apps ?? null, commit: state.commit, agent: state.agent, model: state.model ?? null, evidence: state.evidence, seconds: Math.round((Date.now() - started) / 1000) }
      }
      if (state.failed) throw new Error(`stack up failed: ${state.failed}\nlog: ${join(work, 'stack.log')}\nthen run: node ci/verify.mjs stack down ${run}`)
    }
    if (child.exitCode !== null) throw new Error(`the stack exited ${child.exitCode}; log: ${join(work, 'stack.log')}`)
    if (Date.now() - started > limitMs) throw new Error(`not ready after ${limitMs / 1000} s; log: ${join(work, 'stack.log')}; run: node ci/verify.mjs stack down ${run}`)
  }
}

export async function stackDown(run) {
  const state = readState(run)
  if (ownsPid(state.pid, run)) {
    process.kill(state.pid, 'SIGTERM')
    for (let i = 0; i < 80 && ownsPid(state.pid, run); i++) await sleep(250)
    if (ownsPid(state.pid, run)) process.kill(state.pid, 'SIGKILL')
  }
  let left = processesUnder(scratchDir(run))
  for (let i = 0; i < 40 && left.length; i++) {
    await sleep(250)
    left = processesUnder(scratchDir(run))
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
