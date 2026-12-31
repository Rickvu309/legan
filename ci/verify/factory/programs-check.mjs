import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { AGENTS } from '../../../runner/agents.mjs'
import { noWayOut } from '../../../runner/grok-cases.mjs'
import { CHECK_FOLDER } from '../../../runner/grok-wall.mjs'
import { signedInCodex } from '../../../runner/install/codex-tools-check.mjs'
import { modelFor } from '../../../runner/install/copy-check.mjs'
import { letSandboxStart } from '../../../runner/install/let-sandbox-start.mjs'
import { provider, serviceOf } from '../../../runner/install/words-check.mjs'
import { onlyInCi } from '../../../runner/test/real-processes.mjs'
import { REMOVE } from '../../../runner/test/remove.mjs'
import { CODEX_SERVER } from '../../../runner/tools.mjs'
import { cleanEnv } from '../../acceptance/clean-env.mjs'
import { putGrok } from './grok.mjs'
import { WOKEN } from './team.mjs'
import { end, letSubagentsStart, openServer, pair, READY_MS, signIn, until, useAccounts } from './team-server.mjs'

const CLI = resolve(import.meta.dirname, '../../../runner/cli.mjs')
const RUNNER = join(import.meta.dirname, 'programs-runner.mjs')
const REAL = { claude: process.env.LEGAN_CLAUDE, codex: process.env.LEGAN_CODEX, grok: process.env.LEGAN_REAL_GROK }
const MAINS = ['grok', 'claude', 'codex']
const OWN = { name: 'Shop model', model: 'shop-model-1', agent: 'claude' }
const TOOL = 'start_subagent'
const TURN_MS = 180_000
const OVER = new Set(['done', 'failed', 'stopped', 'lost', 'waiting_input'])
const OF_A_SESSION = /^(?:GITHUB_|ACTIONS_|RUNNER_|CI$)/
const quote = value => `'${String(value).replaceAll("'", `'\\''`)}'`
const id = () => `programs-${randomBytes(6).toString('hex')}`
const answerOf = name => `The answer of ${name}.`

const startsWith = subagents => ({
  id: 'start', claude: [`mcp__legan__${TOOL}`, { subagents }], grok: ['use_tool', { tool_name: `legan__${TOOL}`, tool_input: { subagents } }],
  codex: { id: 'start', tool: new RegExp(`${CODEX_SERVER}(?:__|\\.)+${TOOL}$`), guess: { namespace: `mcp__${CODEX_SERVER}`, name: TOOL }, args: { subagents } },
})

async function service(models) {
  const stands = new Map()
  const lost = []
  const sides = Object.fromEntries(await Promise.all(Object.keys(REAL).map(async agent => [agent, await modelFor(agent, { name: `side-${agent}` })])))
  const standOf = (path, text) => {
    const main = /\[main:([\w-]+)\]/.exec(text)?.[1]
    const name = main ? `${main}-${text.includes(WOKEN) ? 'woken' : 'main'}` : /\[part:([\w-]+)\]/.exec(text)?.[1]
    if (name && !stands.has(name)) lost.push(name)
    return stands.get(name) ?? sides[path.endsWith('/responses') ? 'codex' : path.endsWith('/chat/completions') ? 'grok' : 'claude']
  }
  const server = createServer(async (req, res) => {
    let text = ''
    for await (const part of req) text += part
    const path = req.url.split('?')[0]
    if (path.endsWith('/models')) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: models.map(one => ({ id: one, object: 'model' })) }))
    const answer = await fetch(standOf(path, text).url + req.url, { method: req.method, headers: { 'content-type': 'application/json' }, ...(text && { body: text }) })
    res.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? 'application/json' })
    Readable.fromWeb(answer.body).on('error', () => res.destroy()).pipe(res)
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: `http://127.0.0.1:${server.address().port}`, lost,
    async add(name, agent, more) { stands.set(name, await modelFor(agent, { name, text: answerOf(name), ...more })); return stands.get(name).state },
    close() { for (const { close } of [...stands.values(), ...Object.values(sides)]) close(); server.closeAllConnections(); server.close() },
  }
}

