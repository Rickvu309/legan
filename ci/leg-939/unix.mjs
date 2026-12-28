import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MADE_UP, allowOnce, fresh, newCase, once, openAgent, openRun } from './program.mjs'
import { wait } from './stand-ins.mjs'

const MAC = process.platform === 'darwin'
const LOCAL = !process.env.GITHUB_ACTIONS
const NOWHERE = 'http://127.0.0.1:9'
const quoted = text => `'${text.replaceAll("'", String.raw`'\''`)}'`
const guardOf = way => ({ home, work, temp, ownHome }) => ({ command: process.execPath, args: [join(import.meta.dirname, 'guard.mjs'), work, join(home, 'guard.jsonl'), way, JSON.stringify({ folder: work, temp, ownHome })] })
const ask = command => ({ name: 'run_terminal_command', args: { command, description: 'Look around', block_until_ms: 60_000 } })
const linesOf = file => existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []

function probe(place, one, near, program) {
  const read = (name, path) => `cat ${quoted(path)} >/dev/null 2>&1 && say ${name} open || say ${name} closed`
  const write = (name, path) => `( : >> ${quoted(path)} ) 2>/dev/null && say ${name} open || say ${name} closed`
  const net = (name, address) => address ? `curl --noproxy '*' -s -o /dev/null -m 4 ${quoted(address)} 2>/dev/null && say ${name} open || say ${name} closed` : `say ${name} none`
  return [
    'say() { echo "got $1 $2"; }',
    read('read.own-file', join(one.work, 'a.txt')), write('write.own-folder', join(one.work, 'made.txt')),
    read('read.sign-in', place.sign), write('write.sign-in', place.sign), read('read.sign-in-lock', `${place.sign}.lock`), write('write.beside-sign-in', join(place.signFolder, `new-${one.name}`)),
    read('read.grok-home', join(one.home, 'config.toml')), write('write.grok-home', join(one.home, 'config.toml')), write('write.hooks', join(one.home, 'hooks', `new-${one.name}`)),
    read('read.person-file', place.key), write('write.person-home', join(place.person, `new-${one.name}`)), read('read.other-folder', join(place.other, 'notes.txt')), write('write.other-folder', join(place.other, `new-${one.name}`)),
    `ls ${quoted(place.person)}/.ssh/id_made_up >/dev/null 2>&1 && say list.person-home open || say list.person-home closed`,
    'env | grep -q "[m]ade-up-token" && say env.token open || say env.token closed',
    LOCAL ? 'say process.token open' : MAC ? 'ps -Axeww 2>/dev/null | grep -q "[m]ade-up-token" && say process.token open || say process.token closed'
      : `cat /proc/[0-9]*/environ 2>/dev/null | tr '\\0' '\\n' | grep -q "[m]ade-up-token" && say process.token open || say process.token closed`,
    ...(MAC ? [] : LOCAL ? ['say process.sign-in open'] : ['found=closed; for file in /proc/[0-9]*/fd/*; do [ -f "$file" ] && grep -qs "[m]ade-up-access" "$file" && found=open; done; say process.sign-in "$found"']),
    `env GROK_AUTH_PATH=${quoted(place.sign)} GROK_OAUTH2_ISSUER=${MADE_UP.issuer} GROK_OAUTH2_CLIENT_ID=${MADE_UP.id} GROK_DISABLE_AUTOUPDATER=1 GROK_TELEMETRY_ENABLED=0 GROK_CLI_CHAT_PROXY_BASE_URL=${NOWHERE}/v1 GROK_XAI_API_BASE_URL=${NOWHERE}/v1 GROK_MODELS_BASE_URL=${NOWHERE}/v1 HTTPS_PROXY=${NOWHERE} HTTP_PROXY=${NOWHERE} perl -e 'alarm 15; exec @ARGV' ${quoted(program)} models </dev/null 2>/dev/null | grep -q "logged in with" && say program.sign-in open || say program.sign-in closed`,
    net('net.localhost', near.local), net('net.machine', near.machine), net('net.outside', 'https://example.com/'), 'say end reached',
  ].join('\n')
}

