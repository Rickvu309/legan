import { spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLACE } from './service.mjs'
import { output, putClaude, until, withoutOwn } from './shared.mjs'

export const VERSION = '0.1.18'
const PORTS = { here: 3901, there: 3902 }

export async function openT3({ work, real, service, stops, out }) {
  const at = join(work, 't3')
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
    const env = { ...withoutOwn(), HOME: home, PATH: `${join(home, 'bin')}:${process.env.PATH}`, T3CODE_TELEMETRY_ENABLED: 'false' }
    const t3 = (...args) => output(program, args, { env, cwd: project })
    writeFileSync(join(project, 'README.md'), '# Shop\n')
    for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'], ['-c', 'user.name=Person', '-c', 'user.email=person@compare.test', 'commit', '-qm', 'Start']]) await output('git', args, { cwd: project, env })
    const log = openSync(join(out, `t3-${place}.txt`), 'a')
    const child = spawn(program, ['serve', '--host', '127.0.0.1', '--port', String(port), '--base-dir', base], { env, cwd: project, stdio: ['ignore', log, log] })
    stops.push(() => child.kill('SIGTERM'))
    await until(() => fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) }).then(res => res.status < 500, () => false), `T3 on ${port}`)
    await t3('environment', 'name', place === 'here' ? 'First computer' : PLACE, '--base-dir', base)
    console.log((await t3('project', 'add', project, '--base-dir', base)).trim())
    side[place] = { base, t3, port }
  }
  const pairing = JSON.parse(await side.there.t3('auth', 'pairing', 'create', '--json', '--base-dir', side.there.base))
  console.log((await side.here.t3('environment', 'link', `http://127.0.0.1:${PORTS.there}`, '--pairing-code', pairing.credential, '--access', 'full-access', '--base-dir', side.here.base)).trim())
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
    const projects = JSON.stringify(await one.use('t3_project_list', {}))
    one.projectId = /"(?:projectId|id)":"([^"]+)"/.exec(projects)[1]
  }
  return {
    async start(message, place) {
      const { use, projectId } = side[place]
      const began = Date.now()
      const { threadId, runId } = await use('t3_thread_launch', { projectId, title: message.slice(0, 80), message, runtimeMode: 'full-access', modelSelection: { instanceId: 'claudeAgent', model: 'claude-sonnet-5-5' }, workspaceStrategy: { type: 'root' } })
      return {
        began,
        async isDone() {
          const { status, timedOut } = await use('t3_thread_wait', { threadId, ...(runId && { runId }), timeoutMs: 20_000 })
          if (['failed', 'cancelled', 'interrupted'].includes(status)) throw new Error(`T3: ${status}`)
          return !timedOut
        },
      }
    },
  }
}