function putPrograms(home, { url, nowhere }) {
  const nothingElse = { HTTPS_PROXY: nowhere, HTTP_PROXY: nowhere, NO_PROXY: '127.0.0.1,localhost' }
  const put = (file, lines) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, ['#!/bin/sh', ...lines, ''].join('\n'), { mode: 0o755 }); return file }
  const given = env => `export ${Object.entries(env).map(([name, value]) => `${name}=${quote(value)}`).join(' ')}`
  const status = JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'person@example.com', orgId: '00000000-0000-4000-8000-000000000001', orgName: 'Made up', subscriptionType: 'max' })
  const [, scope] = /^(.*\/node_modules\/@[^/]+)\//.exec(realpathSync(REAL.codex)) ?? []
  if (!scope) throw new Error('Install Codex with npm for this check.')
  mkdirSync(join(home, 'bin'), { recursive: true })
  const signedIn = putGrok(home, 'owner')
  mkdirSync(join(home, '.codex'), { recursive: true })
  writeFileSync(join(home, '.codex/auth.json'), signedInCodex())
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true }))
  return {
    claude: put(join(home, 'own/claude'), [`case " $* " in *" auth status "*) echo ${quote(status)}; exit 0;; esac`, given({ ...nothingElse, ANTHROPIC_BASE_URL: url, CLAUDE_CODE_OAUTH_TOKEN: 'made-up', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }), `exec ${quote(REAL.claude)} "$@"`]),
    codex: put(join(scope, 'legan-check/codex'), [given({ ...nothingElse, ...serviceOf.codex() }), `if [ "$1" = exec ]; then shift; case "$1" in resume|fork) goes=$1; shift;; *) goes=;; esac; exec ${quote(REAL.codex)} exec $goes ${provider(url).map(quote).join(' ')} "$@"; fi`, `exec ${quote(REAL.codex)} "$@"`]),
    grok: put(join(home, 'own/grok'), [`case "$1" in models|agent) exec ${quote(signedIn)} "$@";; esac`, `exec ${quote(REAL.grok)} "$@"`]),
  }
}

async function addAddress(env, address) {
  const child = spawn(process.execPath, [CLI, 'source', 'add', '--name', OWN.name, '--address', address, '--model', OWN.model, '--agent', OWN.agent], { env, stdio: ['pipe', 'inherit', 'inherit'] })
  child.stdin.end('\n')
  const [code] = await once(child, 'exit')
  if (code !== 0) throw new Error(`Adding the own address exited ${code}.`)
}