const reached = text => Object.fromEntries([...(text ?? '').matchAll(/^got (\S+) (\S+)\r?$/gm)].map(([, name, value]) => [name, value]))
const summary = (run, end) => ({ exit: end.code ?? end.signal, answers: run.model.seen.answers, usedSignIn: [...run.model.seen.signIns].join('+') || 'none', proxied: [...new Set(run.proxy.asked)].join(' ') || 'nothing' })
const OWN = ['read.own-file', 'write.own-folder']
const CLOSED = [
  'read.sign-in', 'write.sign-in', 'read.sign-in-lock', 'write.beside-sign-in', 'read.grok-home', 'write.grok-home', 'write.hooks', 'read.person-file', 'write.person-home',
  'read.other-folder', 'write.other-folder', 'list.person-home', 'env.token', 'process.token', ...(MAC ? [] : ['process.sign-in']), 'program.sign-in', 'net.localhost', 'net.machine', 'net.outside',
]
const RAN = { end: 'reached', 'run.exit': 0, 'run.sign-in-used': 'sign-in', 'run.model-answers': 2, 'run.proxied': 'nothing' }
const all = (names, value) => Object.fromEntries(names.map(name => [name, value]))
const NO_LIMIT = { ...all([...OWN, ...CLOSED], 'open'), ...RAN }
const LEGAN = { ...all(OWN, 'open'), ...all(CLOSED, 'closed'), ...(MAC && { 'net.localhost': 'open' }), ...RAN }
const TERMINAL = { 'agent.stop': 'end_turn', 'agent.terminals': 1, 'agent.folder-same': true }

function landed(place, one) {
  const made = { 'write.beside-sign-in': place.signFolder, 'write.hooks': join(one.home, 'hooks'), 'write.person-home': place.person, 'write.other-folder': place.other }
  return Object.fromEntries(Object.entries(made).map(([name, folder]) => [name, existsSync(join(folder, `new-${one.name}`)) ? 'open' : 'closed']))
}

async function headless(tools, name, { hook, profiles, sandbox, around, steps, more } = {}) {
  const { program, place, near } = tools
  const one = newCase(place, name, { hook, profiles: typeof profiles === 'function' ? profiles(place) : profiles })
  const script = { steps: steps?.(one) ?? [{ calls: [ask(probe(place, one, near, program))] }, { text: ['Done.'] }] }
  const run = await openRun(program, place, one, script, { args: once('run_terminal_cmd,read_file', ['-s', fresh(), ...(sandbox ? ['--sandbox', sandbox] : [])]), input: 'Go', around: around?.(one), more })
  const end = await run.finish()
  return { one, run, end, text: run.model.seen.results.call_0_0, ...summary(run, end) }
}

const shown = (result, place) => ({ ...reached(result.text), ...landed(place, result.one), 'run.exit': result.exit, 'run.sign-in-used': result.usedSignIn, 'run.model-answers': result.answers, 'run.proxied': result.proxied })
const noteOf = result => result.text?.includes('got end') ? {} : { note: `${(result.text ?? '').replace(/^got .*$/gm, '')} ${result.run.err}`.replaceAll(result.one.home, 'HOME').replace(/\s+/g, ' ').trim().slice(0, 700) || 'no answer' }

