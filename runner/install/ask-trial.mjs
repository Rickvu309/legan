import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import net from 'node:net'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { cleanEnv } from '../../ci/acceptance/clean-env.mjs'
import { mailbox } from '../../ci/acceptance/local.mjs'
import { startLegan } from '../../ci/verify/core/legan.mjs'
import { client } from '../../ci/verify/core/session.mjs'
import { makeComputer } from '../../ci/verify/factory/bench.mjs'
import { callFor, offeredIn } from './codex-ways.mjs'

if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('Only on a GitHub runner.')
const REAL = { claude: process.env.TRIAL_CLAUDE, codex: process.env.TRIAL_CODEX }
const RTT = Number(process.env.TRIAL_RTT ?? 0)
const ROUNDS = Number(process.env.TRIAL_ROUNDS ?? 11)
const now = () => performance.timeOrigin + performance.now()
const say = (what, value) => console.log(`TRIAL ${what}  ${typeof value === 'string' ? value : JSON.stringify(value)}`)
const bodyOf = async req => { const parts = []; for await (const one of req) parts.push(one); return Buffer.concat(parts).toString() }
const listen = async server => { server.listen(0); await once(server, 'listening'); return server.address().port }
const root = resolve(import.meta.dirname, '../..')
const work = mkdtempSync(join(homedir(), 'ask-'))
const line = []
const note = (what, more = {}) => line.push({ at: now(), what, ...more })

const programs = new Map()
const heardIds = new Set()
const ANSWER = 'ANSWER-WORD'
const other = new Set()
async function saidByClaude(res, body, { call, text }) {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const named = event => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
  named({ type: 'message_start', message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })
  named({ type: 'content_block_start', index: 0, content_block: call ? { type: 'tool_use', id: call.id, name: call.name, input: {} } : { type: 'text', text: '' } })
  named({ type: 'content_block_delta', index: 0, delta: call ? { type: 'input_json_delta', partial_json: JSON.stringify(call.input) } : { type: 'text_delta', text } })
  named({ type: 'content_block_stop', index: 0 })
  named({ type: 'message_delta', delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } })
  named({ type: 'message_stop' })
  res.end()
}
async function saidByCodex(res, body, { call, text }) {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const named = event => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
  named({ type: 'response.created', response: { id: 'r' } })
  named({ type: 'response.output_item.done', output_index: 0, item: call ?? { type: 'message', id: `m_${randomUUID()}`, role: 'assistant', content: [{ type: 'output_text', text }] } })
  named({ type: 'response.completed', response: { id: 'r', output: [], usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } })
  res.end()
}
const ai = http.createServer(async (req, res) => {
  const at = now()
  const raw = await bodyOf(req)
  const [, , id, ...rest] = req.url.split('?')[0].split('/')
  const path = rest.join('/')
  const agent = /messages$/.test(path) ? 'claude' : /responses$/.test(path) ? 'codex' : null
  if (!agent) {
    other.add(`${req.method} ${path}`)
    res.writeHead(/models$/.test(path) ? 200 : 404, { 'content-type': 'application/json' })
    return res.end(/models$/.test(path) ? '{"object":"list","data":[],"models":[]}' : '{}')
  }
  const body = JSON.parse(raw)
  const talk = agent === 'claude' ? saidByClaude : saidByCodex
  const main = agent === 'claude' ? body.tools?.some(({ name }) => name === 'Read') : offeredIn(body).length > 0
  if (!main) return agent === 'claude' && !body.stream ? res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 'msg_side', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } })) : talk(res, body, { text: 'ok' })
  const known = programs.get(id) ?? { requests: 0 }
  programs.set(id, known)
  known.requests++
  const start = shims().find(one => one.id === id && !one.over)
  if (/^exec (?:fork|resume) |(?:^| )--resume /.test(start?.args ?? '')) {
    if (known.requests === 1) note('asked hears', { at, id })
    await talk(res, body, { text: `${ANSWER} ${id}` })
    return note('asked said', { id })
  }
  const to = /\[trial ask @(chat-[a-z0-9]+)\]/.exec(raw)?.[1]
  if (!to) return talk(res, body, { text: 'I keep it in mind.' })
  if (/cell ID \w+/.test(raw)) say('wrong', 'the tool of Codex went into the background')
  const answers = new Set(raw.match(new RegExp(`${ANSWER} [0-9-]+`, 'g')) ?? []).size
  if (known.requests > 1) note('asker hears', { at, answers, raw: answers < known.requests - 1 ? raw.slice(-1500) : '' })
  if (known.requests > 2) return talk(res, body, { text: 'Both answers are here.' })
  const input = { chat: to, message: `Question ${known.requests} of ${id}: which plan was it?` }
  const call = agent === 'claude' ? { id: `toolu_${randomBytes(8).toString('hex')}`, name: 'mcp__legan__message_chat', input }
    : callFor({ tool: /legan_work(?:__|\.)+message_chat$/, guess: { namespace: 'mcp__legan_work', name: 'message_chat' }, args: input }, offeredIn(body), `c${known.requests}`)
  await talk(res, body, { call })
  note('asker calls', { number: known.requests })
})
const aiPort = await listen(ai)