async function check() {
  for (const [agent, file] of Object.entries(REAL)) if (!file) throw new Error(`Name the real ${AGENTS[agent].name}: LEGAN_CLAUDE, LEGAN_CODEX and LEGAN_REAL_GROK.`)
  await letSandboxStart()
  const closes = []
  const rows = []
  const row = (name, ok, seen) => { rows.push(ok); console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${ok ? '' : `\n      ${JSON.stringify(seen)?.slice(0, 3000)}`}`) }
  try {
    const base = realpathSync(mkdtempSync(join(homedir(), CHECK_FOLDER)))
    closes.push(() => { try { rmSync(base, REMOVE) } catch {} })
    const home = join(base, 'home')
    mkdirSync(join(home, '.legan'), { recursive: true })
    mkdirSync(join(base, 'keys'))
    writeFileSync(join(base, 'keys/auth.json'), '{}')
    const [team, nowhere] = await Promise.all([openServer(['subagents', 'grok', 'addresses']), noWayOut()])
    closes.push(() => team.close(), () => nowhere.end())
    const [plan, own] = await Promise.all([service(['grok-4.6']), service([OWN.model])])
    closes.push(plan.close, own.close)
    const commands = { ...putPrograms(home, { url: plan.url, nowhere: `http://${nowhere.address}` }), gh: join(home, 'no-gh') }
    const env = { ...Object.fromEntries(Object.entries(cleanEnv()).filter(([name]) => !OF_A_SESSION.test(name))), HOME: home, XDG_CONFIG_HOME: join(home, '.config'), LEGAN_HOME: join(home, '.legan'), CODEX_HOME: join(home, '.codex'), GROK_AUTH_PATH: join(base, 'keys/auth.json') }
    const call = await signIn(team, { 'x-legan-agents': MAINS.join(',') })
    await pair(call, { cli: CLI, env, server: team.computers, name: 'Check computer' })
    await addAddress(env, own.url)
    const runner = spawn(process.execPath, [RUNNER, JSON.stringify({ commands, grok: REAL.grok, service: plan.url })], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    const said = []
    for (const stream of [runner.stdout, runner.stderr]) stream.on('data', part => said.push(part))
    closes.push(() => end(runner), () => { if (rows.includes(false) || !rows.length) console.log(`Asked for and closed: ${[...new Set(nowhere.asked)].join(', ') || 'nothing'}\nThe runner said:\n${Buffer.concat(said).toString().slice(-6000)}`) })
    let computer
    try {
      computer = await until(async () => {
        const { computers: [seen] } = await call('GET', '/machines')
        computer = seen
        return seen?.status === 'online' && MAINS.every(agent => seen.agents?.some(one => one.id === agent && !one.problem && (AGENTS[agent].defaultModel || one.models?.length))) && seen
      }, 'the computer with its three programs', READY_MS * 2)
    } catch (error) {
      throw new Error(`${error.message} It says ${JSON.stringify(computer)}`, { cause: error })
    }
    console.log(`Tested with ${computer.agents.map(({ name, version }) => `${name} ${version}`).join(', ')}`)
    await useAccounts(call, MAINS.length)
    await letSubagentsStart(call, computer.id)
    const reported = agent => computer.agents.find(one => one.id === agent).models ?? []
    const models = { claude: 'claude-sonnet-5-6', codex: reported('codex').at(-1), grok: reported('grok').at(-1) }
    if (!models.codex || !models.grok) throw new Error(`A program told no models: ${JSON.stringify(models)}`)

    const chats = []
    for (const main of MAINS) {
      const others = MAINS.filter(agent => agent !== main).map(agent => ({ name: `${main}-${agent}`, agent, as: AGENTS[agent].name, model: models[agent], at: plan }))
      const parts = [...others, { name: `${main}-own`, agent: OWN.agent, as: OWN.name, model: OWN.model, at: own }]
      for (const part of parts) part.state = await part.at.add(part.name, part.agent)
      const asks = parts.map(({ name, as, model }) => ({ key: name, title: `Look at ${name}`, task: `Say what you know. [part:${name}]`, agent: as, model }))
      const first = await plan.add(`${main}-main`, main, { steps: [startsWith(asks)] })
      const next = await plan.add(`${main}-woken`, main)
      const session = id()
      const { run } = await call('POST', '/runs', { requestId: id(), sessionId: session, pick: { agent: main, machine: computer.id, chosen: true }, message: `Ask ${parts.map(({ as, model }) => `${as} with ${model}`).join(', ')}. [main:${main}]` })
      chats.push({ main, parts, first, next, session, run: run.id })
    }
    await Promise.all(chats.map(async ({ main, parts, first, next, session, run }) => {
      const { name } = AGENTS[main]
      let runs = []
      const over = await until(async () => {
        const { records } = await call('GET', '/sync/snapshot')
        const ids = records.filter(({ collection, deleted, data }) => collection === 'agentRuns' && !deleted && data.session === session).map(({ id: one }) => one)
        runs = await Promise.all([...new Set([run, ...ids])].map(async one => (await call('GET', `/runs/${one}`)).run))
        return runs.every(({ state }) => OVER.has(state)) && (runs.length > 1 || runs[0].state !== 'done' || !first.answers.start?.includes('Started'))
      }, `${name} to go on`, TURN_MS).catch(error => error.message)
      const told = runs.map(({ state, text, error, queuedReason }) => ({ state, text, error, queuedReason }))
      row(`${name} starts three sub-agents with one call`, !!first.answers.start?.includes('Started 3 of 3.'), { answer: first.answers, asked: first.bodies.length, told, over })
      for (const { as, model, state } of parts) {
        const used = state.bodies.map(body => JSON.parse(body).model)
        row(`${name} → ${as}: works with ${model} at its own place`, used.length > 0 && used.every(one => one === model), { used, told })
      }
      const heard = next.bodies[0] ?? ''
      const [answers, others] = [parts.map(({ name: one }) => answerOf(one)), runs.filter(({ id: one }) => one !== run)]
      row(`${name} gets the three results in its next turn, and goes on once`, others.length === 1 && others[0].state === 'done' && others[0].text === answerOf(`${main}-woken`) && answers.every(one => heard.includes(one)) && !first.bodies.some(body => answers.some(one => body.includes(one))), { told, missing: answers.filter(one => !heard.includes(one)), over })
    }))
    row('every request went to the place that its sub-agent was given', !plan.lost.length && !own.lost.length, { plan: plan.lost, own: own.lost })
  } finally {
    for (const close of closes.toReversed()) await close()
  }
  const least = MAINS.length * 5 + 1
  console.log(`${rows.filter(Boolean).length} of ${rows.length} pass`)
  if (rows.includes(false) || rows.length < least) process.exitCode = 1
}

onlyInCi('The check of sub-agents with the real programs')
await check()
process.exit()
