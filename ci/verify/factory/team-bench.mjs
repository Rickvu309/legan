import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { cleanEnv } from '../../acceptance/clean-env.mjs'
import { readCalls } from '../core/call-log.mjs'
import { makeComputer } from './bench.mjs'
import { COMPUTERS, teamTimes } from './team.mjs'
import { end, letSubagentsStart, openServer, pair, READY_MS, signIn, until, useAccounts } from './team-server.mjs'

const TURN_MS = 120_000

async function teamOnce({ team, runnerDir }) {
  const call = await signIn(team)
  const scratch = mkdtempSync(join(team.work, 'run-'))
  const running = []
  const cli = join(runnerDir, 'cli.mjs')
  try {
    const computers = await Promise.all(COMPUTERS.map(async (name, i) => {
      const computer = makeComputer(join(scratch, String(i)), { remotes: join(scratch, 'remotes'), codex: true, person: i ? 'partner' : 'owner' })
      const env = { HOME: computer.home, ...computer.env }
      mkdirSync(computer.env.LEGAN_HOME, { recursive: true })
      await pair(call, { cli, env, server: team.computers, name })
      running.push(spawn(process.execPath, [cli, 'start'], { env: { ...cleanEnv(), ...env }, stdio: ['ignore', 'ignore', 'inherit'] }))
      return computer
    }))
    const machines = await until(async () => {
      const { computers: seen = [] } = await call('GET', '/machines')
      return seen.length === COMPUTERS.length && seen.every(({ status, agents = [] }) => status === 'online' && agents.length === 2) && seen
    }, 'both computers with their agents', READY_MS)
    const main = machines.find(({ name }) => name === COMPUTERS[0])
    await useAccounts(call, machines.length * 2)
    await letSubagentsStart(call, main.id)
    const id = () => `bench-${randomBytes(6).toString('hex')}`
    await call('POST', '/runs', { requestId: id(), sessionId: id(), agent: 'claude', message: '[stand-in:team:open] Count what is left in the shop' })
    const times = await until(() => {
      const now = teamTimes(computers.flatMap(({ calls }) => readCalls(calls)))
      return now?.isDone && now
    }, 'the main chat to go on with the answers', TURN_MS)
    return { status: 'done', firstStart: Math.min(...times.starts), lastStart: Math.max(...times.starts), wakes: times.wakes }
  } finally {
    await Promise.all(running.map(end))
  }
}

const team = await openServer(['subagents'])
process.once('disconnect', () => team.close().finally(() => process.exit(1)))
process.on('message', async ({ runnerDir }) => {
  if (!runnerDir) {
    await team.close()
    process.exit(0)
  }
  process.send(await teamOnce({ team, runnerDir }).catch(error => ({ error: error.message })))
})
process.send({ ready: true })
