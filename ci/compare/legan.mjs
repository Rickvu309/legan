import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { latestRun, sessionState } from '../../app/src/lib/agent/agentSession.ts'
import { goesOnLine, stateWords, subagentsOf, waitsFor } from '../../app/src/pages/assist/subagents.ts'
import { messagesUsedLine } from '../../app/src/pages/assist/messagesUsed.ts'
import { mailbox } from '../acceptance/local.mjs'
import { startLegan } from '../verify/core/legan.mjs'
import { client, cookieHeader } from '../verify/core/session.mjs'
import { makeComputer } from '../verify/factory/bench.mjs'
import { endAll } from './open.mjs'
import { PLACE } from './service.mjs'
import { output, putClaude, putCodex, until, withoutOwn } from './shared.mjs'
import { openWire } from './wire.mjs'

const { talkFacts, talksOf } = await import('../../app/src/pages/assist/talks.ts').catch(() => ({ talksOf: () => [] }))
const NAMES = { here: 'First computer', there: PLACE }
const id = () => `compare-${randomBytes(6).toString('hex')}`

export async function openLegan({ work, real, codex = null, service, stops }) {
  const { site, server } = await startLegan({ work, stops, assets: { fetch: async () => new Response('') }, switches: ['subagents'] })
  const api = client(site.origin)
  const wires = {}
  for (const name of ['page', ...Object.keys(NAMES)]) wires[name] = await openWire({ name, to: site.port, opening: 2, stops })
  const pageAsk = async (method, path, body, signal = AbortSignal.timeout(60_000)) => {
    const res = await fetch(`http://localhost:${wires.page.port}/api${path}`, { method, headers: { origin: site.origin, cookie: cookieHeader(api.session()), ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body), redirect: 'manual', signal })
    const text = await res.text()
    if (res.status >= 300) throw new Error(`The page: ${method} ${path} answered ${res.status} ${text.slice(0, 500)}`)
    return JSON.parse(text)
  }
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
  const turnsOn = {}
  const homes = {}
  for (const [i, [place, name]] of Object.entries(NAMES).entries()) {
    const computer = makeComputer(join(work, `computer-${i}`), { remotes: join(work, 'remotes') })
    mkdirSync(computer.env.LEGAN_HOME, { recursive: true })
    const env = { ...withoutOwn(), HOME: computer.home, ...computer.env, LEGAN_CLAUDE: putClaude(join(computer.home, 'own'), { real, service, email }), ...(codex && { PATH: process.env.PATH, LEGAN_CODEX: await putCodex(computer.home, { real: codex, service, auth: (await import('../../runner/install/codex-tools-check.mjs')).signedInCodex() }) }) }
    const legan = args => spawn(process.execPath, [join(import.meta.dirname, '../../runner/cli.mjs'), ...args], { env, stdio: ['ignore', 'ignore', 'inherit'], detached: true })
    const { code: pairing } = await call('POST', '/machines/pairing', {})
    const [exit] = await once(legan(['pair', pairing, '--server', `http://localhost:${wires[place].port}`, '--name', name]), 'exit')
    if (exit !== 0) throw new Error(`Pairing ${name} exited ${exit}.`)
    homes[place] = join(work, `computer-${i}`)
    turnsOn[place] = () => {
      const child = legan(['start'])
      stops.push(() => child.kill('SIGTERM'))
    }
    turnsOn[place]()
  }
  const machines = await until(async () => {
    const { computers: seen = [] } = await call('GET', '/machines')
    return seen.length === 2 && seen.every(({ status, agents = [] }) => status === 'online' && agents.length >= (codex ? 2 : 1)) && seen
  }, 'both computers')
  console.log(JSON.stringify(machines.map(({ name, agents }) => [name, agents])))
  if (machines.some(({ agents }) => agents.some(({ problem }) => problem))) throw new Error(`An agent can't start: ${codex ? await output(process.execPath, [join(import.meta.dirname, 'sandbox-look.mjs'), codex], { env: { ...withoutOwn(), HOME: homes.here, LEGAN_HOME: join(homes.here, '.legan') } }).catch(error => error.message) : ''}`)
  const accounts = await until(async () => {
    const { records } = await call('GET', '/sync/snapshot')
    const read = records.filter(({ collection, deleted, data }) => collection === 'agentAccounts' && !deleted && data.method !== 'unread')
    return read.length >= (codex ? 4 : 2) && read
  }, 'both accounts')
  for (const { data: { machine, agent, method, label, person = null } } of accounts) await call('POST', `/machines/${machine}/accounts`, { agent, method, label, person })
  const at = Object.fromEntries(Object.entries(NAMES).map(([place, name]) => [place, machines.find(one => one.name === name).id]))
  await call('POST', '/sync/mutations', { mutations: [{ mutationId: id(), collection: 'settings', id: 'computer', op: 'put', data: { machine: at.here, subagents: { on: true, ...(codex && { source: accounts.find(({ data }) => data.agent === 'codex' && data.machine === at.here).data.source }) } } }] })
  const answerOf = async (first, words, sessionId) => {
    let [run, after] = [first, 0]
    for (const end = Date.now() + 300_000; Date.now() < end;) {
      const { events, lastSeq } = await pageAsk('GET', `/runs/${run}/events?after=${after}&wait=1`)
      if (JSON.stringify(events).includes(words)) return Date.now()
      if (!events.length) {
        const { records } = await pageAsk('GET', '/sync/snapshot')
        const chat = records.find(({ collection, id: one }) => collection === 'agentSessions' && one === sessionId)
        const next = chat && latestRun({ id: sessionId, runs: [], activities: [], ...chat.data })?.id
        if (next && next !== run) {
          [run, after] = [next, 0]
          continue
        }
        await new Promise(done => setTimeout(done, 50))
      }
      after = lastSeq
    }
    throw new Error('The page did not get the answer')
  }
  return {
    root: join(homes.here),
    place: work,
    wires: Object.values(wires),
    turnOff() {
      wires.there.isDead = true
      return endAll(homes.there)
    },
    turnOn() {
      wires.there.cut()
      wires.there.isDead = false
      turnsOn.there()
    },
    async isOff() {
      const { computers } = await call('GET', '/machines')
      return computers.find(({ id: one }) => one === at.there).status === 'offline'
    },
    async start(message, place, words = null, agent = 'claude') {
      if (words) {
        await pageAsk('GET', '/auth/session')
        await new Promise(done => setTimeout(done, 50))
      }
      const began = Date.now()
      const sessionId = id()
      const send = (ask, text) => ask('POST', '/runs', { requestId: id(), sessionId, message: text, pick: { agent, machine: at[place], chosen: true } })
      const { run } = await send(words ? pageAsk : call, message)
      const shown = words && answerOf(run.id, words, sessionId)
      shown?.catch(() => {})
      const sessions = async () => {
        const { records } = await call('GET', '/sync/snapshot')
        return records.filter(({ collection, deleted }) => collection === 'agentSessions' && !deleted).map(({ id: one, data }) => ({ id: one, runs: [], activities: [], ...data }))
      }
      const page = async () => {
        const all = await sessions()
        const main = all.find(one => one.id === sessionId)
        const parts = subagentsOf(all, sessionId)
        const answer = await call('GET', `/subagents/chats/${sessionId}`).catch(() => null)
        const read = answer && 'main' in answer ? answer.main : null
        const waits = waitsFor(main, parts)
        const line = goesOnLine(read, waits, parts.filter(one => read?.subagents.find(({ session }) => session === one.id)?.state === 'asks_you').map(one => ({ id: one.id, name: one.title })))
        return { chat: sessionState(main), line: [line?.lead, line?.text, answer?.messagesUsed && messagesUsedLine(answer.messagesUsed)].filter(Boolean).join(' '), parts: parts.map(one => `${one.title}: ${stateWords(one, null, read?.subagents.find(({ session }) => session === one.id))}`).concat(talksOf(answer).map(talk => `Talk: ${talkFacts(talk, 'Claude Code', talk.needsYou).join(' · ')}`)), asksPerson: parts.filter(one => read?.subagents.find(({ session }) => session === one.id)?.state === 'asks_you').map(one => latestRun(one).id), raw: { main, parts, answer } }
      }
      const stop = async () => {
        const main = (await sessions()).find(one => one.id === sessionId)
        return call('POST', `/runs/${latestRun(main).id}/stop`)
      }
      const reply = (run, text) => call('POST', `/runs/${run}/answer`, { requestId: id(), text })
      return { began, shown, page, stop, reply, more: text => send(call, text), async isDone() {
        const { run: now } = await call('GET', `/runs/${run.id}`)
        if (['failed', 'stopped', 'lost', 'waiting_input'].includes(now.state)) throw new Error(`Legan: ${now.state} ${now.error}`)
        return now.state === 'done'
      } }
    },
  }
}
