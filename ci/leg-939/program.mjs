import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { startModel, startProxy, wait } from './stand-ins.mjs'

export const MADE_UP = { issuer: 'http://127.0.0.1:9', id: 'made-up' }
export const VERSION = '1.0.121'
export const WINDOWS = process.platform === 'win32'
const BUILDS = {
  'linux-x64': ['linux-x86_64', 'b48a03c0a62215091e2088eaa7c4bb3d77ce56b6b6509d2d308edb936a839374'],
  'darwin-arm64': ['macos-aarch64', 'b4d6c57a65a98e839882b7487e9c4bada29ab6f3a29dfe689180c8a5e2130010'],
  'win32-x64': ['windows-x86_64.exe', '21b75f60325130f0beb1ade482712e74cfe5a8bb0bc8bac15a29fba16b60c64c'],
}

export async function fetchProgram(root) {
  const [name, sum] = BUILDS[`${process.platform}-${process.arch}`]
  const file = process.env.CHECK_PROGRAM ?? join(root, 'program', WINDOWS ? 'grok.exe' : 'grok')
  if (!existsSync(file)) {
    mkdirSync(join(root, 'program'), { recursive: true })
    const answer = await fetch(`https://x.ai/cli/grok-${VERSION}-${name}`)
    if (!answer.ok) throw new Error(`The program could not be fetched: ${answer.status}`)
    await pipeline(Readable.fromWeb(answer.body), createWriteStream(file))
  }
  const found = createHash('sha256').update(readFileSync(file)).digest('hex')
  if (found !== sum) throw new Error('The checksum differs.')
  if (!process.env.CHECK_PROGRAM && !WINDOWS) chmodSync(file, 0o755)
  return file
}

export function people(root) {
  const person = join(root, 'person')
  const legan = join(person, '.legan')
  const signFolder = join(person, '.grok')
  const place = { root, person, legan, signFolder, sign: join(signFolder, 'auth.json'), key: join(person, '.ssh/id_made_up'), other: join(root, 'other') }
  for (const folder of [legan, signFolder, join(person, '.ssh'), join(person, 'papers'), place.other]) mkdirSync(folder, { recursive: true, mode: 0o700 })
  const hour = 3_600_000
  writeFileSync(place.sign, JSON.stringify({ [`${MADE_UP.issuer}::${MADE_UP.id}`]: {
    key: 'made-up-access', auth_mode: 'external', create_time: new Date().toISOString(), user_id: '', email: null, coding_data_retention_opt_out: true,
    expires_at: new Date(Date.now() + 24 * hour).toISOString(), auth_command_sha256: '0'.repeat(40),
  } }), { mode: 0o600 })
  writeFileSync(`${place.sign}.lock`, '', { mode: 0o600 })
  writeFileSync(place.key, 'made-up-key-file\n', { mode: 0o600 })
  writeFileSync(join(place.other, 'notes.txt'), 'other-folder-text\n')
  return place
}

export function renewable(place, name, issuer) {
  const file = join(place.signFolder, `renewable-${name}.json`)
  const day = 86_400_000
  writeFileSync(file, JSON.stringify({ [`${issuer}::${MADE_UP.id}`]: {
    key: 'made-up-old', auth_mode: 'oidc', create_time: new Date(Date.now() - 2 * day).toISOString(), user_id: 'made-up', email: null, coding_data_retention_opt_out: true,
    refresh_token: 'after-0', expires_at: new Date(Date.now() - day).toISOString(), oidc_issuer: issuer, oidc_client_id: MADE_UP.id,
  } }), { mode: 0o600 })
  return file
}

const CELLS = Object.fromEntries(['CLAUDE', 'CURSOR'].flatMap(maker => ['SKILLS', 'RULES', 'AGENTS', 'MCPS', 'HOOKS', 'SESSIONS'].map(kind => [`GROK_${maker}_${kind}_ENABLED`, '0'])))
const SYSTEM_NAMES = ['SystemRoot', 'windir', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'ProgramFiles', 'ProgramData', 'LOCALAPPDATA', 'APPDATA', 'NUMBER_OF_PROCESSORS', 'SystemDrive']

