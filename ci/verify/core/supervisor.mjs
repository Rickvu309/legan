import { spawn, spawnSync } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, createWriteStream } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { Readable } from 'node:stream'
import { agentCalls, agentCommand, freePort, mailbox, SECRETS, serverProcess, startPostgres, startTelegram } from '../../acceptance/local.mjs'
import { head, repo, scratchDir, scratchRoot, statePath, evidenceDir } from './runs.mjs'

const [run, optionsJson] = process.argv.slice(2)
const options = JSON.parse(optionsJson)
const work = scratchDir(run)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain', '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json', '.sh': 'text/plain; charset=utf-8', '.ps1': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8' }
const say = line => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`)
const writeState = state => writeFileSync(statePath(run), JSON.stringify(state, null, 2) + '\n', { mode: 0o600 })

async function withBuildLock(fn) {
  const lock = join(scratchRoot, '.site-build-lock')
  for (let tries = 0; ; tries++) {
    try {
      mkdirSync(lock)
      break
    } catch {
      if (tries > 600) throw new Error(`another launch holds ${lock}; remove it if no launch is running`)
      await sleep(500)
    }
  }
  try {
    return await fn()
  } finally {
    rmSync(lock, { recursive: true, force: true })
  }
}

async function buildSite() {
  const dist = join(work, 'dist')
  await withBuildLock(async () => {
    if (options.build) {
      say('building the site and the app from this checkout')
      const built = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: join(repo, 'site'), encoding: 'utf8' })
      if (built.status !== 0) throw new Error(`site build failed: ${(built.stderr || built.stdout).trim().split('\n').slice(-3).join(' / ')}`)
    }
    if (!existsSync(join(repo, 'site/dist/assets/app/index.html'))) throw new Error('site/dist has no app build; launch without --no-build')
    cpSync(join(repo, 'site/dist'), dist, { recursive: true })
  })
  return dist
}

function assetsFrom(dist) {
  return {
    async fetch(input) {
      const path = decodeURIComponent(new URL(input instanceof Request ? input.url : input).pathname)
      const candidates = path.endsWith('/') ? [path + 'index.html'] : [path, path + '.html']
      for (const candidate of candidates) {
        const file = join(dist, normalize(candidate))
        if (file.startsWith(dist) && existsSync(file) && extname(file)) {
          return new Response(readFileSync(file), { headers: { 'content-type': TYPES[extname(file)] || 'application/octet-stream' } })
        }
      }
      return new Response(readFileSync(join(dist, '404.html')), { status: 404, headers: { 'content-type': TYPES['.html'] } })
    },
  }
}

async function startSite(dist, port, backend) {
  const { default: worker } = await import('../../../site/worker/index.js')
  const env = { ASSETS: assetsFrom(dist), BACKEND_ORIGIN: backend, EDGE_SECRET: '' }
  const server = createServer(async (req, res) => {
    try {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks)
      const request = new Request(new URL(req.url, `http://${req.headers.host}`), { method: req.method, headers: req.headers, body })
      const response = await worker.fetch(request, env)
      res.writeHead(response.status, Object.fromEntries(response.headers))
      if (response.body) Readable.fromWeb(response.body).pipe(res)
      else res.end()
    } catch (error) {
      res.writeHead(502, { 'content-type': 'text/plain' })
      res.end(`local site failed: ${error.message}`)
    }
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  return { origin: `http://localhost:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) }
}

const sha = bytes => createHash('sha256').update(bytes).digest('hex')

function eml({ from, to, subject, text, attachment }) {
  const domain = from.split('@')[1]
  const boundary = `vl-${randomBytes(6).toString('hex')}`
  const head = [
    'Authentication-Results: mx.cloudflare.net;',
    ` dkim=pass header.d=${domain} header.s=s1 header.b=vl;`,
    ` spf=pass (mx.cloudflare.net: domain of ${from} designates 192.0.2.10 as permitted sender) smtp.mailfrom=${from};`,
    ` dmarc=pass header.from=${domain} policy.dmarc=reject`,
    `From: Verify Owner <${from}>`,
    `To: ${to}`,
    `Subject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <vl.${randomBytes(6).toString('hex')}@${domain}>`,
    'MIME-Version: 1.0',
  ]
  const wrap = bytes => Buffer.from(bytes).toString('base64').replace(/.{76}/g, '$&\r\n')
  const body = wrap(Buffer.from(text, 'utf8'))
  if (!attachment) return Buffer.from([...head, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', body, ''].join('\r\n'))
  return Buffer.from([
    ...head, `Content-Type: multipart/mixed; boundary="${boundary}"`, '',
    `--${boundary}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', body,
    `--${boundary}`, `Content-Type: ${attachment.type}; name="${attachment.name}"`, `Content-Disposition: attachment; filename="${attachment.name}"`, 'Content-Transfer-Encoding: base64', '', wrap(Buffer.from(attachment.base64, 'base64')),
    `--${boundary}--`, '',
  ].join('\r\n'))
}