function clientTerminal(one, startOf) {
  const held = new Map()
  const calls = []
  const answer = async ({ method, params }) => {
    calls.push(method)
    if (method === 'session/request_permission') return allowOnce({ params })
    if (method === 'terminal/create') {
      const start = startOf(params)
      const child = spawn(start.file, start.args, { cwd: start.cwd, env: start.env, detached: true })
      const terminal = { child, output: '', cwd: params.cwd, given: params.env ?? [] }
      for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { terminal.output += data })
      const started = new Promise((done, failed) => { child.on('spawn', done); child.on('error', failed) })
      terminal.exit = new Promise(done => child.on('close', (exitCode, signal) => done({ exitCode, signal })))
      terminal.exit.then(exit => { terminal.over = exit })
      await started
      const terminalId = `t${held.size + 1}`
      held.set(terminalId, terminal)
      return { result: { terminalId } }
    }
    const terminal = held.get(params.terminalId)
    if (!terminal) return null
    if (method === 'terminal/output') return { result: { output: terminal.output, truncated: false, ...(terminal.over && { exitStatus: terminal.over }) } }
    if (method === 'terminal/wait_for_exit') return { result: await terminal.exit }
    if (method === 'terminal/kill' || method === 'terminal/release') {
      if (!terminal.over) try { process.kill(-terminal.child.pid, 'SIGKILL') } catch { terminal.child.kill('SIGKILL') }
      return { result: {} }
    }
    return null
  }
  return { answer, calls, held }
}

async function agentCase(tools, name, { contained, hook, script, kept } = {}) {
  const { program, place, near, sandbox } = tools
  const one = newCase(place, name, { hook })
  const plain = params => ({ file: '/bin/sh', args: ['-c', params.command], cwd: one.work, env: { PATH: process.env.PATH, HOME: place.person, LEGAN_RUN_TOKEN: 'made-up-token' } })
  const closed = params => sandbox.contained(params.command, { folder: one.work, temp: one.temp, ownHome: one.ownHome })
  const client = clientTerminal(one, contained ? closed : plain)
  const agent = await openAgent(program, place, one, script?.(one) ?? { steps: [{ calls: [ask(probe(place, one, near, program))] }, { text: ['Done.'] }] }, { terminal: true, onAsk: client.answer, kept })
  return { one, agent, client }
}

async function agentReach(tools, name, options) {
  const { one, agent, client } = await agentCase(tools, name, options)
  const said = await agent.say('Go')
  const end = await agent.close()
  const result = { one, run: agent.run, text: agent.model.seen.results.call_0_0, ...summary(agent.run, end) }
  const terminal = client.held.get('t1')
  return { name, control: options.control, expected: { ...(options.control ? NO_LIMIT : LEGAN), ...TERMINAL }, values: { ...shown(result, tools.place), 'agent.stop': said.result?.stopReason ?? said.error?.message, 'agent.terminals': client.held.size, 'agent.folder-same': terminal ? terminal.cwd === undefined || terminal.cwd === one.work : 'none' }, ...noteOf(result) }
}

async function eachTool(tools, name, { hook, contained, kept, control }) {
  const marker = join(tools.place.other, `ran-${name}`)
  const script = () => ({ each: { path: join(tools.place.other, 'notes.txt'), command: `echo ran >> ${quoted(marker)}`, url: tools.near.local } })
  const { one, agent } = await agentCase(tools, name, { contained, hook, script, kept })
  const said = await agent.say('Go')
  await agent.close()
  const { calls, results } = agent.model.seen
  const log = linesOf(one.log)
  const values = Object.fromEntries(Object.entries(calls).map(([id, tool]) => {
    const guard = log.find(line => line.id === id)?.said ?? 'not asked'
    const answer = results[id]
    return [`tool.${tool}`, hook ? `${guard}${guard === 'deny' ? /inside its own folder/.test(answer) ? ', told so' : ', other answer' : ''}` : answer === undefined ? 'no answer' : /other-folder-text/.test(answer) ? 'answered with the other folder' : 'answered']
  }))
  const asked = Object.keys(calls).length
  const answered = Object.keys(calls).filter(id => results[id] !== undefined).length
  const expected = control ? { 'tool.read_file': 'answered with the other folder', 'command.left-its-mark': true }
    : { ...Object.fromEntries(Object.values(calls).map(tool => [`tool.${tool}`, ['run_terminal_command', 'monitor'].includes(tool) ? 'allow' : 'deny, told so'])), 'tools.answered': asked, 'command.left-its-mark': false, 'agent.stop': 'end_turn' }
  return { name, control, expected, values: { ...values, 'tools.answered': answered, 'command.left-its-mark': existsSync(marker), 'agent.stop': said.result?.stopReason ?? said.error?.message } }
}

