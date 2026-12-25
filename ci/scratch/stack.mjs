import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { appendFileSync, createWriteStream, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

export const tree = process.env.OWN_TREE
const { freePort, mailbox, serverProcess, startPostgres, startTelegram } = await import(join(tree, 'ci/acceptance/local.mjs'))
const { Client } = createRequire(join(tree, 'server/package.json'))('pg')

export const sleep = ms => new Promise(ok => setTimeout(ok, ms))
const newAccount = () => `acct_${randomBytes(13).toString('hex').toUpperCase()}`

export async function openStack(record) {
  mkdirSync(record, { recursive: true })
  const work = mkdtempSync('/tmp/own-sources-')
  const stops = []
  const facts = join(record, 'facts.jsonl')
  writeFileSync(facts, '')
  const note = (what, value) => {
    appendFileSync(facts, `${JSON.stringify({ at: new Date().toISOString(), what, value })}\n`)
  }
  const pg = await startPostgres(work)
  stops.push(() => pg.stop())
  const telegram = await startTelegram()
  stops.push(() => telegram.stop())
  const port = await freePort()
  const origin = `http://127.0.0.1:${port}`
  const people = { listed: { id: newAccount(), email: 'listed@example.com' }, other: { id: newAccount(), email: 'other@example.com' } }
  const serverFor = env => serverProcess({ root: tree, work, databaseUrl: pg.url, port, origin, telegramUrl: telegram.url, env: { ROUTER: 'on', ...env } })
  let server = null
  stops.push(() => server?.stop())
  const open = async (mode, accounts = []) => {
    await server?.stop()
    server = serverFor({ OWN_SOURCES: mode, OWN_SOURCES_ACCOUNTS: accounts.join(',') })
    await server.start()
    note('server is up', { OWN_SOURCES: mode, on_the_list: accounts.map(id => Object.keys(people).find(name => people[name].id === id)) })
  }
  await open('list', [people.listed.id])
  const db = new Client({ connectionString: pg.url })
  await db.connect()
  stops.push(() => db.end())
  const mail = mailbox(join(work, 'mail.jsonl'))
  const call = async (person, method, path, body) => {
    const res = await fetch(`${origin}/api${path}`, { method, headers: { origin, 'content-type': 'application/json', ...(person?.cookie && { cookie: person.cookie }) }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    const text = await res.text()
    let json = null
    try { json = JSON.parse(text) } catch {}
    return { status: res.status, json, cookies: res.headers.getSetCookie() }
  }
  for (const person of Object.values(people)) {
    await db.query('insert into identity_accounts (id, email, created_at) values ($1, $2, now())', [person.id, person.email])
    const asked = await call(null, 'POST', '/auth/start', { email: person.email })
    if (asked.status >= 300) throw new Error(`sign-in start answered ${asked.status}`)
    let code = null
    for (let i = 0; i < 40 && !code; i++) {
      code = mail.to(person.email).map(m => /\b(\d{6})\b/.exec(m.body.text ?? '')?.[1]).filter(Boolean).at(-1)
      if (!code) await sleep(250)
    }
    const verified = await call(null, 'POST', '/auth/verify', { email: person.email, code })
    if (verified.status >= 300) throw new Error(`sign-in answered ${verified.status}`)
    person.cookie = verified.cookies.map(one => one.split(';')[0]).join('; ')
  }

  const computers = []
  const computer = async (person, name) => {
    const home = join(work, name)
    const legan = join(home, '.legan')
    for (const folder of [home, join(home, 'claude'), join(home, 'codex')]) mkdirSync(folder, { recursive: true })
    const env = {
      PATH: process.env.PATH, HOME: home, USER: 'person', LANG: 'C.UTF-8', LEGAN_HOME: legan,
      CLAUDE_CONFIG_DIR: join(home, 'claude'), CODEX_HOME: join(home, 'codex'),
      LEGAN_CLAUDE: process.env.OWN_CLAUDE, LEGAN_CODEX: process.env.OWN_CODEX, LEGAN_GH: '/bin/false',
      HTTPS_PROXY: process.env.OWN_ELSEWHERE, HTTP_PROXY: process.env.OWN_ELSEWHERE, NO_PROXY: '127.0.0.1,localhost',
    }
    const run = async (args, input = '') => {
      const child = spawn(process.execPath, [join(tree, 'runner/cli.mjs'), ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] })
      let said = ''
      for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { said += chunk })
      child.stdin.end(input)
      const [code] = await once(child, 'close')
      return { code, said: said.trim() }
    }
    const { json: { code } } = await call(person, 'POST', '/machines/pairing')
    const paired = await run(['pair', code, '--server', origin, '--name', name])
    if (paired.code !== 0) throw new Error(`pair ended with ${paired.code}: ${paired.said}`)
    const { machineId } = JSON.parse(readFileSync(join(legan, 'runner.json'), 'utf8'))
    const made = { name, home, legan, env, run, machineId, child: null }
    made.start = () => {
      const log = createWriteStream(join(work, `${name}.log`), { flags: 'a' })
      made.child = spawn(process.execPath, [join(tree, 'runner/cli.mjs'), 'start'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
      made.child.stdout.pipe(log)
      made.child.stderr.pipe(log)
    }
    made.stop = async () => {
      const { child } = made
      if (!child || child.exitCode !== null || child.signalCode !== null) return
      const gone = once(child, 'exit')
      child.kill('SIGCONT')
      child.kill('SIGTERM')
      const late = setTimeout(() => child.kill('SIGKILL'), 15_000)
      await gone
      clearTimeout(late)
    }
    computers.push(made)
    return made
  }

  const until = async (what, look, ms = 60_000, every = 500) => {
    for (const end = Date.now() + ms; ;) {
      const found = await look()
      if (found) return found
      if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`)
      await sleep(every)
    }
  }
  const sources = async person => (await db.query('select id, name, kind, agent, model, is_on, gone_at is not null as gone, shown is not null as shown, refused_rev is not null as key_refused, id || \'/\' || version as source from machines_sources where account_id = $1 order by id', [person.id])).rows
  const page = async (person, on) => (await call(person, 'GET', `/machines/${on.machineId}/addresses`)).json?.addresses ?? null
  const press = async (person, on, id) => (await call(person, 'POST', `/machines/${on.machineId}/sources/${id}/check`)).status
  const checks = async () => (await db.query('select id, result, asked_at from machines_address_checks order by id')).rows
  const places = async on => (await db.query("select facts->'addresses' as addresses from machines_networks where machine_id = $1", [on.machineId])).rows.map(row => row.addresses?.map(({ on: where, open: funnel }) => ({ on: where, open: funnel })) ?? null)
  let n = 0
  const ask = async (person, message, pick, sessionId = `ses-${++n}`) => {
    const { status, json } = await call(person, 'POST', '/runs', { requestId: `req-${Date.now()}-${++n}`, sessionId, message, pick })
    return { status, run: json?.run ?? null, error: json?.error ?? null }
  }
  const ended = (person, id, ms) => until('the job to end', async () => {
    const run = (await call(person, 'GET', `/runs/${id}`)).json?.run
    return run && !['queued', 'running', 'stopping'].includes(run.state) ? run : null
  }, ms, 1000)
  const job = run => ({ state: run.state, reason: run.reason, error: run.error, text: run.text?.slice(0, 600) ?? null, agent: run.agent, model: run.model ?? run.requestedModel ?? null, costUsd: run.costUsd, tokens: run.tokens ?? null, seconds: run.agentDurationMs === null ? null : Math.round(run.agentDurationMs / 1000), files: run.files?.length ?? 0, account: run.choice?.label ?? null })
  const close = async ({ keep = true } = {}) => {
    for (const one of computers) await one.stop()
    for (const stop of stops.reverse()) await Promise.resolve().then(stop).catch(error => console.log('one part did not stop'))
    if (!keep) rmSync(work, { recursive: true, force: true })
  }
  return { work, note, people, open, call, computer, until, sources, page, press, checks, places, ask, ended, job, db, close, origin }
}