function postEmail(serverUrl, raw, { from, to }) {
  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = createHmac('sha256', SECRETS.email).update(`v1\n${timestamp}\n${from}\n${to}\n${raw.byteLength}\n${sha(raw)}`).digest('hex')
  return fetch(`${serverUrl}/api/channels/email/inbound`, {
    method: 'POST',
    headers: {
      'content-type': 'message/rfc822', 'x-legan-envelope-from': from, 'x-legan-envelope-to': to,
      'x-legan-raw-size': String(raw.byteLength), 'x-legan-timestamp': timestamp, 'x-legan-signature': `v1=${signature}`,
    },
    body: raw,
  })
}

const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_PID|CLAUDE_AGENT_SDK_|CLAUDE_EFFORT|LEGAN_|ACCEPTANCE_)/.test(key)))

async function main() {
  const stops = []
  const runners = []
  let stopping = false
  const stopAll = async signal => {
    if (stopping) return
    stopping = true
    say(`stopping on ${signal}`)
    for (const child of runners) if (child.exitCode === null) child.kill('SIGTERM')
    for (const call of agentCalls(join(work, 'agent-calls.jsonl'))) {
      try {
        process.kill(call.pid, 'SIGKILL')
      } catch {}
    }
    await sleep(300)
    for (const child of runners) if (child.exitCode === null) child.kill('SIGKILL')
    for (const stop of stops.reverse()) await Promise.resolve().then(stop).catch(error => say(`stop failed: ${error.message}`))
    say('stopped')
    process.exit(0)
  }
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => stopAll(signal))

  const dist = await buildSite()
  const pg = await startPostgres(work)
  stops.push(() => pg.stop())
  const telegram = await startTelegram()
  stops.push(() => telegram.stop())
  const serverPort = await freePort()
  const sitePort = options.port ?? await freePort()
  const site = await startSite(dist, sitePort, `http://127.0.0.1:${serverPort}`)
  stops.push(() => site.close())
  const server = serverProcess({ work, databaseUrl: pg.url, port: serverPort, origin: site.origin, telegramUrl: telegram.url })
  stops.unshift(() => server.stop())
  say('starting the server and running migrations')
  await server.start()
  const mail = mailbox(server.mailLog)
  const agent = agentCommand(work, options.claude ?? '')
  const telegramUser = 700_000_000 + Math.floor(Math.random() * 1_000_000)
  let updateId = 880_000

  const runnerCli = (args, logName) => {
    const log = createWriteStream(join(work, logName), { flags: 'a' })
    const child = spawn(process.execPath, [join(repo, 'runner/cli.mjs'), ...args], {
      env: { ...cleanEnv(), LEGAN_HOME: join(work, 'runner-home'), LEGAN_CLAUDE: agent.path, LEGAN_CODEX: join(work, 'no-codex'), ACCEPTANCE_AGENT_CALLS: agent.calls, ACCEPTANCE_REAL_CLAUDE: options.claude ?? '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout.pipe(log, { end: false })
    child.stderr.pipe(log, { end: false })
    runners.push(child)
    return child
  }

  const routes = {
    'GET /health': async () => ({ ok: true, runners: runners.filter(c => c.exitCode === null).map(c => c.pid) }),
    'GET /mail': async () => mail.all().map(m => ({ at: m.at, to: m.body.to, subject: m.body.subject, key: m.key })),
    'POST /mail/code': async ({ to }) => {
      for (let tries = 0; tries < 60; tries++) {
        const code = mail.to(to).map(m => /\b(\d{6})\b/.exec(m.body.text ?? '')?.[1]).filter(Boolean).at(-1)
        if (code) return { code }
        await sleep(250)
      }
      return { error: `no sign-in mail reached ${to}` }
    },
    'POST /runner': async ({ code, name }) => {
      const paired = runnerCli(['pair', code, '--server', site.origin, '--name', name || 'Verify computer'], 'runner-pair.log')
      const [exit] = await once(paired, 'exit')
      if (exit !== 0) return { error: `runner pair exited ${exit}; see runner-pair.log in the scratch folder` }
      const started = runnerCli(['start'], 'runner.log')
      return { paired: true, pid: started.pid }
    },
    'POST /server/restart': async ({ downMs = 3000 }) => {
      let t = Date.now()
      const exitCode = await server.stop('SIGTERM')
      const stopMs = Date.now() - t
      await sleep(Math.min(Number(downMs) || 0, 30_000))
      t = Date.now()
      await server.start()
      return { exitCode, stopMs, startMs: Date.now() - t }
    },
    'POST /runner/stop': async () => {
      const live = runners.filter(c => c.exitCode === null)
      for (const child of live) child.kill('SIGTERM')
      return { stopped: live.length }
    },
    'GET /telegram': async () => ({ bot: SECRETS.botName, user: telegramUser, sent: telegram.calls.filter(c => c.method.startsWith('send')).map(c => ({ at: new Date(c.at).toISOString(), method: c.method, chat: c.body.chat_id, text: String(c.body.text ?? c.body.caption ?? c.body.filename ?? '').slice(0, 200) })) }),
    'POST /telegram/token': async () => ({ token: SECRETS.botToken }),
    'POST /telegram/say': async ({ text }) => {
      const hook = telegram.webhooks.get(SECRETS.botToken)
      if (!hook) return { error: 'no bot is connected yet; connect it in Settings first' }
      const update = { update_id: ++updateId, message: { message_id: updateId, date: Math.floor(Date.now() / 1000), from: { id: telegramUser, is_bot: false, first_name: 'Verify', username: 'verify_owner' }, chat: { id: telegramUser, type: 'private' }, text } }
      const res = await fetch(`${server.url}${new URL(hook.url).pathname}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': hook.secret }, body: JSON.stringify(update) })
      return { status: res.status, body: await res.json().catch(() => null) }
    },
    'POST /email': async ({ from, to = 'task@in.legan.app', subject, text, attachment }) => {
      const res = await postEmail(server.url, eml({ from, to, subject, text, attachment }), { from, to })
      return { status: res.status, body: await res.json().catch(() => null) }
    },
  }
  const control = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const route = routes[`${req.method} ${new URL(req.url, 'http://x').pathname}`]
    const answer = route ? await route(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}).catch(error => ({ error: error.message })) : { error: 'no such control route' }
    res.writeHead(answer.error ? 400 : 200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(answer))
  })
  control.listen(0, '127.0.0.1')
  await once(control, 'listening')
  stops.push(() => new Promise(resolve => control.close(resolve)))

  writeState({
    run, repo, commit: head(), pid: process.pid, ready: true, startedAt: new Date().toISOString(),
    site: site.origin, server: server.url, control: `http://127.0.0.1:${control.address().port}`,
    agent: options.claude ? 'claude' : 'stand-in', evidence: evidenceDir(run), scratch: work,
  })
  say(`ready at ${site.origin}`)
}

main().catch(error => {
  say(`launch failed: ${error.stack ?? error.message}`)
  writeState({ run, repo, pid: process.pid, ready: false, failed: error.message, scratch: work, evidence: evidenceDir(run) })
  process.kill(process.pid, 'SIGTERM')
})
