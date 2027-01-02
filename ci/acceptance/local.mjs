import { spawn } from 'node:child_process'
import { randomBytes, randomInt } from 'node:crypto'
import { once } from 'node:events'
import { createWriteStream, existsSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { readCalls } from '../verify/core/call-log.mjs'

const root = resolve(import.meta.dirname, '../..')
const serverDir = join(root, 'server')

const PORTS = { from: 20_000, to: 32_767 }
const given = new Set()

const isFree = port => new Promise(ok => {
  const probe = createNetServer()
  probe.once('error', () => ok(false))
  probe.listen(port, '127.0.0.1', () => probe.close(() => ok(true)))
})

export async function freePort(pick = () => randomInt(PORTS.from, PORTS.to + 1)) {
  for (let tries = 0; tries < 200; tries++) {
    const port = pick()
    if (given.has(port)) continue
    given.add(port)
    if (await isFree(port)) return port
  }
  throw new Error(`no free port between ${PORTS.from} and ${PORTS.to}`)
}

export async function startPostgres(work, { persistent = false } = {}) {
  const require = createRequire(join(serverDir, 'package.json'))
  const { default: EmbeddedPostgres } = await import(require.resolve('embedded-postgres'))
  const port = await freePort()
  const databaseDir = join(work, 'pg')
  const postgresFlags = persistent ? [] : [
    '-c', 'fsync=off',
    '-c', 'synchronous_commit=off',
    '-c', 'full_page_writes=off',
  ]
  const pg = new EmbeddedPostgres({ databaseDir, port, user: 'legan', password: 'legan', persistent, postgresFlags, onLog: () => {}, onError: () => {} })
  const fresh = !persistent || !existsSync(join(databaseDir, 'PG_VERSION'))
  if (fresh) await pg.initialise()
  await pg.start()
  if (fresh) await pg.createDatabase('legan')
  return { url: `postgres://legan:legan@127.0.0.1:${port}/legan`, port, stop: () => pg.stop() }
}

export async function startTelegram() {
  const calls = []
  const webhooks = new Map()
  let messageId = 50_000
  const server = createServer(async (req, res) => {
    const parts = []
    for await (const part of req) parts.push(part)
    const raw = Buffer.concat(parts)
    const path = req.url ?? ''
    if (path.startsWith('/file/')) {
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      res.end(Buffer.from('telegram file bytes'))
      return
    }
    const method = path.split('/').at(-1) ?? ''
    const token = /^\/bot([^/]+)\//.exec(path)?.[1] ?? ''
    const type = req.headers['content-type'] ?? ''
    let body = {}
    if (type.includes('json')) body = JSON.parse(raw.toString('utf8'))
    else {
      const text = raw.toString('latin1')
      body = {
        chat_id: Number(/name="chat_id"\r\n\r\n(-?\d+)/.exec(text)?.[1]),
        filename: Buffer.from(/filename="([^"]*)"/.exec(text)?.[1] ?? '', 'latin1').toString('utf8'),
        bytes: raw.byteLength,
        reply_to: Number(/name="reply_parameters"\r\n\r\n\{"message_id":(\d+)/.exec(text)?.[1]) || null,
      }
    }
    let result = { message_id: ++messageId, chat: { id: body.chat_id } }
    if (method === 'getFile') result = { file_id: body.file_id, file_path: 'documents/file_1.txt', file_size: 19 }
    if (method === 'getMe') result = { id: Number(token.split(':')[0]), is_bot: true, first_name: 'Acceptance', username: SECRETS.botName }
    if (method === 'setWebhook') {
      webhooks.set(token, { url: body.url, secret: body.secret_token, allowed: body.allowed_updates })
      result = true
    }
    if (method === 'deleteWebhook') {
      webhooks.delete(token)
      result = true
    }
    calls.push({ method, body: method === 'setWebhook' ? { url: body.url, allowed_updates: body.allowed_updates } : body, result, at: Date.now() })
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, result }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    calls,
    webhooks,
    stop: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}

export const SECRETS = {
  email: randomBytes(24).toString('hex'),
  botToken: `7${randomBytes(4).readUInt32BE() % 1_000_000_000}:${randomBytes(27).toString('base64url')}`,
  tokenKey: randomBytes(32).toString('base64'),
  edge: randomBytes(24).toString('hex'),
  botName: 'LeganAcceptanceBot',
}

export function serverProcess({ root: codeRoot = root, work, databaseUrl, port, origin, telegramUrl, watch = false, secrets = SECRETS, env: more = {} }) {
  const mailLog = join(work, 'mail.jsonl')
  const filesDir = join(work, 'files')
  mkdirSync(filesDir, { recursive: true })
  const log = createWriteStream(join(work, 'server.log'), { flags: 'a' })
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    DATABASE_URL: databaseUrl,
    SITE_ORIGIN: origin,
    PORT: String(port),
    HOST: '127.0.0.1',
    FILES_DIR: filesDir,
    LOG_LEVEL: 'info',
    RESEND_API_KEY: 're_acceptance_local',
    MAIL_FROM: 'Legan <sign-in@legan.app>',
    CHANNELS_EMAIL_SECRET: secrets.email,
    CHANNELS_TOKEN_KEY: secrets.tokenKey,
    TASK_EMAIL_DOMAIN: 'in.legan.app',
    LEGAN_LOOPBACK_PROXIES: 'on',
    TASK_EMAIL_FROM: 'Legan <task@in.legan.app>',
    LEGAN_VERSION: 'acceptance',
    ACCEPTANCE_MAIL_LOG: mailLog,
    ACCEPTANCE_TELEGRAM_URL: telegramUrl,
    ...more,
  }
  let child = null
  const url = `http://127.0.0.1:${port}`
  const healthy = async (ms = 60_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 200))) {
      try {
        const res = await fetch(`${url}/api/health`)
        if (res.ok) return true
      } catch {}
      if (child?.exitCode !== null && child?.exitCode !== undefined) throw new Error(`the server exited with ${child.exitCode}; see server.log in the work folder`)
    }
    throw new Error('the server did not answer /api/health')
  }
  return {
    url,
    mailLog,
    async start({ grokBuild, mode } = {}) {
      if (mode) Object.assign(env, { MCP: mode, MCP_ACCOUNTS: env.FACTORY_BUILDERS })
      if (grokBuild) {
        env.GROK_BUILD = grokBuild
        env.GROK_BUILD_OPENS = new Date(0).toISOString()
      }
      const watching = watch ? ['--watch', '--watch-preserve-output'] : []
      child = spawn(process.execPath, [...watching, '--import', join(import.meta.dirname, 'capture.mjs'), 'src/main.ts'], { cwd: join(codeRoot, 'server'), env, stdio: ['ignore', 'pipe', 'pipe'] })
      child.stdout.pipe(log, { end: false })
      child.stderr.pipe(log, { end: false })
      await healthy()
      return child.pid
    },
    async stop(signal = 'SIGTERM') {
      if (!child || child.exitCode !== null) return null
      const exited = once(child, 'exit')
      child.kill(signal)
      const [code] = await exited
      return code
    },
    pid: () => child?.pid ?? null,
    set: values => Object.assign(env, values),
  }
}

export function mailbox(file) {
  const all = () => readCalls(file)
  return {
    all,
    to: address => all().filter(m => JSON.stringify(m.body.to ?? '').toLowerCase().includes(address.toLowerCase())),
  }
}

export function agentCommand(work, realClaude) {
  const path = join(work, 'claude')
  writeFileSync(path, `#!/bin/sh\nexec "${process.execPath}" "${join(import.meta.dirname, 'agent.mjs')}" "$@"\n`)
  chmodSync(path, 0o755)
  return { path, calls: join(work, 'agent-calls.jsonl'), realClaude }
}

export { readCalls as agentCalls }
