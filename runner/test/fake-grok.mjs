import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fakeAgent } from './fake-agents.mjs'
import { logsOf } from './otel-record.mjs'

export const OUT = 'You are not authenticated.'
export const IN = 'You are logged in with grok.com.'
export const listed = (first, names = ['grok-4.6', 'grok-4.5']) => `${first}\n\nDefault model: ${names[0]}\n\nAvailable models:\n${names.map((name, i) => i ? `  - ${name}` : `  * ${name} (default)`).join('\n')}`

export const EMAIL = 'made-up-person@mail.example'
export const named = (user = 'made-up-user', team = 'made-up-team', more = {}) => ({ team, logs: [logsOf({ 'user.id': user, 'user.email': EMAIL, ...(team && { 'team.id': team }), auth_method: 'cached_token', ...more })] })

export function fakeGrok(dir, planned = {}) {
  const [plan, calls] = ['grok.plan.json', 'grok.calls'].map(name => join(dir, name))
  const plant = next => writeFileSync(plan, JSON.stringify({ version: 'grok 1.0.121 (29e2cd0dffd3)', models: [listed(IN)], greeting: ['cached_token', 'grok.com'], account: named(), ...next }))
  plant(planned)
  const command = fakeAgent(dir, 'grok', `const fs = require('node:fs')
const plan = JSON.parse(fs.readFileSync(${JSON.stringify(plan)}, 'utf8'))
const before = fs.existsSync(${JSON.stringify(calls)}) ? fs.readFileSync(${JSON.stringify(calls)}, 'utf8').split('\\n').slice(0, -1).map(line => JSON.parse(line)) : []
const [first, second] = process.argv.slice(2)
if (process.env.GROK_HOME && first !== '--version') { fs.mkdirSync(process.env.GROK_HOME + '/logs', { recursive: true }); for (const file of ['logs/unified.jsonl', 'experiments_remote.json']) fs.appendFileSync(process.env.GROK_HOME + '/' + file, JSON.stringify({ user_id: 'made-up-user', email: ${JSON.stringify(EMAIL)} }) + '\\n') }
if (plan.rules && process.env.GROK_HOME && first !== '--version' && first === (plan.rulesWith ?? first)) fs.writeFileSync(process.env.GROK_HOME + '/' + plan.rules, 'made up')
const earlier = before.filter(({ args, authenticate, ended, greeted }) => args[0] === 'agent' && !authenticate && !ended && !greeted).length
const note = more => fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args: process.argv.slice(2), names: Object.keys(process.env), signIn: process.env.GROK_AUTH_PATH, home: process.env.HOME, early: process.env.GROK_AUTH_EARLY_INVALIDATION_SECS, fetches: process.env.GROK_REMOTE_FETCH, pid: process.pid, stream: [process.env.OTEL_EXPORTER_OTLP_ENDPOINT, process.env.OTEL_EXPORTER_OTLP_HEADERS], gates: Object.fromEntries(['OTEL_LOG_USER_PROMPTS', 'OTEL_LOG_ASSISTANT_RESPONSES', 'OTEL_LOG_TOOL_DETAILS', 'OTEL_LOG_TOOL_CONTENT', 'OTEL_METRICS_EXPORTER', 'OTEL_TRACES_EXPORTER'].map(name => [name, process.env[name]])), ...more }) + '\\n')
if (first === '--version') { note(); console.log(plan.version); process.exit(0) }
if (first === 'models') {
  const turn = before.filter(({ args, ended }) => args[0] === 'models' && !ended).length
  note()
  const wait = () => {
    if (plan.held && fs.existsSync(plan.held)) return setTimeout(wait, 25)
    if (plan.renews && turn >= (plan.renewsFrom ?? 0)) { fs.writeFileSync(plan.renews + '.new', JSON.stringify({ renewed: turn, at: Date.now() })); fs.renameSync(plan.renews + '.new', plan.renews) }
    if (plan.chatty) for (let i = 0; i < 200; i++) fs.writeSync(1, 'x'.repeat(1000) + '\\n')
    note({ ended: true })
    console.log(plan.models[Math.min(turn, plan.models.length - 1)])
  }
  wait()
}
if (first === 'agent' && second === 'stdio') {
  note()
  let asked = 0
  let renewing = null
  require('node:readline').createInterface({ input: process.stdin }).on('line', async line => {
    const { id, method, params } = JSON.parse(line)
    if (method === 'authenticate') {
      note({ authenticate: params.methodId })
      const { account } = JSON.parse(fs.readFileSync(${JSON.stringify(plan)}, 'utf8'))
      const { silent = 0, team, logs, secret, answer, stands = { is_team_principal: false, is_organization_principal: false } } = Array.isArray(account) ? account[Math.min(earlier, account.length - 1)] : account
      asked++
      if (answer !== false) console.log(JSON.stringify({ jsonrpc: '2.0', id, result: { _meta: { email: ${JSON.stringify(EMAIL)}, ...(team !== undefined && { team_id: team }), ...stands } } }))
      if (asked <= silent) return
      const [name, value] = (process.env.OTEL_EXPORTER_OTLP_HEADERS ?? '=').split('=')
      for (const log of logs) fetch(process.env.OTEL_EXPORTER_OTLP_ENDPOINT + '/v1/logs', { method: 'POST', headers: { [name]: secret ?? value }, body: Buffer.from(log, 'base64') }).catch(() => {})
      return
    }
    if (method !== 'initialize') return
    console.log(JSON.stringify({ jsonrpc: '2.0', method: 'made/up', params: {} }))
    while (plan.greets && fs.existsSync(plan.greets)) await new Promise(ok => setTimeout(ok, 25))
    if (plan.greets) note({ greeted: true })
    if (plan.slowly) {
      const { answerMs, renewMs, file } = plan.slowly
      await new Promise(ok => setTimeout(ok, answerMs))
      renewing = setTimeout(() => { fs.writeFileSync(file, 'whole'); note({ renewed: true }) }, renewMs)
    }
    console.log(JSON.stringify(plan.greeting ? { jsonrpc: '2.0', id, result: { protocolVersion: 1, authMethods: plan.greeting.map(id => ({ id })), ...(plan.own && { _meta: { modelState: { currentModelId: plan.own[0], availableModels: plan.own.map(modelId => ({ modelId, name: modelId })) } } }) } } : { jsonrpc: '2.0', id, error: { code: -1, message: 'no' } }))
  }).on('close', () => setTimeout(() => {
    clearTimeout(renewing)
    note({ ended: true })
    if (plan.leavesOpen) require('node:child_process').spawn('/bin/sleep', [String(plan.leavesOpen / 1000)], { detached: true, env: {}, stdio: ['ignore', 'inherit', 'inherit'] }).unref()
  }, plan.closesLate ?? 30))
}
`)
  return { command, plant, calls }
}

