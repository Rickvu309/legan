import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { cleanEnv } from '../../acceptance/clean-env.mjs'
import { mailbox } from '../../acceptance/local.mjs'
import { readCalls } from '../core/call-log.mjs'
import { startLegan } from '../core/legan.mjs'
import { client } from '../core/session.mjs'
import { makeComputer } from './bench.mjs'
import { COMPUTERS, teamTimes } from './team.mjs'

const READY_MS = 60_000
const TURN_MS = 120_000

async function until(check, what, ms) {
  for (const end = performance.now() + ms; ; await sleep(50)) {
    const found = await check()
    if (found) return found
    if (performance.now() > end) throw new Error(`Timed out after ${ms} ms waiting for ${what}.`)
  }
}

async function openTeam() {
  const work = mkdtempSync(join(tmpdir(), 'legan-bench-team-'))
  const stops = []
  const close = async () => {
    for (const stop of stops.toReversed()) await stop()
    rmSync(work, { recursive: true, force: true })
  }
  try {
    const { site, server } = await startLegan({ work, stops, assets: { fetch: async () => new Response('') }, switches: ['subagents'] })
    return { work, site: site.origin, computers: site.computers, mail: mailbox(server.mailLog), close }
  } catch (error) {
    await close()
    throw error
  }
}

async function signIn({ site, mail }) {
  const api = client(site)
  const call = async (method, path, body) => {
    const { status, data } = await api.json(method, path, body)
    if (status >= 300) throw new Error(`${method} ${path} answered ${status} ${data?.error?.code ?? ''}`)
    return data
  }
  const email = `bench-${randomBytes(4).toString('hex')}@verify-legan.test`
  await call('POST', '/auth/start', { email })
  const code = await until(() => mail.to(email).map(({ body }) => /\b(\d{6})\b/.exec(body.text ?? '')?.[1]).findLast(Boolean), 'the sign-in mail', READY_MS)
  const { workspace } = await call('POST', '/auth/verify', { email, code })
  if (!workspace?.slug) await call('POST', '/auth/workspace', { name: `Bench ${randomBytes(4).toString('hex')}` })
  return call
}

async function teamOnce({ team, runnerDir }) {
  const call = await signIn(team)
  const scratch = mkdtempSync(join(team.work, 'run-'))
  const running = []
  const legan = (computer, args) => spawn(process.execPath, [join(runnerDir, 'cli.mjs'), ...args], { env: { ...cleanEnv(), HOME: computer.home, ...computer.env }, stdio: ['ignore', 'ignore', 'inherit'] })
  try {
    const computers = await Promise.all(COMPUTERS.map(async (name, i) => {
      const computer = makeComputer(join(scratch, String(i)), { remotes: join(scratch, 'remotes'), codex: true, person: i ? 'partner' : 'owner' })
      mkdirSync(computer.env.LEGAN_HOME, { recursive: true })
      const { code } = await call('POST', '/machines/pairing', {})
      const [exit] = await once(legan(computer, ['pair', code, '--server', team.computers, '--name', name]), 'exit')
      if (exit !== 0) throw new Error(`Pairing ${name} exited ${exit}.`)
      running.push(legan(computer, ['start']))
      return computer
    }))
    const machines = await until(async () => {
      const { computers: seen = [] } = await call('GET', '/machines')
      return seen.length === COMPUTERS.length && seen.every(({ status, agents = [] }) => status === 'online' && agents.length === 2) && seen
    }, 'both computers with their agents', READY_MS)
    const main = machines.find(({ name }) => name === COMPUTERS[0])
    const accounts = await until(async () => {
      const { records } = await call('GET', '/sync/snapshot')
      const read = records.filter(({ collection, deleted, data }) => collection === 'agentAccounts' && !deleted && data.method !== 'unread')
      return read.length === machines.length * 2 && read
    }, 'both computers to report their accounts', READY_MS)
    for (const { data: { machine, agent, method, label, person = null } } of accounts) await call('POST', `/machines/${machine}/accounts`, { agent, method, label, person })
    await call('POST', '/sync/mutations', { mutations: [{ mutationId: randomBytes(8).toString('hex'), collection: 'settings', id: 'computer', op: 'put', data: { machine: main.id, subagents: { on: true } } }] })
    const id = () => `bench-${randomBytes(6).toString('hex')}`
    await call('POST', '/runs', { requestId: id(), sessionId: id(), agent: 'claude', message: '[stand-in:team:open] Count what is left in the shop' })
    const times = await until(() => {
      const now = teamTimes(computers.flatMap(({ calls }) => readCalls(calls)))
      return now?.isDone && now
    }, 'the main chat to go on with the answers', TURN_MS)
    return { status: 'done', firstStart: Math.min(...times.starts), lastStart: Math.max(...times.starts), wakes: times.wakes }
  } finally {
    await Promise.all(running.map(async child => {
      if (child.exitCode !== null) return
      const exited = once(child, 'exit')
      child.kill('SIGTERM')
      await Promise.race([exited, sleep(10_000, null, { ref: false })])
      if (child.exitCode === null) child.kill('SIGKILL')
    }))
  }
}

const team = await openTeam()
process.once('disconnect', () => team.close().finally(() => process.exit(1)))
process.on('message', async ({ runnerDir }) => {
  if (!runnerDir) {
    await team.close()
    process.exit(0)
  }
  process.send(await teamOnce({ team, runnerDir }).catch(error => ({ error: error.message })))
})
process.send({ ready: true })
