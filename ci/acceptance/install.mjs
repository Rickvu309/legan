import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { Readable } from 'node:stream'
import { buildInstall } from '../../runner/install/build.mjs'
import { baseEnv, eventually, run, runnerPid, serviceState } from '../../runner/install/check.mjs'
import { fakeClaude } from '../../runner/test/fake-agents.mjs'
import { onlyInCi } from '../../runner/test/real-processes.mjs'
import { freePort, mailbox, serverProcess, startPostgres, startTelegram } from './local.mjs'

onlyInCi('The install check with a server')

const TYPES = { '.sh': 'text/plain; charset=utf-8', '.json': 'application/json', '.mjs': 'text/javascript' }

function site(dist, backend) {
  const root = realpathSync(dist)
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname
    if (path.startsWith('/api/')) {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const headers = { ...req.headers }
      delete headers.host
      const answer = await fetch(backend + req.url, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined, signal: AbortSignal.timeout(60_000) })
      res.writeHead(answer.status, Object.fromEntries(answer.headers))
      if (answer.body) Readable.fromWeb(answer.body).pipe(res)
      else res.end()
      return
    }
    const file = join(root, path)
    if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404)
      return res.end()
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    res.end(readFileSync(file))
  })
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); return new Promise(done => server.close(done)) } })))
}

const work = mkdtempSync(join(tmpdir(), 'legan-install-real-'))
const home = join(work, 'home')
const legan = join(home, '.legan')
mkdirSync(join(home, '.local/bin'), { recursive: true })
fakeClaude(join(home, '.local/bin'))
const { version } = buildInstall(join(work, 'dist'))
const cleanup = []
const steps = []
const step = async (name, body) => {
  console.log(`\n▶ ${name}`)
  await body()
  steps.push(name)
  console.log(`✔ ${name}`)
}

try {
  const pg = await startPostgres(work)
  cleanup.push(() => pg.stop())
  const telegram = await startTelegram()
  cleanup.push(() => telegram.stop())
  const port = await freePort()
  const front = await site(join(work, 'dist'), `http://127.0.0.1:${port}`)
  cleanup.push(() => front.close())
  const origin = front.url
  const server = serverProcess({ work, databaseUrl: pg.url, port, origin, telegramUrl: telegram.url })
  cleanup.unshift(() => server.stop())
  await server.start()
  const mail = mailbox(server.mailLog)
  let cookie = ''
  const browser = async (method, path, body) => {
    const res = await fetch(`${origin}/api${path}`, {
      method,
      headers: { origin, ...(cookie && { cookie }), ...(method !== 'GET' && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    })
    for (const c of res.headers.getSetCookie()) if (c.startsWith('__Host-legan_session=')) cookie = c.split(';')[0]
    return res
  }
  const env = baseEnv(home)
  let command
  let machineId

  await step('sign in and ask the real server for the command to copy', async () => {
    const email = `install-${Date.now()}@acceptance-shop.vn`
    assert.equal((await browser('POST', '/auth/start', { email })).status, 204)
    let code
    await eventually(() => (code = mail.to(email).map(m => /\b(\d{6})\b/.exec(m.body.text ?? '')?.[1]).find(Boolean)), 'the sign-in mail', 15_000)
    assert.equal((await browser('POST', '/auth/verify', { email, code })).status, 200)
    const pairing = await (await browser('POST', '/machines/pairing', {})).json()
    assert.ok(pairing.code, JSON.stringify(pairing))
    assert.match(pairing.code, /^[2-9A-HJKMNP-Z]{8}$/)
    command = pairing.commands.unix
    assert.equal(command, `curl -fsSL ${origin}/install.sh | LEGAN_SERVER=${origin} LEGAN_CODE=${pairing.code} bash`)
    console.log(`    command: ${command.replace(pairing.code, '<code>')}`)
  })

  await step('paste the command: it installs, links and shows the computer online with its runner version', async () => {
    const started = Date.now()
    const result = await run('bash', ['-c', command], env)
    console.log(`    took ${((Date.now() - started) / 1000).toFixed(1)}s`)
    assert.equal(result.status, 0, result.output)
    assert.match(result.output, /Connected to Legan as “.+”\./)
    assert.match(result.output, /Claude Code: ready/)
    machineId = JSON.parse(readFileSync(join(legan, 'runner.json'), 'utf8')).machineId
    let computer
    await eventually(async () => {
      computer = (await (await browser('GET', '/machines')).json()).computers.find(c => c.id === machineId)
      return computer?.status === 'online'
    }, 'the computer online in Legan')
    assert.equal(computer.runnerVersion, version)
    assert.equal(computer.updateAvailable, false)
    assert.deepEqual(computer.agents.map(a => [a.id, a.problem ?? null]), [['claude', null]])
    console.log(`    computer: ${computer.name}, ${computer.os}, runner ${computer.runnerVersion}, service ${serviceState(home)}`)
  })

  await step('the same command again is refused with a plain sentence, and the link stays', async () => {
    const result = await run('bash', ['-c', command], env)
    assert.equal(result.status, 1)
    assert.match(result.output, /This command has expired or was used already\. Copy a fresh command from Legan/)
    await eventually(() => runnerPid(legan), 'the service back up')
  })

  await step('removing the computer in Legan stops the runner for good', async () => {
    assert.equal((await browser('DELETE', `/machines/${machineId}`)).status, 204)
    await eventually(() => !runnerPid(legan) && existsSync(join(legan, 'disconnected')), 'the runner to stop')
    await new Promise(ok => setTimeout(ok, 8000))
    assert.equal(runnerPid(legan), null)
    assert.match(readFileSync(join(legan, 'runner.log'), 'utf8'), /was disconnected in Legan/)
  })

  await step('a fresh command links it again, and uninstall then removes it from the computer and from Legan', async () => {
    const pairing = await (await browser('POST', '/machines/pairing', {})).json()
    const relinked = await run('bash', ['-c', pairing.commands.unix], env)
    assert.equal(relinked.status, 0, relinked.output)
    const next = JSON.parse(readFileSync(join(legan, 'runner.json'), 'utf8')).machineId
    await eventually(async () => (await (await browser('GET', '/machines')).json()).computers.some(c => c.id === next && c.status === 'online'), 'the relinked computer online')
    const removed = await run('bash', [join(legan, 'bin/legan'), 'uninstall'], env)
    assert.equal(removed.status, 0, removed.output)
    assert.match(removed.output, /Legan no longer lists this computer/)
    assert.deepEqual((await (await browser('GET', '/machines')).json()).computers, [])
    assert.equal(existsSync(legan) ? readdirSync(legan).join(',') : '', '')
  })

  console.log(`\nAll ${steps.length} steps passed against the real server.`)
} finally {
  if (existsSync(join(legan, 'bin/legan'))) await run('bash', [join(legan, 'bin/legan'), 'uninstall'], baseEnv(home))
  for (const close of cleanup) await Promise.resolve().then(close).catch(() => {})
  rmSync(work, { recursive: true, force: true })
}
