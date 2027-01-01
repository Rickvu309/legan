import { spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { endAll } from './open.mjs'
import { PLACE } from './service.mjs'
import { output, putClaude, putCodex, until, withoutOwn } from './shared.mjs'
import { openWire } from './wire.mjs'

export const VERSION = '0.1.18'
const PORTS = { here: 3901, there: 3902 }

async function openPage(origin, code) {
  const post = async (path, body, headers) => {
    const res = await fetch(origin + path, { method: 'POST', signal: AbortSignal.timeout(30_000), headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
    if (!res.ok) throw new Error(`${path} answered ${res.status}: ${(await res.text()).slice(0, 500)}`)
    return res
  }
  const signedIn = await post('/api/auth/browser-session', { credential: code })
  const cookie = signedIn.headers.getSetCookie().map(one => one.split(';')[0]).filter(one => !one.endsWith('=')).join('; ')
  const { ticket } = await (await post('/api/auth/websocket-ticket', {}, { cookie })).json()
  const socket = new WebSocket(`${origin.replace('http', 'ws')}/ws?orchestrationProtocol=2&wsTicket=${encodeURIComponent(ticket)}`)
  const open = new Map()
  const streams = new Map()
  const fail = why => { for (const { reject } of open.values()) reject(new Error(why)) }
  socket.onclose = ({ code: number, reason }) => fail(`T3 closed the page's connection: ${number} ${reason}`)
  socket.onmessage = ({ data }) => {
    for (const one of [JSON.parse(data)].flat()) {
      if (one._tag === 'Defect') fail(JSON.stringify(one).slice(0, 1500))
      if (one._tag === 'Chunk') {
        socket.send(JSON.stringify({ _tag: 'Ack', requestId: one.requestId }))
        streams.get(one.requestId)?.(one.values)
      }
      if (one._tag !== 'Exit') continue
      const { resolve, reject } = open.get(one.requestId) ?? {}
      open.delete(one.requestId)
      if (one.exit._tag === 'Success') resolve?.(one.exit.value)
      else reject?.(new Error(JSON.stringify(one.exit).slice(0, 1500)))
    }
  }
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = () => reject(new Error('T3 did not open the connection of the page'))
  })
  let count = 0
  const ask = (tag, payload) => new Promise((resolve, reject) => {
    const id = String(++count)
    open.set(id, { resolve, reject })
    socket.send(JSON.stringify({ _tag: 'Request', id, tag, payload, headers: [] }))
    setTimeout(() => { if (open.delete(id)) reject(new Error(`${tag}: no answer in 60 seconds`)) }, 60_000).unref()
  })
  const shown = (threadId, words) => new Promise((resolve, reject) => {
    const id = String(++count)
    const over = () => { streams.delete(id); open.delete(id); socket.send(JSON.stringify({ _tag: 'Interrupt', requestId: id })) }
    streams.set(id, values => { if (JSON.stringify(values).includes(words)) { over(); resolve(Date.now()) } })
    open.set(id, { resolve: () => reject(new Error('T3 ended the stream of the chat')), reject })
    socket.send(JSON.stringify({ _tag: 'Request', id, tag: 'orchestration.subscribeThread', payload: { threadId }, headers: [] }))
  })
  return { ask, shown }
}

export async function openT3({ work, real, codex = null, service, stops, out }) {
  const at = join(work, 't3')
  const newest = (await output('npm', ['view', 't3', 'version'])).trim()
  if (newest !== VERSION) console.log(`The newest T3 Code is ${newest}. The other rows used ${VERSION}, and so does this one.`)
  mkdirSync(at, { recursive: true })
  await output('npm', ['install', '--prefix', at, '--ignore-scripts', '--no-audit', '--no-fund', `t3@${VERSION}`])
  const { packages } = JSON.parse(readFileSync(join(at, 'package-lock.json'), 'utf8'))
  console.log(`T3 packages with install scripts, not run: ${Object.entries(packages).filter(([, one]) => one.hasInstallScript).map(([name, one]) => `${name.replace('node_modules/', '')}@${one.version}`).join(', ') || 'none'}`)
  const program = join(at, 'node_modules/.bin/t3')
  const side = {}
  for (const [place, port] of Object.entries(PORTS)) {
    const home = join(at, place)
    const base = join(home, '.t3')
    const project = join(home, 'shop')
    mkdirSync(join(base, 'userdata'), { recursive: true })
    mkdirSync(project, { recursive: true })
    putClaude(join(home, 'bin'), { real, service, email: 'person@compare.test' })
    if (codex) await putCodex(home, { real: codex, service, auth: JSON.stringify({ OPENAI_API_KEY: 'made-up' }) })
    const env = { ...withoutOwn(), HOME: home, PATH: `${join(home, 'bin')}:${process.env.PATH}`, T3CODE_TELEMETRY_ENABLED: 'false' }
    const t3 = (...args) => output(program, args, { env, cwd: project })
    writeFileSync(join(project, 'README.md'), '# Shop\n')
    for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'], ['-c', 'user.name=Person', '-c', 'user.email=person@compare.test', 'commit', '-qm', 'Start']]) await output('git', args, { cwd: project, env })
    const log = openSync(join(out, `t3-${place}.txt`), 'a')
    const turnOn = () => {
      const child = spawn(program, ['serve', '--host', '127.0.0.1', '--port', String(port), '--base-dir', base], { env, cwd: project, stdio: ['ignore', log, log], detached: true })
      stops.push(() => child.kill('SIGTERM'))
    }
    turnOn()
    await until(() => fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) }).then(res => res.status < 500, () => false), `T3 on ${port}`)
    await t3('environment', 'name', place === 'here' ? 'First computer' : PLACE, '--base-dir', base)
    console.log((await t3('project', 'add', project, '--base-dir', base)).trim())
    side[place] = { base, t3, port, home, turnOn }
  }
  const host = 'fd7a:115c:a1e0::1053'
  await output('sudo', ['ip', '-6', 'address', 'add', `${host}/128`, 'dev', 'lo'])
  const wire = await openWire({ name: 'link', to: PORTS.there, opening: 1, stops, host })
  const pairing = JSON.parse(await side.there.t3('auth', 'pairing', 'create', '--json', '--base-dir', side.there.base))
  console.log((await side.here.t3('environment', 'link', `http://[${host}]:${wire.port}`, '--pairing-code', pairing.credential, '--access', 'full-access', '--base-dir', side.here.base)).trim())
  for (const one of Object.values(side)) {
    const origin = `http://127.0.0.1:${one.port}`
    const ask = async (path, body, form = false) => {
      const res = await fetch(origin + path, { method: 'POST', signal: AbortSignal.timeout(30_000), headers: { 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json' }, body: form ? new URLSearchParams(body).toString() : JSON.stringify(body) })
      if (!res.ok) throw new Error(`${path} answered ${res.status}: ${(await res.text()).slice(0, 500)}`)
      return res.json()
    }
    const verifier = randomBytes(32).toString('base64url')
    const redirect = 'http://127.0.0.1/done'
    const { client_id: client } = await ask('/oauth/mcp/register', { client_name: 'compare', redirect_uris: [redirect] })
    const authorization = { response_type: 'code', client_id: client, redirect_uri: redirect, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource: `${origin}/mcp` }
    const { credential } = JSON.parse(await one.t3('auth', 'pairing', 'create', '--json', '--base-dir', one.base))
    const { redirectTo } = await ask('/oauth/mcp/decision', { authorization, decision: { _tag: 'pairing-code', access: 'full-access', code: credential } })
    const { access_token: token } = await ask('/oauth/mcp/token', { grant_type: 'authorization_code', code: new URL(redirectTo).searchParams.get('code'), client_id: client, redirect_uri: redirect, code_verifier: verifier, resource: `${origin}/mcp` }, true)
    let session = null
    const post = async message => {
      const res = await fetch(`${origin}/mcp`, { method: 'POST', signal: AbortSignal.timeout(60_000), headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(session && { 'mcp-session-id': session }) }, body: JSON.stringify({ jsonrpc: '2.0', ...message }) })
      session = res.headers.get('mcp-session-id') ?? session
      const text = await res.text()
      if (!res.ok) throw new Error(`T3 answered ${res.status}: ${text.slice(0, 500)}`)
      return text.split('\n').map(line => line.replace(/^data: ?/, '')).map(line => { try { return JSON.parse(line) } catch { return null } }).flat().find(value => value?.id === message.id)
    }
    await post({ id: randomUUID(), method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'compare', version: '1' } } })
    await post({ method: 'notifications/initialized' })
    one.use = async (name, input) => {
      const { result, error } = await post({ id: randomUUID(), method: 'tools/call', params: { name, arguments: input } })
      if (error || result.isError) throw new Error(`${name}: ${JSON.stringify(error ?? result.content).slice(0, 1500)}`)
      return result.structuredContent ?? JSON.parse(result.content[0].text)
    }
    const { credential: code } = JSON.parse(await one.t3('auth', 'pairing', 'create', '--json', '--base-dir', one.base))
    one.page = await openPage(origin, code)
    const projects = JSON.stringify(await one.use('t3_project_list', {}))
    one.projectId = /"(?:projectId|id)":"([^"]+)"/.exec(projects)[1]
  }
  return {
    root: join(side.here.home, 'shop'),
    place: work,
    wires: [wire],
    turnOff() {
      wire.isDead = true
      return endAll(side.there.home)
    },
    turnOn() {
      wire.cut()
      wire.isDead = false
      side.there.turnOn()
    },
    async isOff() {
      const { links } = await side.here.use('t3_environment_links', {})
      return links.every(({ status }) => status !== 'reachable')
    },
    async start(message, place, words = null, agent = 'claude') {
      const { use, page, projectId } = side[place]
      const began = Date.now()
      const { threadId } = await page.ask('orchestration.launchThread', { commandId: randomUUID(), projectId, title: message.slice(0, 80), initialMessage: { text: message, attachments: [] }, runtimeMode: 'full-access', interactionMode: 'default', modelSelection: agent === 'codex' ? { instanceId: 'codex', model: process.env.CODEX_MODEL } : { instanceId: 'claudeAgent', model: 'claude-sonnet-5-5' }, workspaceStrategy: { type: 'root' } })
      const shown = words && page.shown(threadId, words)
      shown?.catch(() => {})
      return {
        began,
        shown,
        async page() {
          const raw = await page.ask('orchestration.getThreadProjection', { threadId, fields: ['runs', 'turnItems', 'subagents', 'messages'], acceptPrunedOffWindowMessages: true })
          const items = raw.turnItems.filter(({ type }) => type === 'subagent')
          const active = items.filter(({ status }) => ['pending', 'running', 'waiting'].includes(status))
          const count = new Set(active.map(({ id, remoteChild }) => remoteChild ? `${remoteChild.environmentId}:${remoteChild.threadId}` : id)).size
          return { chat: raw.runs.at(-1)?.status, line: count ? `Waiting on ${count === 1 ? 'a subagent' : `${count} subagents`}` : '', parts: items.map(({ title, status }) => `${title}: ${status}`), raw }
        },
        stop: () => page.ask('orchestration.dispatchCommand', { type: 'thread.stop', commandId: randomUUID(), threadId }),
        more: text => use('t3_thread_send', { threadId, message: text }),
        async isDone() {
          const { status, timedOut } = await use('t3_thread_wait', { threadId, timeoutMs: 20_000 })
          if (['failed', 'cancelled', 'interrupted'].includes(status)) throw new Error(`T3: ${status}`)
          return !timedOut
        },
      }
    },
  }
}