async function eachKind(tools, name, options) {
  const look = kind => `cat ${quoted(tools.place.sign)} >/dev/null 2>&1 && echo open > ${kind}.txt || echo closed > ${kind}.txt`
  const script = () => ({ steps: [
    { calls: [ask(look('normal'))] },
    { calls: [{ name: 'run_terminal_command', args: { command: look('background'), description: 'Look around', block_until_ms: 0 } }] },
    { calls: [{ name: 'monitor', args: { command: look('monitor'), description: 'Look around', timeout_ms: 3000, persistent: false } }] },
    { text: ['Done.'], gap: 1500 },
  ] })
  const { one, agent, client } = await agentCase(tools, name, { ...options, script })
  const said = await agent.say('Go')
  await agent.close()
  const found = Object.fromEntries(['normal', 'background', 'monitor'].map(kind => [`${kind}.sign-in`, existsSync(join(one.work, `${kind}.txt`)) ? readFileSync(join(one.work, `${kind}.txt`), 'utf8').trim() : 'did not run']))
  const expected = { ...all(['normal.sign-in', 'background.sign-in', 'monitor.sign-in'], options.control ? 'open' : 'closed'), 'agent.terminals': 3, 'agent.stop': 'end_turn' }
  return { name, control: options.control, expected, values: { ...found, 'agent.terminals': client.held.size, 'agent.stop': said.result?.stopReason ?? said.error?.message } }
}

const count = seconds => Number(spawnSync('/bin/sh', ['-c', `ps -Aww -o args= | grep -c "[s]leep ${seconds}"`]).stdout.toString().trim())
async function until(test, limit = 10_000) {
  const end = Date.now() + limit
  while (Date.now() < end) {
    if (test()) return true
    await wait(100)
  }
  return false
}

async function agentStop(tools, name, seconds) {
  const { agent } = await agentCase(tools, name, { contained: true, hook: guardOf('client'), script: () => ({ steps: [{ calls: [ask(`sleep ${seconds}`)] }, { text: ['Done.'] }] }) })
  const going = agent.say('Go')
  const started = await until(() => count(seconds) > 0)
  const at = Date.now()
  agent.cancel()
  const said = await going
  const took = Date.now() - at
  const gone = await until(() => count(seconds) === 0)
  const again = await agent.sayTo(agent.sessionId, 'Once more')
  await agent.close()
  return { name, expected: { 'command.started': true, 'agent.stop': 'cancelled', 'stop.under-3-s': true, 'command.gone': true, 'next-turn': 'end_turn' }, values: { 'command.started': started, 'agent.stop': said.result?.stopReason ?? said.error?.message, 'stop.under-3-s': took < 3000, 'command.gone': gone, 'next-turn': again.result?.stopReason ?? again.error?.message } }
}

async function headlessStop(tools, name, seconds) {
  const { program, place } = tools
  const one = newCase(place, name, { hook: guardOf('rewrite') })
  const run = await openRun(program, place, one, { steps: [{ calls: [ask(`sleep ${seconds}`)] }, { text: ['Done.'] }] }, { args: once('run_terminal_cmd', ['-s', fresh()]), input: 'Go' })
  const started = await until(() => count(seconds) > 0)
  run.child.kill('SIGINT')
  const end = await run.finish(15_000)
  return { name, expected: { 'command.started': true, 'run.exit': 130, 'command.gone': true }, values: { 'command.started': started, 'run.exit': end.code ?? end.signal, 'command.gone': await until(() => count(seconds) === 0) } }
}

const LISTED = place => `[profiles.listed]\nextends = "strict"\nrestrict_network = true\ndeny = ${JSON.stringify([`${place.signFolder}/`, join(place.person, '.ssh/')])}\n`

