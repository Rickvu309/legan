import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, closeSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanEnv } from '../../acceptance/clean-env.mjs'
import { readCalls } from '../core/call-log.mjs'
import { processesUnder } from '../core/homes.mjs'
import { repo } from '../core/runs.mjs'
import { client, signInLocal } from '../core/session.mjs'
import { serverSnapshot } from '../core/snapshot.mjs'
import { CHECKS, makeBench } from './bench.mjs'

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
export const requestId = () => randomBytes(8).toString('hex')
const paragraph = text => ({ id: randomBytes(4).toString('hex'), type: 'p', text })
const ENDED = new Set(['done', 'failed', 'stopped', 'lost', 'waiting_input'])

export async function until(look, what, ms = 30_000) {
  for (const end = Date.now() + ms; ; await sleep(150)) {
    const found = await look()
    if (found) return found
    if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`)
  }
}

export async function createWorld({ state, dir, checks = [CHECKS.passing, CHECKS.failing], factory = true, signedIn }) {
  const cli = join(state.source ?? repo, 'runner/cli.mjs')
  const { version } = JSON.parse(readFileSync(join(state.source ?? repo, 'runner/package.json'), 'utf8'))
  const bench = makeBench(dir)
  const person = signedIn ?? await signInLocal(state, { builder: true })
  const api = client(state.site, person.token)
  const runners = new Map()
  const made = {}
  const turnOn = async who => {
    const { status, data } = await who.json('POST', '/sync/mutations', { clientId: 'factory-world', mutations: [{ mutationId: requestId(), collection: 'storeValues', id: 'settings', op: 'put', data: { value: { features: { factory: { enabled: true } } } } }] })
    if (status !== 200 || data?.results?.[0]?.status !== 'applied') throw new Error(`the factory switch answered ${status} ${data?.results?.[0]?.status ?? ''}`)
  }
  if (factory) await turnOn(api)

  const ask = async (method, path, body, who = api) => {
    const { status, data } = await who.json(method, path, method === 'GET' ? undefined : body ?? {})
    return { status, data, code: data?.error?.code ?? null, message: data?.error?.message ?? null }
  }
  const must = async (...args) => {
    const answer = await ask(...args)
    if (answer.status >= 300) throw new Error(`${args[0]} ${args[1]} answered ${answer.status} ${answer.code ?? ''} ${answer.message ?? ''}`)
    return answer.data
  }
  const all = async (collection, token = person.token) => {
    const rows = await serverSnapshot(state.site, token)
    if (!Array.isArray(rows)) throw new Error(`the server copy answered ${rows.status}`)
    return rows.filter(row => row.collection === collection)
  }
  const read = async (collection, id) => (await all(collection)).find(row => row.id === id)?.data ?? null
  const write = async mutations => must('POST', '/sync/mutations', { clientId: 'factory-world', mutations: mutations.map(mutation => ({ mutationId: requestId(), ...mutation })) })

  const envOf = name => {
    const clean = Object.fromEntries(Object.entries(cleanEnv()).filter(([key]) => !/^(NODE_TEST_CONTEXT|STAND_IN_|GIT_|GH_|GITHUB_)/.test(key)))
    return { ...clean, HOME: bench.computers[name].home, ...bench.computers[name].env, CLAUDE_CONFIG_DIR: join(bench.computers[name].home, '.claude') }
  }
  const legan = (name, args) => new Promise((resolve, reject) => {
    execFile(process.execPath, [cli, ...args], { env: envOf(name), encoding: 'utf8', timeout: 60_000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`legan ${args.join(' ')} exited ${error.code}: ${stdout}${stderr}`))
      else resolve(stdout)
    })
  })
  const computer = async (name, who = api) => (await must('GET', '/machines', undefined, who)).computers.find(each => each.name === `${name}-computer`) ?? null
  const start = async (name, who = api) => {
    const log = openSync(join(bench.computers[name].home, 'runner.log'), 'a')
    const child = spawn(process.execPath, [cli, 'start'], { env: envOf(name), detached: true, stdio: ['ignore', log, log] })
    closeSync(log)
    child.unref()
    runners.set(name, child)
    return until(async () => {
      const found = await computer(name, who)
      return found?.status === 'online' && found
    }, `the ${name} computer to come online`)
  }
  const lose = async name => {
    for (let round = 0; round < 20; round++) {
      const pids = processesUnder(bench.computers[name].home)
      if (!pids.length) return
      for (const pid of pids) {
        try {
          process.kill(pid, 'SIGKILL')
        } catch {}
      }
      await sleep(100)
    }
    throw new Error(`the ${name} computer kept running`)
  }

  const accountRows = async (who = api) => (await must('GET', '/sync/snapshot', undefined, who)).records.filter(row => !row.deleted && row.collection === 'agentAccounts')

  const connectAccount = async (name, machine, who = api) => {
    const { data: { agent, method, label, person: named = null } } = await until(async () => (await accountRows(who)).find(row => row.data.machine === machine && row.data.method !== 'unread'), `the ${name} computer to report which account it has`)
    return (await must('POST', `/machines/${machine}/accounts`, { agent, method, label, person: named }, who)).account.id
  }

  const connect = async (name, { repository = true, commands = checks, who = api } = {}) => {
    const { code } = await must('POST', '/machines/pairing', {}, who)
    await legan(name, ['pair', code, '--server', state.site, '--name', `${name}-computer`])
    if (repository) await legan(name, ['repo', 'add', bench.checkout, ...commands.flatMap(command => ['--check', command])])
    await start(name, who)
    const { id } = await until(async () => {
      const found = await computer(name, who)
      return found && (!repository || found.repos?.length) && found
    }, `the ${name} computer to report its repository`)
    return { machine: id, account: await connectAccount(name, id, who) }
  }

  const project = async () => {
    if (made.project) return made.project
    made.project = `project-${requestId()}`
    const { results } = await write([{ collection: 'projects', id: made.project, op: 'put', data: { name: 'Stock room', status: 'started', createdAt: new Date().toISOString() } }])
    if (results?.[0]?.status !== 'applied') throw new Error(`the project was not saved: ${JSON.stringify(results)}`)
    return made.project
  }

  const markOf = async data => (await import(join(state.source ?? repo, 'server/src/modules/factory/revisions.ts'))).markOf(data)
  const approve = async blueprint => {
    const data = await read('blueprints', blueprint)
    const marks = { [blueprint]: await markOf(data) }
    for (const id of data.requirements) marks[id] = await markOf(await read('requirements', id))
    return ask('POST', `/factory/blueprints/${blueprint}/approve`, { requestId: requestId(), marks })
  }

  const plan = async ({ requirement = 'Show what to reorder', blueprint = 'Low stock list in the stock module' } = {}) => {
    const inside = await project()
    const { requirement: wanted } = await must('POST', '/factory/requirements', {
      requestId: requestId(), project: inside, title: requirement, body: [paragraph('The shop owner wants to see each morning what to reorder.')],
      criteria: [{ id: 'low', text: 'Items at or below their threshold are listed' }, { id: 'rest', text: 'Items above their threshold are not listed' }],
    })
    const { blueprint: how } = await must('POST', '/factory/blueprints', { requestId: requestId(), project: inside, title: blueprint, body: [paragraph('Add lowStock(items) to src/stock.mjs.')], requirements: [wanted.id] })
    const approved = await approve(how.id)
    if (approved.status !== 200) throw new Error(`approve answered ${approved.status} ${approved.code}`)
    return { project: inside, requirement: wanted.id, blueprint: how.id }
  }

  const order = async (steps, { title = 'Add the low stock list', repository = bench.key } = {}) => {
    made.plan ??= await plan()
    const { workOrder } = await must('POST', '/factory/work-orders', {
      requestId: requestId(), project: made.plan.project, blueprint: made.plan.blueprint, title, body: [paragraph(`[stand-in:work:${steps}] Add lowStock(items) to src/stock.mjs and a test for it.`)],
      outOfScope: 'No change to the CSV format. @octocat asked for it in https://github.com/acme/stock-room/issues/12, so this fixes #12.', criteria: [{ id: 'low', text: 'The low-stock check passes' }], repository,
    })
    await must('POST', `/factory/work-orders/${workOrder.id}/ready`, { requestId: requestId() })
    return workOrder.id
  }

  const press = async (id, { machine, account, source: address, model = 'haiku' }, request = requestId(), who = api) => {
    const source = address ?? (await accountRows(who)).find(row => row.id === account)?.data?.source
    return ask('POST', `/factory/work-orders/${id}/attempts`, { requestId: request, machine, account, model, ...(source && { pick: { source, machine, model } }) }, who)
  }
  const attempt = async (id, n = 1) => (await ask('GET', `/factory/attempts/${encodeURIComponent(`${id}:${n}`)}`)).data?.attempt ?? null
  const reached = (id, n, states, ms) => until(async () => {
    const now = await attempt(id, n)
    return now && states.includes(now.state) && now
  }, `attempt ${n} to be ${states.join(' or ')}`, ms)
  const ended = (id, n = 1, ms = 60_000) => reached(id, n, [...ENDED], ms)
  const review = (id, n, input) => ask('POST', `/factory/attempts/${encodeURIComponent(`${id}:${n}`)}/review`, { requestId: requestId(), after: null, changesShown: true, ...input })
  const accept = async (id, n = 1) => {
    const answer = await review(id, n, { decision: 'accepted', criteria: [{ id: 'low', verdict: 'met' }], acceptUnproved: true })
    if (answer.status !== 200) throw new Error(`accept answered ${answer.status} ${answer.code} ${answer.message}`)
    return answer.data.review
  }
  const deliver = (id, n = 1, request = requestId(), who = api) => ask('POST', `/factory/attempts/${encodeURIComponent(`${id}:${n}`)}/deliver`, { requestId: request }, who)
  const deliveries = async id => (await all('workDeliveries')).filter(row => row.data.order === id).map(row => row.data).sort((a, b) => a.n - b.n)
  const delivered = (id, n = 1, ms = 60_000) => until(async () => (await deliveries(id)).find(each => each.n === n && ['delivered', 'failed'].includes(each.state)), `delivery ${n} to end`, ms)
  const lend = async name => {
    await legan(name, ['proxy', 'on'])
    return until(async () => (await computer(name))?.proxy, `the ${name} computer to report its proxy`)
  }
  const asComputer = async (name, path, body) => {
    const { token } = JSON.parse(readFileSync(join(bench.computers[name].env.LEGAN_HOME, 'runner.json'), 'utf8'))
    const res = await fetch(`${state.site}/api/runner${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(40_000) })
    const text = (await res.text()).trim()
    return { status: res.status, data: text ? JSON.parse(text) : null }
  }
  const claim = async (name, order, running = []) => {
    const { agents, repos } = await computer(name)
    return until(async () => {
      const { data } = await asComputer(name, '/poll', { agents, repos, commands: true, running, version })
      return data?.commands?.find(command => command.type === 'run' && command.run.work?.order === order)?.run
    }, `work for the ${name} computer`)
  }
  const events = async run => {
    const found = []
    for (let after = 0; ;) {
      const page = await must('GET', `/runs/${run}/events?after=${after}`)
      found.push(...page.events)
      if (!page.more || !page.events.length) return found
      after = page.events.at(-1).seq
    }
  }
  const download = async (file, who = api) => {
    const res = await fetch(`${state.site}/api/files/${file}`, { headers: { cookie: `__Host-legan_session=${who.session()}` } })
    return { status: res.status, text: await res.text() }
  }
  const database = async (text, values) => {
    const { default: pg } = await import(join(repo, 'server/node_modules/pg/lib/index.js'))
    const db = new pg.Client({ connectionString: state.database })
    await db.connect()
    try {
      return (await db.query(text, values)).rows
    } finally {
      await db.end()
    }
  }
  const agentCalls = name => readCalls(bench.computers[name].calls).filter(call => call.work)
  const server = (path, body = {}) => fetch(`${state.control}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(res => res.json())

  const member = async () => {
    const guest = await signInLocal(state)
    const theirs = client(state.site, guest.token)
    await must('POST', '/members/invitations', { address: guest.email, role: 'Member', name: 'Taylor', factory: true })
    const { invitations } = await must('GET', '/auth/invitations', undefined, theirs)
    const invitation = invitations[0]
    if (!invitation) throw new Error('The member has no invitation.')
    await must('POST', `/auth/invitations/${invitation.id}`, { accept: true, name: 'Alex' }, theirs)
    return { account: guest.account, api: client(state.site, guest.token, { 'x-legan-workspace': person.account }) }
  }

  const stranger = async ({ builder = true } = {}) => {
    const someone = await signInLocal(state, { builder })
    const theirs = client(state.site, someone.token)
    await turnOn(theirs)
    const theirAsk = async (path, body) => {
      const answer = await ask('POST', path, body, theirs)
      if (answer.status !== 200) throw new Error(`${path} answered ${answer.status} ${answer.code}`)
      return answer.data
    }
    return {
      api: theirs,
      all: () => serverSnapshot(state.site, someone.token),
      async order(target) {
        const inside = `project-${requestId()}`
        await theirAsk('/sync/mutations', { clientId: 'stranger', mutations: [{ mutationId: requestId(), collection: 'projects', id: inside, op: 'put', data: { name: 'Theirs', status: 'started' } }] })
        const { requirement } = await theirAsk('/factory/requirements', { requestId: requestId(), project: inside, title: 'Theirs', criteria: [{ id: 'a', text: 'A' }] })
        const { blueprint } = await theirAsk('/factory/blueprints', { requestId: requestId(), project: inside, title: 'Theirs', body: [paragraph('How.')], requirements: [requirement.id] })
        const rows = await serverSnapshot(state.site, someone.token)
        const marks = {}
        for (const id of [requirement.id, blueprint.id]) marks[id] = await markOf(rows.find(row => row.id === id).data)
        await theirAsk(`/factory/blueprints/${blueprint.id}/approve`, { requestId: requestId(), marks })
        const { workOrder } = await theirAsk('/factory/work-orders', { requestId: requestId(), project: inside, blueprint: blueprint.id, title: 'Theirs', body: [paragraph('Do it.')], criteria: [{ id: 'a', text: 'A' }], repository: bench.key })
        await theirAsk(`/factory/work-orders/${workOrder.id}/ready`, { requestId: requestId() })
        return ask('POST', `/factory/work-orders/${workOrder.id}/attempts`, { requestId: requestId(), ...target }, theirs)
      },
    }
  }

  return {
    member, stranger, state, bench, person, api, ask, must, all, read, write, legan, computer, connect, start, lose, project, plan, approve, order, connectAccount, press, review, accept, deliver, deliveries, delivered, lend, asComputer, claim, attempt, reached, ended, events, download, database, agentCalls, server,
    runner: name => runners.get(name),
    stage: async id => (await read('workOrders', id))?.stage,
    log: name => readFileSync(join(bench.computers[name].home, 'runner.log'), 'utf8'),
    note: line => appendFileSync(join(dir, 'notes.txt'), `${line}\n`),
    async close() {
      for (const name of runners.keys()) await lose(name)
    },
  }
}
