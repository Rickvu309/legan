import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { mailbox } from '../acceptance/local.mjs'
import { startLegan } from '../verify/core/legan.mjs'
import { client } from '../verify/core/session.mjs'
import { makeComputer } from '../verify/factory/bench.mjs'
import { PLACE } from './service.mjs'
import { putClaude, until, withoutOwn } from './shared.mjs'

const NAMES = { here: 'First computer', there: PLACE }
const id = () => `compare-${randomBytes(6).toString('hex')}`

export async function openLegan({ work, real, service, stops }) {
  const { site, server } = await startLegan({ work, stops, assets: { fetch: async () => new Response('') }, switches: ['subagents'] })
  const api = client(site.origin)
  const call = async (method, path, body) => {
    const { status, data } = await api.json(method, path, body)
    if (status >= 300) throw new Error(`${method} ${path} answered ${status} ${JSON.stringify(data)}`)
    return data
  }
  const mail = mailbox(server.mailLog)
  const email = 'person@compare.test'
  await call('POST', '/auth/start', { email })
  const code = await until(() => mail.to(email).map(({ body }) => /\b(\d{6})\b/.exec(body.text ?? '')?.[1]).findLast(Boolean), 'the sign-in mail')
  const { workspace } = await call('POST', '/auth/verify', { email, code })
  if (!workspace?.slug) await call('POST', '/auth/workspace', { name: 'Compare' })
  for (const [i, name] of Object.values(NAMES).entries()) {
    const computer = makeComputer(join(work, `computer-${i}`), { remotes: join(work, 'remotes') })
    mkdirSync(computer.env.LEGAN_HOME, { recursive: true })
    const env = { ...withoutOwn(), HOME: computer.home, ...computer.env, LEGAN_CLAUDE: putClaude(join(computer.home, 'own'), { real, service, email }) }
    const legan = args => spawn(process.execPath, ['runner/cli.mjs', ...args], { env, stdio: ['ignore', 'ignore', 'inherit'] })
    const { code: pairing } = await call('POST', '/machines/pairing', {})
    const [exit] = await once(legan(['pair', pairing, '--server', site.computers, '--name', name]), 'exit')
    if (exit !== 0) throw new Error(`Pairing ${name} exited ${exit}.`)
    const child = legan(['start'])
    stops.push(() => child.kill('SIGTERM'))
  }
  const machines = await until(async () => {
    const { computers: seen = [] } = await call('GET', '/machines')
    return seen.length === 2 && seen.every(({ status, agents = [] }) => status === 'online' && agents.length) && seen
  }, 'both computers')
  console.log(JSON.stringify(machines.map(({ name, agents }) => [name, agents])))
  const accounts = await until(async () => {
    const { records } = await call('GET', '/sync/snapshot')
    const read = records.filter(({ collection, deleted, data }) => collection === 'agentAccounts' && !deleted && data.method !== 'unread')
    return read.length >= 2 && read
  }, 'both accounts')
  for (const { data: { machine, agent, method, label, person = null } } of accounts) await call('POST', `/machines/${machine}/accounts`, { agent, method, label, person })
  const at = Object.fromEntries(Object.entries(NAMES).map(([place, name]) => [place, machines.find(one => one.name === name).id]))
  await call('POST', '/sync/mutations', { mutations: [{ mutationId: id(), collection: 'settings', id: 'computer', op: 'put', data: { machine: at.here, subagents: { on: true } } }] })
  return {
    async start(message, place) {
      const began = Date.now()
      const { run } = await call('POST', '/runs', { requestId: id(), sessionId: id(), message, pick: { agent: 'claude', machine: at[place], chosen: true } })
      return { began, async isDone() {
        const { run: now } = await call('GET', `/runs/${run.id}`)
        if (['failed', 'stopped', 'lost', 'waiting_input'].includes(now.state)) throw new Error(`Legan: ${now.state} ${now.error}`)
        return now.state === 'done'
      } }
    },
  }
}