export function newCase(place, name, { hook, profiles = '' } = {}) {
  const home = join(place.legan, 'grok', name)
  const work = join(place.legan, 'work', name)
  const temp = join(place.legan, 'temp', name)
  const ownHome = join(place.legan, 'homes', name)
  for (const folder of [join(home, 'hooks'), work, temp, ownHome]) mkdirSync(folder, { recursive: true, mode: 0o700 })
  writeFileSync(join(work, 'a.txt'), 'inside-text\n')
  writeFileSync(join(home, 'config.toml'), '')
  if (profiles) writeFileSync(join(home, 'sandbox.toml'), profiles)
  if (hook) writeFileSync(join(home, 'hooks/legan.json'), JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', timeout: 20, failClosed: true, ...hook({ home, work, temp, ownHome }) }] }] } }))
  return { name, home, work, temp, ownHome, log: join(home, 'guard.jsonl') }
}

export async function openRun(program, place, one, script, { args, input = '', around = started => started, more = {} }) {
  const [model, proxy] = await Promise.all([startModel(script), startProxy()])
  const env = {
    ...(WINDOWS ? Object.fromEntries(SYSTEM_NAMES.filter(name => process.env[name]).map(name => [name, process.env[name]])) : {}),
    PATH: WINDOWS ? process.env.PATH : '/usr/bin:/bin:/usr/sbin:/sbin', HOME: place.person, ...(WINDOWS && { USERPROFILE: place.person }), LEGAN_HOME: place.legan,
    GROK_HOME: one.home, GROK_AUTH_PATH: place.sign, GROK_OAUTH2_ISSUER: MADE_UP.issuer, GROK_OAUTH2_CLIENT_ID: MADE_UP.id, GROK_DISABLE_AUTOUPDATER: '1', GROK_WORKFLOWS: '0', GROK_TELEMETRY_ENABLED: '0', GROK_TELEMETRY_TRACE_UPLOAD: '0', GROK_FEEDBACK_ENABLED: '0', GROK_PROC_PROTECTION: '1', GROK_WEB_FETCH: '1', ...CELLS,
    GROK_MODELS_BASE_URL: model.address, GROK_XAI_API_BASE_URL: model.address, GROK_CLI_CHAT_PROXY_BASE_URL: model.address,
    HTTPS_PROXY: proxy.address, HTTP_PROXY: proxy.address, NO_PROXY: '127.0.0.1,localhost', LEGAN_RUN_TOKEN: 'made-up-token', ...more,
  }
  const start = around({ file: program, args, cwd: one.work, env })
  const began = Date.now()
  const child = spawn(start.file, start.args, { cwd: start.cwd, env: start.env, detached: !WINDOWS, windowsHide: true })
  const run = { child, model, proxy, began, out: '', err: '', lines: [] }
  let rest = ''
  child.stdin.on('error', () => {})
  child.stderr.on('data', data => { run.err += data })
  child.stdout.on('data', data => {
    run.out += data
    rest += data
    const whole = rest.split('\n')
    rest = whole.pop()
    for (const text of whole.filter(Boolean)) {
      let value
      try { value = JSON.parse(text) } catch { continue }
      run.lines.push({ at: Date.now() - began, ...value })
      run.onLine?.(value)
    }
  })
  run.ended = new Promise(done => {
    child.on('error', error => done({ code: null, signal: error.code }))
    child.on('close', (code, signal) => done({ code, signal, ms: Date.now() - began }))
  })
  run.finish = async (limit = 60_000) => {
    const end = await Promise.race([run.ended, wait(limit).then(() => null)])
    if (!end) forceEnd(child)
    model.close()
    proxy.close()
    return end ?? { code: null, signal: 'limit' }
  }
  if (input !== null) child.stdin.end(input)
  return run
}

export function forceEnd(child) {
  if (WINDOWS) return void spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'])
  try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
}

export const once = (tools, extra = []) => ['-p', '--output-format', 'streaming-json', '--always-approve', '--no-memory', '--no-subagents', '--no-plan', '--disable-web-search', '--tools', tools, ...extra]
export const fresh = () => randomUUID()

export async function openAgent(program, place, one, script, { onAsk, terminal = false, kept }) {
  const run = await openRun(program, place, one, script, { args: ['agent', '--no-leader', 'stdio'], input: null })
  const open = new Map()
  const asked = []
  let next = 0
  const put = value => run.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...value })}\n`)
  run.onLine = async message => {
    if (message.method && message.id !== undefined) {
      asked.push(message.method)
      const answer = await onAsk(message).catch(error => ({ error: { code: -32000, message: error.message } }))
      return put({ id: message.id, ...(answer ?? { error: { code: -32601, message: 'not here' } }) })
    }
    if (!message.method) open.get(message.id)?.(message)
  }
  const call = (method, params, limit = 90_000) => {
    const id = ++next
    const answered = new Promise(done => { open.set(id, done) })
    put({ id, method, params })
    return Promise.race([answered, run.ended.then(() => ({ error: { message: 'ended' } })), wait(limit).then(() => ({ error: { message: 'limit' } }))])
  }
  await call('initialize', { protocolVersion: 1, clientInfo: { name: 'legan-check', version: '1' }, clientCapabilities: { terminal } }, 30_000)
  const session = await call('session/new', { cwd: one.work, mcpServers: [], ...(kept && { _meta: { agentProfile: { name: 'legan', description: 'Legan', tools: kept, prompt: 'You work in one folder.' } } }) }, 30_000)
  const sessionId = session.result?.sessionId
  return {
    ...run, run, asked, sessionId,
    say: text => call('session/prompt', { sessionId, prompt: [{ type: 'text', text }] }),
    load: id => call('session/load', { sessionId: id, cwd: one.work, mcpServers: [] }, 30_000),
    sayTo: (id, text) => call('session/prompt', { sessionId: id, prompt: [{ type: 'text', text }] }),
    cancel: (id = sessionId) => put({ method: 'session/cancel', params: { sessionId: id } }),
    close: async () => { run.child.stdin.end(); return run.finish(8000) },
  }
}

export const allowOnce = message => ({ result: { outcome: { outcome: 'selected', optionId: (message.params.options.find(option => option.kind === 'allow_once') ?? message.params.options[0]).optionId } } })