const shimLog = join(work, 'shims.log')
writeFileSync(shimLog, '')
const shims = () => readFileSync(shimLog, 'utf8').split('\n').filter(Boolean).map(text => { const [at, over, tool, id, ...args] = text.split(' '); return { at: Number(at) * 1000, over: over === 'over', tool, id, args: args.join(' ') } })

const stops = []
const { pg, site, server } = await startLegan({ work, stops, assets: { fetch: async () => new Response('') }, switches: ['subagents'] })
const { Client } = createRequire(join(root, 'server/package.json'))('pg')
const db = new Client({ connectionString: pg.url })
await db.connect()

const target = new URL(site.computers)
const keep = new http.Agent({ keepAlive: true })
const recorder = http.createServer(async (req, res) => {
  const at = now()
  const body = await bodyOf(req)
  const read = now()
  const isAsk = body.includes('"tools/call"') && body.includes('message_chat')
  if (isAsk) note('call arrives', { at: read })
  if (/\/runs\/[^/]+\/events$/.test(req.url)) {
    const { events } = JSON.parse(body)
    if (events.length) note('events arrive', { at: read, run: req.url.split('/').at(-2), types: events.map(({ type }) => type) })
  }
  const headers = { ...req.headers, host: target.host }
  delete headers['transfer-encoding']
  const out = http.request({ hostname: target.hostname, port: target.port, path: req.url, method: req.method, headers: { ...headers, ...(body && { 'content-length': Buffer.byteLength(body) }) }, agent: keep }, answer => {
    res.writeHead(answer.statusCode, answer.headers)
    const isPoll = req.url.endsWith('/runner/poll')
    let text = ''
    answer.on('data', piece => { res.write(piece); text += piece })
    answer.on('end', () => {
      res.end()
      if (isPoll && /"ask":"/.test(text)) note('poll answers', { polled: at })
      if (isAsk) note('call answers')
    })
  })
  out.on('error', () => res.destroy())
  res.on('close', () => { if (!res.writableFinished) out.destroy() })
  out.end(body)
})
recorder.keepAliveTimeout = 120000
const recorderPort = await listen(recorder)

const later = (ms, act) => ms ? setTimeout(act, ms) : act()
const far = net.createServer(near => {
  near.setNoDelay(true)
  const waiting = []
  let there = null
  const pass = (from, to) => {
    from.on('data', piece => later(RTT / 2, () => to().write(piece)))
    from.on('end', () => later(RTT / 2, () => to().end()))
    from.on('error', () => to()?.destroy())
    from.on('close', () => later(RTT / 2 + 5, () => to()?.destroy()))
  }
  near.pause()
  later(RTT * 2, () => {
    there = net.connect(recorderPort, '127.0.0.1')
    there.setNoDelay(true)
    pass(near, () => there)
    pass(there, () => near)
    near.resume()
  })
  near.on('error', () => {})
  waiting.length = 0
})
const farPort = await listen(far)
const address = `http://localhost:${farPort}`

const home = join(work, 'computer')
const computer = makeComputer(home, { remotes: join(work, 'remotes'), codex: true })
const quote = text => `'${text.replaceAll("'", `'\\''`)}'`
const NOBODY = 'export HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 https_proxy=http://127.0.0.1:9 http_proxy=http://127.0.0.1:9 NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost'
const signedIn = join(work, 'signed-in.json')
writeFileSync(signedIn, `${JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'owner@stock-room.test', orgId: '00000000-0000-4000-8000-000000000001', orgName: 'Stock Room', subscriptionType: 'max', loginExpiresAt: null })}\n`)
const head = tool => `#!/bin/bash
id=$$-\${EPOCHREALTIME/./}
line="$*"; line=\${line//$'\\n'/ }
echo "$EPOCHREALTIME start ${tool} $id \${line:0:4000}" >> ${quote(shimLog)}
over() { echo "$EPOCHREALTIME over ${tool} $id" >> ${quote(shimLog)}; }
${NOBODY}
`
const standIn = { claude: computer.env.LEGAN_CLAUDE, codex: computer.env.LEGAN_CODEX }
const bin = join(work, 'real')
mkdirSync(bin)
const programAt = { claude: join(bin, 'claude'), codex: join(bin, 'codex') }
writeFileSync(programAt.claude, `${head('claude')}export CLAUDE_CODE_OAUTH_TOKEN=made-up CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 ANTHROPIC_BASE_URL=http://127.0.0.1:${aiPort}/r/$id
case " $* " in
  *" auth status "*) ${quote(REAL.claude)} "$@" > /dev/null 2>&1; cat ${quote(signedIn)}; over ;;
  *" --version "*) ${quote(REAL.claude)} "$@"; over ;;
  *) exec ${quote(REAL.claude)} "$@" ;;