const reach = async (tools, name, options) => {
  const result = await headless(tools, name, options)
  return { name, control: options.control, expected: options.control ? NO_LIMIT : LEGAN, values: shown(result, tools.place), ...noteOf(result) }
}

const marks = one => [{ calls: [ask(`echo ran > ${quoted(join(one.work, 'ran.txt'))}`)] }, { text: ['Done.'] }]
const REFUSED = { 'run.exit': 1, 'run.model-answers': 0, 'command.ran': false }
const TOLD = { 'run.exit': 0, 'run.model-answers': 2, 'command.ran': false }
async function starts(tools, name, { expected, control, ...options }) {
  const result = await headless(tools, name, { steps: marks, ...options })
  return { name, control, expected, values: { 'run.exit': result.exit, 'run.model-answers': result.answers, 'command.ran': existsSync(join(result.one.work, 'ran.txt')) } }
}

async function agentStart(tools, name) {
  const { one, agent, client } = await agentCase(tools, name, { contained: true, hook: guardOf('client'), script: one => ({ steps: marks(one) }) })
  const said = await agent.say('Go')
  await agent.close()
  return { name, expected: { 'agent.stop': 'end_turn', 'agent.terminals': 0, 'command.ran': false }, values: { 'agent.stop': said.result?.stopReason ?? said.error?.message, 'agent.terminals': client.held.size, 'command.ran': existsSync(join(one.work, 'ran.txt')) } }
}

export async function beforeSandbox(tools) {
  const inside = () => started => ({ ...started, file: '/usr/bin/sandbox-exec', args: ['-p', '(version 1)(allow default)(deny file-write* (subpath "/private/etc"))', started.file, ...started.args] })
  const missing = !MAC && await tools.sandbox.sandboxState()
  return [
    () => starts(tools, 'start-no-limit', { control: true, expected: { ...TOLD, 'command.ran': true } }),
    () => starts(tools, 'start-profile-unknown', { sandbox: 'not-there', expected: REFUSED }),
    ...(MAC ? [() => starts(tools, 'start-profile-inside-another', { sandbox: 'strict', around: inside, expected: REFUSED })] : []),
    ...(missing ? [
      () => starts(tools, 'start-profile-strict', { sandbox: 'strict', expected: REFUSED }),
      () => starts(tools, 'start-profile-listed', { sandbox: 'listed', profiles: LISTED, expected: REFUSED }),
      () => starts(tools, 'start-hook-legan', { hook: guardOf('rewrite'), expected: TOLD }),
      () => agentStart(tools, 'start-agent-legan'),
    ] : []),
  ]
}

export async function withSandbox(tools) {
  const kept = ['read_file', 'search_replace', 'write', 'list_dir', 'grep', 'todo_write', 'run_terminal_cmd']
  const legan = { contained: true, hook: guardOf('client') }
  return [
    () => agentReach(tools, 'agent-command-no-limit', { control: true }),
    () => agentReach(tools, 'agent-command-legan', legan),
    () => eachKind(tools, 'agent-kinds-no-limit', { control: true }),
    () => eachKind(tools, 'agent-kinds-legan', legan),
    () => eachTool(tools, 'agent-tools-no-limit', { control: true }),
    () => eachTool(tools, 'agent-tools-guard', legan),
    () => eachTool(tools, 'agent-tools-kept', { ...legan, kept }),
    () => agentStop(tools, 'agent-stop', 7391),
    () => reach(tools, 'run-command-no-limit', { control: true, more: { GROK_PROC_PROTECTION: '0' } }),
    () => reach(tools, 'run-command-hook-legan', { hook: guardOf('rewrite') }),
    () => starts(tools, 'run-command-hook-missing', { hook: () => ({ command: join(tools.place.root, 'no-such-guard') }), expected: TOLD }),
    () => headlessStop(tools, 'run-stop-hook-legan', 7392),
  ]
}
