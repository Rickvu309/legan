import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createWriteStream, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { freePort, SECRETS } from '../../acceptance/local.mjs'
import { startLegan } from '../../verify/core/legan.mjs'
import { APP, home, repo, statePath, viteBin } from './home.mjs'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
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
      const path = url.pathname === APP + 'login' ? APP + 'login.html' : url.pathname
      return fetch(new URL(path + url.search, vite), { headers: { accept: 'text/html' } })
    },
  }
}

const allowViteInline = entries => {
  const csp = entries['content-security-policy']
  if (!csp) return entries
  return { ...entries, 'content-security-policy': csp.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'").replace("style-src 'self'", "style-src 'self' 'unsafe-inline'") }
}

async function ready(url, child, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) {
    if (child.exitCode !== null) throw new Error(`Vite exited with ${child.exitCode}; see .legan/vite.log`)
    try {
      if ((await fetch(url, { headers: { accept: 'text/html' } })).ok) return
    } catch {}
  }
  throw new Error(`Vite did not answer ${url}`)
}

async function main() {
  const stops = []
  let stopping = false
  const stopAll = async signal => {
    if (stopping) return
    stopping = true
    say(`stopping on ${signal}`)
    for (const stop of stops.reverse()) await Promise.resolve().then(stop).catch(error => say(`stop failed: ${error.message}`))
    say('stopped')
    process.exit(0)
  }
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => stopAll(signal))

  const vitePort = await freePort()
  const vite = `http://127.0.0.1:${vitePort}`
  const { pg, site, server } = await startLegan({
    work: home, stops, persistent: true, watch: true, secrets: secrets(), say,
    assets: assetsFromVite(vite), headers: allowViteInline, passThrough: { origin: vite, match: url => url.startsWith(APP) },
  })
  say('starting Vite')
  const log = createWriteStream(join(home, 'vite.log'), { flags: 'a' })
  const child = spawn(process.execPath, [viteBin, '--mode', 'product', '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort', '--clearScreen', 'false'], {
    cwd: join(repo, 'app'), env: { ...process.env, LEGAN_API: site.origin }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.pipe(log, { end: false })
  child.stderr.pipe(log, { end: false })
  stops.push(async () => {
    if (child.exitCode !== null) return
    const exited = once(child, 'exit')
    child.kill('SIGTERM')
    await exited
  })
  await ready(`${vite}${APP}`, child, 60_000)
  writeState({
    pid: process.pid, ready: true, startedAt: new Date().toISOString(),
    site: site.origin, server: server.url, vite: `${vite}${APP}`, postgresPort: pg.port,
    children: [server.pid(), child.pid].filter(Boolean),
  })
  say(`ready at ${site.origin}`)
}

main().catch(error => {
  say(`launch failed: ${error.stack ?? error.message}`)
  writeState({ pid: process.pid, ready: false, failed: error.message })
  process.kill(process.pid, 'SIGTERM')
})