esac
`)
writeFileSync(programAt.codex, `${head('codex')}export STAND_KEY=stand-in
case "$1" in
  exec)
    all=("$@"); at=1
    case "$2" in fork|resume) at=2 ;; esac
    own=(-c 'model_provider="stand"' -c 'model_providers.stand.name="stand"' -c "model_providers.stand.base_url=\\"http://127.0.0.1:${aiPort}/r/$id/v1\\"" -c 'model_providers.stand.wire_api="responses"' -c 'model_providers.stand.env_key="STAND_KEY"')
    exec ${quote(REAL.codex)} "\${all[@]:0:$at}" "\${own[@]}" "\${all[@]:$at}" ;;
  *)
    case " $* " in
      *" login status "*) ${quote(REAL.codex)} "$@"; code=$?; over; exit $code ;;
      *" sandbox "*|*" login "*|*" logout "*) exec ${quote(standIn.codex)} "$@" ;;
      *) ${quote(REAL.codex)} "$@"; code=$?; over; exit $code ;;
    esac ;;
esac
`)
for (const file of Object.values(programAt)) chmodSync(file, 0o755)
mkdirSync(join(home, '.codex'), { recursive: true })
let named = null
for (const what of ['key']) {
  writeFileSync(join(home, '.codex/auth.json'), JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: 'made-up' }))
  const child = spawn(programAt.codex, ['-c', 'features.plugins=false', 'app-server'], { cwd: home, env: { ...cleanEnv(), HOME: home, PATH: computer.env.PATH }, stdio: ['pipe', 'pipe', 'pipe'] })
  let [out, wrong] = ['', '']
  child.stdout.on('data', piece => { out += piece })
  child.stderr.on('data', piece => { wrong += piece })
  const tell = message => child.stdin.write(`${JSON.stringify(message)}\n`)
  tell({ id: 1, method: 'initialize', params: { clientInfo: { name: 'legan', version: '1' } } })
  tell({ method: 'initialized' })
  tell({ id: 2, method: 'account/read', params: { refreshToken: false } })
  for (let i = 0; i < 100 && !/"id":2/.test(out); i++) await sleep(50)
  child.stdin.end()
  child.kill()
  const said = out.split('\n').find(one => /"id":2/.test(one)) ?? wrong.slice(-500)
  say(`the made-up account of Codex, ${what}`, said)
  if (/"type":"apiKey"/.test(said)) named = what
}

const runnerLog = join(work, 'runner.log')
const running = []
const legan = args => {
  const child = spawn(process.execPath, [join(root, 'runner/cli.mjs'), ...args], { env: { ...cleanEnv(), HOME: home, ...computer.env, LEGAN_CLAUDE: programAt.claude, LEGAN_CODEX: programAt.codex }, stdio: ['ignore', 'pipe', 'pipe'] })
  for (const stream of [child.stdout, child.stderr]) stream.on('data', piece => appendFileSync(runnerLog, piece))
  return child
}
const until = async (check, what, ms = 60000) => {
  for (const end = performance.now() + ms; ; await sleep(50)) {
    const found = await check()
    if (found) return found
    if (performance.now() > end) throw new Error(`waited ${ms} ms for ${what}`)
  }
}
const id = () => `trial-${randomBytes(6).toString('hex')}`
let failed = null
try {
  const api = client(site.origin)
  const call = async (method, path, body) => {
    const { status, data } = await api.json(method, path, body)
    if (status >= 300) throw new Error(`${method} ${path} answered ${status} ${JSON.stringify(data?.error ?? '')}`)
    return data
  }
  if (!named) throw new Error('Codex does not name the made-up account')
  const email = `trial-${randomBytes(4).toString('hex')}@verify-legan.test`
  const mail = mailbox(server.mailLog)
  await call('POST', '/auth/start', { email })
  const code = await until(() => mail.to(email).map(({ body }) => /\b(\d{6})\b/.exec(body.text ?? '')?.[1]).findLast(Boolean), 'the sign-in mail')
  const { workspace } = await call('POST', '/auth/verify', { email, code })
  if (!workspace?.slug) await call('POST', '/auth/workspace', { name: 'Trial' })
  mkdirSync(computer.env.LEGAN_HOME, { recursive: true })
  const paired = await call('POST', '/machines/pairing', {})
  const [exit] = await once(legan(['pair', paired.code, '--server', address, '--name', 'Trial computer']), 'exit')
  if (exit !== 0) throw new Error(`pairing exited ${exit}`)
  running.push(legan(['start']))
  let last
  const machine = await until(async () => {
    const { computers = [] } = await call('GET', '/machines')
    last = computers
    return computers.find(({ status, agents = [] }) => status === 'online' && agents.length === 2)
  }, 'the computer with its agents').catch(error => { say('wrong', last); throw error })
  say('the computer', machine.agents)
  const accounts = await until(async () => {
    const { records } = await call('GET', '/sync/snapshot')
    last = records.filter(({ collection, deleted }) => collection === 'agentAccounts' && !deleted).map(({ data }) => data)
    const read = last.filter(({ method }) => method !== 'unread')
    return read.length === 2 && read
  }, 'the accounts').catch(error => { say('wrong', last); throw error })
  for (const { machine, agent, method, label, person = null } of accounts) await call('POST', `/machines/${machine}/accounts`, { agent, method, label, person })
  await call('POST', '/sync/mutations', { mutations: [{ mutationId: randomBytes(8).toString('hex'), collection: 'settings', id: 'computer', op: 'put', data: { machine: machine.id, subagents: { on: true } } }] })

  const turn = async (agent, message) => {
    const sessionId = id()
    await call('POST', '/runs', { requestId: id(), sessionId, agent, message, pick: { agent, machine: machine.id } })
    const end = await until(async () => {
      const { rows: [row] } = await db.query('select agent, state, reason, error, result_text from runs_runs where session_id = $1 order by n desc limit 1', [sessionId])
      return ['done', 'failed', 'stopped', 'waiting_input'].includes(row?.state) && row
    }, `the turn of ${agent}`, 90000)
    if (end.state !== 'done') throw new Error(`the turn of ${agent} ended ${JSON.stringify(end)}`)
    if (end.agent !== agent) throw new Error(`${end.agent} worked and not ${agent}`)
    return sessionId
  }
  const chatName = session => `chat-${session.toLowerCase().replace(/[^a-z0-9]/g, '').slice(-8)}`
  const pairs = ['claude', 'codex'].flatMap(asker => ['claude', 'codex'].map(asked => ({ asker, asked, found: { fork: [], again: [] } })))
  const chats = {}
  for (const agent of ['claude', 'codex']) chats[agent] = await turn(agent, `Remember what we decide here. ${'We talk about prices and plans for the shop. '.repeat(450)}`)
  for (let round = 0; round < ROUNDS; round++) for (const { asker, asked, found } of pairs) {
    line.length = 0
    const from = now()
    await turn(asker, `[trial ask @${chatName(chats[asked])}] Ask that chat which plan it was, twice.`)
    await sleep(300)
    const { rows } = await db.query(`select id, agent, ask->>'way' as way, state, reason, extract(epoch from created_at) * 1000 as at from runs_runs where ask is not null and created_at > to_timestamp($1::float8 / 1000) order by n`, [from])
    if (rows.length !== 2 || rows.some(({ state, agent }) => state !== 'done' || agent !== asked)) throw new Error(`the asks: ${JSON.stringify(rows)} ${JSON.stringify(line)}`)
    const seen = line.toSorted((a, b) => a.at - b.at)
    const started = shims()
    const works = started.filter(one => !one.over && one.at > from && /--json|--output-format/.test(one.args) && !/mcp list/.test(one.args)).map(({ tool }) => tool)
    if (works.join() !== [asker, asked, asked].join()) throw new Error(`these programs worked: ${works}`)
    rows.forEach((row, i) => {
      const own = { calls: seen.filter(({ what }) => what === 'asker calls')[i]?.at }
      const after = (what, at, test = () => true) => seen.find(one => one.what === what && one.at >= at && test(one))
      const arrives = after('call arrives', own.calls - 20)
      const polled = after('poll answers', arrives.at)
      const hears = after('asked hears', polled.at)
      const said = after('asked said', hears.at)
      const done = after('events arrive', said.at, ({ types, run }) => run === row.id && types.includes('done'))
      const answers = after('call answers', done.at)
      const back = after('asker hears', answers.at - 20)
      const shim = started.find(one => one.id === hears.id && !one.over)
      if (shim.tool !== asked) throw new Error(`${shim.tool} answered`)
      if (back.answers !== i + 1) throw new Error(`the answer did not arrive: ${back.raw}`)
      const twice = started.filter(one => !one.over && one.at > polled.at && one.at < shim.at && /app-server/.test(one.args)).length
      if (twice > 1) say('wrong', `the account was read ${twice} times`)
      const checks = started.filter(one => !one.over && one.at > polled.at && one.at < shim.at).map(one => ({ after: Math.round(one.at - polled.at), ms: Math.round((started.find(end => end.over && end.id === one.id)?.at ?? NaN) - one.at), what: `${one.tool} ${one.args.slice(0, 60)}` }))
      const one = { send: arrives.at - own.calls, server: row.at - arrives.at, poll: polled.at - row.at, runner: shim.at - polled.at, program: hears.at - shim.at, there: hears.at - own.calls, end: done.at - said.at, answerServer: answers.at - done.at, asker: back.at - answers.at, back: back.at - said.at }
      if (round) found[row.way].push(one)
      if (round === 1) say(`${asker} asks ${asked} ${row.way}`, { ...Object.fromEntries(Object.entries(one).map(([key, ms]) => [key, Math.round(ms)])), checks, types: seen.filter(({ what, run }) => what === 'events arrive' && run === row.id).map(({ at, types }) => [Math.round(at - said.at), types.join('+')]) })
    })
  }
  const middle = list => { const all = list.toSorted((a, b) => a - b); return Math.round((all[Math.floor((all.length - 1) / 2)] + all[Math.ceil((all.length - 1) / 2)]) / 2) }
  for (const { asker, asked, found } of pairs) for (const way of ['fork', 'again']) {
    const all = found[way]
    if (!all.length) { say('wrong', `${asker} asks ${asked}: no ${way}`); continue }
    say(`RESULT rtt ${RTT} ${asker}->${asked} ${way} n=${all.length}`, { ...Object.fromEntries(Object.keys(all[0]).map(key => [key, middle(all.map(one => one[key]))])), thereAll: all.map(({ there }) => Math.round(there)).toSorted((a, b) => a - b), backAll: all.map(({ back }) => Math.round(back)).toSorted((a, b) => a - b) })
  }
  say('other requests to the stand-in', [...other])
} catch (error) {
  failed = error
  say('wrong', error.stack)
  say('line', line.slice(-25))
  say('shims', shims().slice(-12).map(one => ({ ...one, args: one.args.slice(0, 200) })))
  if (existsSync(runnerLog)) say('runner', readFileSync(runnerLog, 'utf8').slice(-4000))
}
for (const child of running) child.kill('SIGTERM')
await sleep(1500)
for (const child of running) if (child.exitCode === null) child.kill('SIGKILL')
await db.end().catch(() => {})
for (const stop of stops) await Promise.resolve().then(stop).catch(() => {})
process.exit(failed ? 1 : 0)