export const fakeGrokRun = dir => fakeAgent(dir, 'grok-run', `const fs = require('node:fs'), http = require('node:http')
const env = process.env
const signIn = fs.existsSync(env.GROK_AUTH_PATH ?? '') ? fs.readFileSync(env.GROK_AUTH_PATH, 'utf8') : null
const key = signIn ?? env.XAI_API_KEY
const past = (env.NO_PROXY ?? '').split(',')
function ask(url, body, authorization, hops = 0) {
  return new Promise((ok, no) => {
    const to = new URL(url)
    const proxy = !past.includes(to.hostname) && env.HTTP_PROXY ? new URL(env.HTTP_PROXY) : null
    const req = http.request({ host: proxy?.hostname ?? to.hostname, port: proxy?.port ?? to.port, method: body ? 'POST' : 'GET', path: proxy ? url : to.pathname, headers: { host: to.host, ...(authorization && { authorization }) } }, res => {
      res.resume()
      if (res.statusCode === 307 && hops < 5) return ask(res.headers.location, body, new URL(res.headers.location).host === to.host ? authorization : null, hops + 1).then(ok, no)
      ok(res.statusCode)
    })
    req.on('error', () => no(new Error('error sending request for url (' + url + ')')))
    req.end(body)
  })
}
const fail = message => { console.log(JSON.stringify({ type: 'error', message })); console.error('Error: ' + message); process.exit(1) }
const refused = status => status === 401 ? 'Not signed in. To authenticate without a browser, run:' : 'Couldn\\'t set model: "unknown model id".'
async function run() {
  if (!key) fail('Not signed in.')
  const auth = 'Bearer ' + key
  for (const url of [env.GROK_MODELS_BASE_URL + '/models', env.GROK_XAI_API_BASE_URL + '/api-key']) {
    const status = await ask(url, null, auth).catch(() => 0)
    if (status !== 200) fail(refused(status))
  }
  await ask(env.GROK_XAI_API_BASE_URL + '/responses', 'title of the secret prompt', auth).catch(() => {})
  const status = await ask(env.GROK_MODELS_BASE_URL + '/chat/completions', 'the secret prompt', auth)
  if (status !== 200) fail('API error (status ' + status + '): no')
  console.log(JSON.stringify({ type: 'end', stopReason: 'end_turn' }))
}
run().catch(error => fail(error.message))
`)
