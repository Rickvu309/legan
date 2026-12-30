import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { registerStack, stoppedBy, stopWhenIdle } from '../../../app/scripts/heavy-slot.mjs'
import { join } from 'node:path'
import { SECRETS } from '../../acceptance/local.mjs'
import { startLegan } from '../../verify/core/legan.mjs'
import { APP, home, repo, statePath, touch, viteBin } from './home.mjs'
import { sizeOf, tail } from './logs.mjs'
import { startVite } from './vite.mjs'

const say = line => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`)
const writeState = state => writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 })
const LANDING = `<!doctype html><meta charset="utf-8"><title>Legan dev</title><p>This is the local Legan of one worktree. <a href="/login">Sign in</a>.</p>`

function secrets() {
  const file = join(home, 'secrets.json')
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
  const kept = { ...SECRETS, email: randomBytes(24).toString('hex'), tokenKey: randomBytes(32).toString('base64') }
  writeFileSync(file, JSON.stringify(kept) + '\n', { mode: 0o600 })
  return kept
}

function assetsFromVite(vite) {
  return {
    async fetch(input) {
      const url = new URL(input instanceof Request ? input.url : input)
      if (!url.pathname.startsWith(APP)) return new Response(LANDING, { headers: { 'content-type': 'text/html; charset=utf-8' } })
      const path = [APP + 'login', APP + 'choose', APP + 'unsent', APP + 'oauth'].includes(url.pathname) ? url.pathname + '.html' : url.pathname
      return fetch(new URL(path + url.search, vite.origin), { headers: { accept: 'text/html' } })
    },
  }
}

let touchedAt = 0
const allowViteInline = entries => {
  if (Date.now() - touchedAt > 10_000) {
    touchedAt = Date.now()
    touch()
  }
  const csp = entries['content-security-policy']
  if (!csp) return entries
  return { ...entries, 'content-security-policy': csp.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'").replace("style-src 'self'", "style-src 'self' 'unsafe-inline'") }
}

async function main() {
  const stops = []
  let stopping = false
  const stopAll = async signal => {
    if (stopping) return
    stopping = true
    const by = signal === 'SIGTERM' && stoppedBy()
    say(`stopping on ${signal}${by ? `: ${by}` : ''}`)
    for (const stop of stops.reverse()) await Promise.resolve().then(stop).catch(error => say(`stop failed: ${error.message}`))
    say('stopped')
    process.exit(0)
  }
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => stopAll(signal))
  registerStack('node ci/dev.mjs up', { owner: Number(process.env.LEGAN_STACK_OWNER) || null })

  const vite = { origin: null, match: url => url.startsWith(APP) }
  const { pg, site, server } = await startLegan({
    work: home, stops, persistent: true, watch: true, secrets: secrets(), say,
    assets: assetsFromVite(vite), headers: allowViteInline, passThrough: vite,
  })
  say('starting Vite')
  const started = await startVite({ bin: viteBin, cwd: join(repo, 'app'), base: APP, apiOrigin: site.origin, logFile: join(home, 'vite.log'), say })
  const child = started.child
  vite.origin = started.origin
  stops.push(async () => {
    if (child.exitCode !== null) return
    const exited = once(child, 'exit')
    child.kill('SIGTERM')
    await exited
  })
  writeState({
    pid: process.pid, ready: true, startedAt: new Date().toISOString(),
    site: site.origin, server: server.url, vite: `${vite.origin}${APP}`, postgresPort: pg.port,
    children: [server.pid(), child.pid].filter(Boolean),
  })
  say(`ready at ${site.origin}`)
  stopWhenIdle(statePath, limit => {
    say(`no command or request touched the stack for ${limit}; stopping`)
    stopAll('idle')
  })
}

const serverLog = join(home, 'server.log')
const serverLogFrom = sizeOf(serverLog)

main().catch(error => {
  say(`launch failed: ${error.stack ?? error.message}`)
  const failed = /server\.log/.test(error.message) ? `${error.message}. Last lines of .legan/server.log:\n${tail(serverLog, serverLogFrom)}` : error.message
  writeState({ pid: process.pid, ready: false, failed })
  process.kill(process.pid, 'SIGTERM')
})
