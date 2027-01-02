import { spawn, spawnSync } from 'node:child_process'
import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, createWriteStream } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { adoptSlot, stoppedBy, stopWhenIdle } from '../../../app/scripts/heavy-slot.mjs'
import { cleanEnv } from '../../acceptance/clean-env.mjs'
import { letSandboxStart } from '../../../runner/install/let-sandbox-start.mjs'
import { SHARED_PATH } from '../../../runner/shared.mjs'
import { PROTOCOLS } from '../../../runner/source.mjs'
import { AGENTS } from '../../../runner/agents.mjs'
import { WALL_PATH } from '../../../runner/grok-wall.mjs'
import { agentCalls, mailbox, SECRETS } from '../../acceptance/local.mjs'
import { changeRemote, CHECKS, checkoutThere, makeBench, pullRequests } from '../factory/bench.mjs'
import { logsWith, standInModel } from '../factory/hub.mjs'
import { changeOnGitHub, setMode, TOOLS } from '../factory/state.mjs'
import { grokCalls, grokProcess } from '../factory/grok.mjs'
import { teamTimes } from '../factory/team.mjs'
import { legan } from '../../../runner/home.mjs'
import { hubStore } from '../../../runner/hub-store.mjs'
import { readTotals } from '../../../runner/hub-usage.mjs'
import { databaseChanges, startLegan, startOptions } from './legan.mjs'
import { assetsFrom, buildFailure } from './site.mjs'
import { head, repo, scratchDir, scratchRoot, statePath, evidenceDir, touch } from './runs.mjs'
import { proof } from './stack-control.mjs'
import { prepareSource } from './source.mjs'
import { botMessageWith, inChat, telegramWords } from './telegram-words.mjs'
import { stackStory, whyNotUp } from './stack-story.mjs'

const [run, optionsJson] = process.argv.slice(2)
const options = JSON.parse(optionsJson)
const work = scratchDir(run)
const LISTED = 500
const newAccountId = () => `acct_${randomBytes(13).toString('hex').toUpperCase()}`
const newAccountIds = () => Array.from({ length: LISTED }, newAccountId)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const say = line => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`)
const code = options.ref ? join(work, 'source') : repo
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
      say(options.ref ? `building the site and the app from ${options.ref.slice(0, 7)}` : 'building the site and the app from this checkout')
      const built = spawnSync(process.execPath, ['scripts/build.mjs', '--preview'], { cwd: join(code, 'site'), encoding: 'utf8' })
      if (built.status !== 0) throw new Error(`site build failed: ${buildFailure(`${built.stdout}\n${built.stderr}`)}`)
    }
    if (!existsSync(join(code, 'site/dist/assets/app/index.html'))) throw new Error('site/dist has no app build; launch without --no-build')
    cpSync(join(code, 'site/dist'), dist, { recursive: true })
    if (options.openPages) cpSync(join(code, 'site/dist-open'), dist, { recursive: true })
  })
  return dist
}

const sha = bytes => createHash('sha256').update(bytes).digest('hex')

function eml({ from, to, subject, text, attachment, inReplyTo = null, automatic = false }) {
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
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`, `References: ${inReplyTo}`] : []),
    ...(automatic ? ['Auto-Submitted: auto-replied'] : []),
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
      'x-legan-edge': SECRETS.edge, 'content-type': 'message/rfc822', 'x-legan-envelope-from': from, 'x-legan-envelope-to': to,
      'x-legan-raw-size': String(raw.byteLength), 'x-legan-timestamp': timestamp, 'x-legan-signature': `v1=${signature}`,
    },
    body: raw,
  })
}

const signalled = (pid, signal) => {
  try {
    return process.kill(pid, signal)
  } catch {
    return false
  }
}
const working = all => all.filter(call => !call.ended && !all.some(other => other.ended && other.pid === call.pid))

const alive = child => child.exitCode === null && child.signalCode === null

async function main() {
  const stops = []
  const runners = []
  const seconds = []
  let stopHub = () => {}
  let stopping = false
  const stopAll = async signal => {
    if (stopping) return
    stopping = true
    const by = signal === 'SIGTERM' && stoppedBy()
    say(`stopping on ${signal}${by ? `: ${by}` : ''}`)
    for (const child of [...runners, ...seconds]) if (alive(child)) child.kill('SIGTERM')
    stopHub()
    for (const call of agentCalls(join(work, 'agent-calls.jsonl'))) {
      try {
        process.kill(call.pid, 'SIGKILL')
      } catch {}
    }
    await sleep(300)
    for (const child of [...runners, ...seconds]) if (alive(child)) child.kill('SIGKILL')
    for (const stop of stops.reverse()) await Promise.resolve().then(stop).catch(error => say(`stop failed: ${error.message}`))
    say('stopped')
    if (signal === 'idle') rmSync(work, { recursive: true, force: true })
    process.exit(0)
  }
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => stopAll(signal))
  adoptSlot()

  if (options.ref) {
    say(`unpacking ${options.ref.slice(0, 7)} into the scratch folder`)
    const packages = prepareSource({ repo, commit: options.ref, into: code, say })
    say(`packages: ${Object.entries(packages).map(([k, v]) => `${k} ${v}`).join(', ')}`)
  }
  const dist = await buildSite()
  const source = options.ref ? { root: code, worker: (await import(pathToFileURL(join(code, 'site/worker/index.js')).href)).default } : {}
  const listed = { builder: newAccountIds(), bot: newAccountIds() }
  const { pg, telegram, site, server } = await startLegan({ ...source, builders: listed.builder.join(','), bots: listed.bot.join(','), work, stops, assets: assetsFrom(dist), ...startOptions(options), say })
  const mail = mailbox(server.mailLog)
  const bench = makeBench(join(work, 'bench'), { codex: !!options.switches?.includes('subagents'), grok: !!options.switches?.includes('grok') })
  const computer = bench.computers.build
  const calls = join(work, 'agent-calls.jsonl')
  const newBot = () => ({ token: `7${randomInt(1_000_000_000)}:${randomBytes(27).toString('base64url')}`, user: 700_000_000 + randomInt(1_000_000) })
  let bot = { token: SECRETS.botToken, user: newBot().user }
  let updateId = 880_000

  let second = null
  let model = null
  const runnerCli = (args, logName, { env = { ...computer.env, LEGAN_HOME: join(work, 'runner-home'), ACCEPTANCE_AGENT_CALLS: calls }, into = runners, input = null, at = computer } = {}) => {
    const log = createWriteStream(join(work, logName), { flags: 'a' })
    const child = spawn(process.execPath, [join(code, 'runner/cli.mjs'), ...args], {
      env: { ...cleanEnv(process.env, { real: !!options.claude }), ...(options.claude ? {} : { HOME: at.home, CLAUDE_CONFIG_DIR: join(at.home, '.claude') }), ...env, ACCEPTANCE_REAL_CLAUDE: options.claude ?? '', ACCEPTANCE_REAL_MODEL: options.claude ? options.model ?? 'haiku' : '' },
      stdio: [input === null ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    })
    if (input !== null) child.stdin.end(input)
    child.stdout.pipe(log, { end: false })
    child.stderr.pipe(log, { end: false })
    into.push(child)
    return child
  }

  const query = async (text, values) => {
    const { Client } = createRequire(join(repo, 'server/package.json'))('pg')
    const db = new Client({ connectionString: pg.url })
    await db.connect()
    try {
      return await db.query(text, values)
    } finally {
      await db.end()
    }
  }
  const write = async (text, values) => (await query(text, values)).rowCount
  const read = async (text, values) => (await query(text, values)).rows
  for (const change of databaseChanges(options)) await write(change)
  const leganLinks = body => {
    const mine = new Set([site.origin, ...Object.values(site.apps ?? {})])
    return [...new Set(String(body.text ?? '').match(/https?:\/\/[^\s<>"')]+/g) ?? [])].filter(link => mine.has(new URL(link).origin))
  }
  const secondId = () => JSON.parse(readFileSync(join(bench.computers.account.env.LEGAN_HOME, 'runner.json'), 'utf8')).machineId
  const secondCalls = () => [...agentCalls(bench.computers.account.calls), ...grokCalls(bench.computers.account.env.LEGAN_HOME)]
  const stillWorking = all => [...new Set(working(all).map(call => call.agent === 'grok' ? grokProcess(call.session) : call.pid))].filter(pid => pid && signalled(pid, 0))
  const secondWorking = () => stillWorking(secondCalls())
  const secondDelivered = async () => {
    for (let tries = 0; tries < 100; tries++) {
      const [{ n }] = await read("select count(*)::int as n from runs_runs where state in ('running', 'stopping') and claimed_by = $1", [secondId()])
      if (n === secondWorking().length) return true
      await sleep(100)
    }
    return false
  }
  const tellAgents = async word => {
    const working = () => [calls, bench.computers.account.calls].flatMap(file => {
      const all = agentCalls(file)
      return all.filter(call => call.marker === 'until-told' && !all.some(other => other.ended && other.pid === call.pid)).map(() => dirname(file))
    })
    for (let tries = 0; tries < 40 && !working().length; tries++) await sleep(250)
    const waiting = working()
    if (!waiting.length) return { error: 'no agent waits to be told; start a run with {stand-in:until-told} first' }
    for (const folder of new Set(waiting)) writeFileSync(join(folder, word), '')
    return { told: waiting.length }
  }
  const routes = {
    'GET /health': async () => ({ ok: true, runners: runners.filter(alive).map(c => c.pid) }),
    'GET /invitations': async () => (options.invitations ? { open: true } : { error: 'invitations are closed on this stack; start it with node ci/verify.mjs stack up --invitations' }),
    'GET /subagents': async () => (options.switches?.includes('subagents') ? { on: true } : { error: 'no chat may start sub-agents on this stack; start it with node ci/verify.mjs stack up --on subagents' }),
    'GET /messages-now': async () => (options.switches?.includes('messages-now') ? { on: true } : { error: 'no message goes to a working agent on this stack; start it with node ci/verify.mjs stack up --on messages-now' }),
    'GET /office-closed': async () => (options.switches?.includes('office-closed') ? { closed: true } : { error: 'Office is open on this stack; start it with node ci/verify.mjs stack up --on office-closed' }),
    'POST /grok': async () => {
      if (!options.switches?.includes('grok')) return { error: 'Grok Build is closed on this stack; start it with node ci/verify.mjs stack up --on grok' }
      return letSandboxStart({ path: WALL_PATH }).then(() => ({ on: true }), ({ message }) => ({ error: message }))
    },
    'POST /shared': async () => {
      if (!options.switches?.includes('addresses')) return { error: 'no workspace may use AI addresses on this stack; start it with node ci/verify.mjs stack up --on addresses' }
      try {
        await letSandboxStart({ path: SHARED_PATH })
      } catch ({ message }) {
        return { error: message }
      }
      legan(join(work, 'runner-home')).writeSources({ 'verify-local': { name: 'Local model', agent: 'claude', protocol: PROTOCOLS.claude, address: 'http://127.0.0.1:8030', model: 'small' } })
      for (const child of runners.filter(alive)) {
        child.kill('SIGTERM')
        if (alive(child)) await once(child, 'exit')
      }
      if (existsSync(join(work, 'runner-home', 'runner.json'))) runnerCli(['start'], 'runner.log', { env: { ...computer.env, LEGAN_HOME: join(work, 'runner-home'), ACCEPTANCE_AGENT_CALLS: calls, STAND_IN_CLAUDE_VERSION: AGENTS.claude.sharedBuild.from } })
      return { on: true }
    },
    'GET /team-times': async () => teamTimes([...agentCalls(calls), ...secondCalls()]) ?? { error: 'no chat started sub-agents yet' },
    'GET /agents-working': async () => {
      return { here: stillWorking(agentCalls(calls)).length, there: secondWorking().length }
    },
    'GET /story': async () => stackStory(work),
    'GET /mail': async () => mail.all().map(m => ({ at: m.at, to: m.body.to, subject: m.body.subject, key: m.key, files: (m.body.attachments ?? []).map(a => a.filename) })),
    'POST /mail/code': async ({ to, after = 0 }) => {
      for (let tries = 0; tries < 60; tries++) {
        const code = mail.to(to).slice(after).map(m => /\b(\d{6})\b/.exec(m.body.text ?? '')?.[1]).filter(Boolean).at(-1)
        if (code) return { code, seen: mail.to(to).length }
        await sleep(250)
      }
      return { error: `no sign-in mail reached ${to}` }
    },
    'POST /mail/link': async ({ to, words, after = 0 }) => {
      const hit = mail.to(to).slice(after).filter(m => String(m.body.subject).includes(words)).at(-1)
      return hit ? { subject: hit.body.subject, links: leganLinks(hit.body), seen: mail.to(to).length } : { waiting: true }
    },
    'POST /mail/later': async ({ to }) => ({ moved: await write("update identity_sign_ins set created_at = created_at - interval '1 hour' where email = $1", [to]) }),
    'POST /silence-over': async () => {
      if (!second || alive(second)) return { error: 'the second computer is not lost; second-computer lose first' }
      const ended = await write("update runs_runs set lease_expires_at = now() where state = 'running' and claimed_by = $1", [secondId()])
      return ended ? { ended } : { error: 'the second computer had no run when it was lost' }
    },
    'POST /listed': async ({ email, list }) => {
      const account = listed[list].pop()
      if (!account) return { error: `all ${LISTED} accounts on the ${list} list are taken; start a new stack` }
      if (!(await write('insert into identity_accounts (id, email, created_at) values ($1, $2, now()) on conflict do nothing', [account, email]))) return { error: `${email} has an account already; only a new one can be put on the list` }
      return { account }
    },
    'POST /may-build': async ({ email }) => {
      const account = (await read('select id from identity_accounts where email = $1', [email]))[0]?.id
      if (!account) return { error: `${email} has no account yet` }
      await server.stop('SIGTERM')
      server.set({ FACTORY_BUILDERS: [...listed.builder, account].join(',') })
      await server.start()
      return { account }
    },
    'POST /move': async ({ to, next, app, state }) => {
      if (!site.move) return { error: 'this stack has one address; start it with node ci/verify.mjs stack up --two-addresses' }
      if (app) return { state: site.show(app, state) }
      return next ? { next: site.moveNext(next) } : { move: site.move(to) }
    },
    'POST /runner/grok': async ({ code }) => {
      const send = async (path, body, token) => {
        const headers = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }
        const response = await fetch(`${site.computers}/api/runner/${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
        if (!response.ok) throw new Error(`computer ${path} returned ${response.status}`)
        return response.json()
      }
      const { token } = await send('pair', { code, name: 'Verify computer', os: 'Ubuntu 24.04' })
      const agents = [{ id: 'claude', name: 'Claude Code', version: '2.1.347' }, { id: 'grok', name: 'Grok Build', version: '1.0.121' }]
      const accounts = agents.map(({ id }) => ({ agent: id, method: id === 'claude' ? 'claude.ai' : 'grok.com', plan: null, label: null, fingerprint: id === 'grok' ? '5e'.repeat(32) : null, mark: null, address: null, expiresAt: null }))
      await send('poll', { agents, accounts, agentsHeld: ['codex'], running: [], version: '0.2.213' }, token)
      return { paired: true }
    },
    'POST /runner': async ({ code, name }) => {
      for (const tool of ['claude', 'gh']) setMode(computer.home, tool, 'ready')
      for (const child of runners.filter(alive)) {
        child.kill('SIGTERM')
        if (alive(child)) await once(child, 'exit')
      }
      const paired = runnerCli(['pair', code, '--server', site.computers, '--name', name || 'Verify computer'], 'runner-pair.log')
      const [exit] = await once(paired, 'exit')
      if (exit !== 0) return { error: `runner pair exited ${exit}; see runner-pair.log in the scratch folder` }
      const started = runnerCli(['start'], 'runner.log')
      return { paired: true, pid: started.pid }
    },
    'POST /kept': async ({ held }) => {
      site.holdKept(held)
      return { held }
    },
    'GET /runner': async () => {
      const file = join(work, 'runner-home', 'runner.json')
      if (!existsSync(file)) return { error: 'no computer was paired yet; connect-computer first' }
      const { server: address, machineId } = JSON.parse(readFileSync(file, 'utf8'))
      return { server: address, machineId, pids: runners.filter(alive).map(child => child.pid) }
    },
    'POST /agent/finish': () => tellAgents('agent-finish'),
    'POST /agent/reads': () => tellAgents('agent-reads'),
    'POST /server/restart': async ({ downMs = 3000 }) => {
      let t = Date.now()
      const exitCode = await server.stop('SIGTERM')
      const stopMs = Date.now() - t
      await sleep(Math.min(Number(downMs) || 0, 30_000))
      t = Date.now()
      await server.start()
      return { exitCode, stopMs, startMs: Date.now() - t }
    },
    'POST /server/stop': async () => ({ exitCode: await server.stop('SIGTERM') }),
    'POST /server/start': async ({ grokBuild }) => {
      await server.start({ grokBuild })
      return { started: true }
    },
    'POST /runner/stop': async () => {
      const live = runners.filter(alive)
      for (const child of live) child.kill('SIGKILL')
      const agents = agentCalls(calls).filter(call => !call.ended).map(call => call.pid)
      for (const pid of agents) {
        try {
          process.kill(pid, 'SIGKILL')
        } catch {}
      }
      for (const child of live) if (alive(child)) await once(child, 'exit')
      return { stopped: live.length }
    },
    'POST /runner/start': async () => {
      if (runners.some(c => alive(c))) return { error: 'the runner is still running; stop-computer first' }
      if (!existsSync(join(work, 'runner-home', 'runner.json'))) return { error: 'no computer was paired yet; connect-computer first' }
      const started = runnerCli(['start'], 'runner.log')
      return { started: true, pid: started.pid }
    },
    'POST /second': async ({ action, code, name }) => {
      const into = seconds
      const options = { env: bench.computers.account.env, into, at: bench.computers.account }
      const run = async (args, input = null) => {
        const said = []
        const child = runnerCli(args, 'second.log', { ...options, input })
        child.stdout.on('data', chunk => said.push(chunk))
        const [exit] = await once(child, 'close')
        return exit === 0 ? { said: said.join('').trim() } : { error: `legan ${args[0]} on the second computer exited ${exit}: ${said.join('')}` }
      }
      if (action === 'connect') {
        setMode(bench.computers.account.home, 'claude', 'ready')
        if (second && alive(second)) {
          second.kill('SIGKILL')
          await once(second, 'exit')
        }
        const paired = await run(['pair', code, '--server', site.computers, '--name', name])
        if (paired.error) return paired
        second = runnerCli(['start'], 'second.log', options)
        return { paired: true }
      }
      if (!second) return { error: 'no second computer was connected yet; connect-second-computer first' }
      if (action === 'proxy-on' || action === 'proxy-off') return run(['proxy', action.slice(6)])
      if (action === 'hub-on') {
        const on = await run(['hub', 'on'])
        const store = hubStore(legan(bench.computers.account.env.LEGAN_HOME))
        if (on.error || store.accounts().length) return on
        if (!model) {
          model = await standInModel(`made-up-${randomBytes(18).toString('hex')}`)
          stops.push(() => model.close())
        }
        stopHub = () => {
          for (const running of [store.loop(), store.live()]) {
            try {
              process.kill(running.pid, 'SIGTERM')
            } catch {}
          }
        }
        const added = await run(['hub', 'add', 'key'], `Stand-in provider\n1\nno\n${model.address}\n\n${model.key}\n`)
        return added.error ? added : on
      }
      if (action === 'hub-off') return run(['hub', 'off'])
      if (action === 'sign-in') return run(['account', 'login', 'claude'])
      if (action === 'start') {
        if (!alive(second)) second = runnerCli(['start'], 'second.log', options)
        return { started: true }
      }
      if (action === 'lose' && !(await secondDelivered())) return { error: 'the server does not have the end of each run that ended on the second computer' }
      if (alive(second)) {
        second.kill('SIGKILL')
        await once(second, 'exit')
      }
      if (action === 'lose') for (const pid of secondWorking()) signalled(pid, 'SIGKILL')
      return { stopped: true }
    },
    'GET /agents-ran': async () => {
      const both = counts => ({ here: agentCalls(calls).filter(counts).length, there: secondCalls().filter(counts).length })
      return { ...both(call => call.work), jobs: both(call => call.marker && !call.ended) }
    },
    'GET /hub': async () => {
      const totals = await readTotals(legan(bench.computers.account.env.LEGAN_HOME))
      return { asked: model?.asked() ?? 0, saved: Object.values(totals?.days ?? {}).flat().reduce((sum, { requests }) => sum + requests, 0) }
    },
    'GET /hub-key': async () => (model ? { key: model.key, withKey: model.withKey(), logs: logsWith(work, model.key) } : { error: 'the hub has no key yet; second-computer hub-on first' }),
    'GET /pull-requests': async () => pullRequests(computer.home),
    'POST /github': async ({ change }) => ({ number: changeOnGitHub(computer.home, change) }),
    'POST /stand-in': async ({ tool, mode, second: there }) => {
      setMode(there ? bench.computers.account.home : computer.home, tool, mode)
      return { tool, mode, what: TOOLS[tool][mode] }
    },
    'POST /repository': async ({ action, second: there }) => {
      const said = []
      const at = there && { env: bench.computers.account.env, into: seconds, at: bench.computers.account }
      const checkout = there ? checkoutThere(bench) : bench.checkout
      const child = runnerCli(['repo', action, checkout, ...(action === 'add' ? [CHECKS.passing, CHECKS.failing].flatMap(check => ['--check', check]) : [])], there ? 'second.log' : 'runner-repo.log', at || {})
      child.stdout.on('data', chunk => said.push(chunk))
      const [exit] = await once(child, 'close')
      return exit === 0 ? { key: bench.key } : { error: `legan repo ${action} exited ${exit}: ${said.join('')}` }
    },
    'POST /remote': async ({ action, branch }) => ({ action, head: changeRemote(bench.dir, action, branch) }),
    'GET /telegram': async () => ({ bot: SECRETS.botName, user: bot.user, sent: inChat(telegram.calls, bot.user).filter(c => c.method.startsWith('send')).map(c => ({ at: new Date(c.at).toISOString(), method: c.method, chat: c.body.chat_id, text: telegramWords(c.body) })) }),
    'POST /telegram/link': async ({ words, after = 0 }) => {
      const hit = inChat(telegram.calls.slice(after), bot.user).filter(call => call.method === 'sendMessage' && leganLinks(call.body).length && String(call.body.text).includes(words)).at(-1)
      return hit ? { subject: String(hit.body.text).slice(0, 60), links: leganLinks(hit.body), seen: telegram.calls.length } : { waiting: true }
    },
    'POST /telegram/token': async () => {
      bot = newBot()
      return { token: bot.token }
    },
    'POST /telegram/say': async ({ text, replyTo = null }) => {
      const hook = telegram.webhooks.get(bot.token)
      if (!hook) return { error: 'no bot is connected yet; connect it in Settings first' }
      const replied = replyTo === null ? null : botMessageWith(inChat(telegram.calls, bot.user), replyTo)
      if (replyTo !== null && !replied) return { waiting: true }
      const heardAt = inChat(telegram.calls, bot.user).findLast(call => call.method.startsWith('send'))?.at
      if (heardAt) await sleep(Math.max(0, new Date(heardAt).getTime() + 1200 - Date.now()))
      const update = { update_id: ++updateId, message: { message_id: updateId, date: Math.floor(Date.now() / 1000), from: { id: bot.user, is_bot: false, first_name: 'Verify', username: 'verify_owner' }, chat: { id: bot.user, type: 'private' }, text, ...(replied && { reply_to_message: { message_id: replied.result.message_id, from: { id: Number(bot.token.split(':')[0]), is_bot: true, first_name: 'Acceptance' } } }) } }
      const res = await fetch(`${server.url}${new URL(hook.url).pathname}`, { method: 'POST', headers: { 'x-legan-edge': SECRETS.edge, 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': hook.secret }, body: JSON.stringify(update) })
      return { status: res.status, body: await res.json().catch(() => null) }
    },
    'POST /email/reply': async ({ from, text }) => {
      const sent = mail.to(from).filter(m => String(m.body.reply_to ?? '').startsWith('task+w-')).at(-1)
      if (!sent) return { waiting: true }
      const subject = /^re:/i.test(sent.body.subject) ? sent.body.subject : `Re: ${sent.body.subject}`
      const to = sent.body.reply_to
      const res = await postEmail(server.url, eml({ from, to, subject, text, inReplyTo: sent.body.headers?.['Message-ID'] ?? null }), { from, to })
      return { status: res.status, subject, body: await res.json().catch(() => null) }
    },
    'POST /email': async ({ from, to = 'task@in.legan.app', subject, text, attachment, automatic }) => {
      const res = await postEmail(server.url, eml({ from, to, subject, text, attachment, automatic }), { from, to })
      return { status: res.status, body: await res.json().catch(() => null) }
    },
  }
  const control = createServer(async (req, res) => {
    touch(run)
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
    run, repo, commit: options.ref ? options.ref.slice(0, 7) : head(), ...(options.ref ? { ref: options.ref, source: code } : {}), pid: process.pid, ready: true, startedAt: new Date().toISOString(),
    site: site.origin, ...(site.apps ? { apps: site.apps } : {}), server: server.url, database: pg.url, control: `http://127.0.0.1:${control.address().port}`,
    agent: options.claude ? 'claude' : 'stand-in', ...(options.claude ? { model: options.model ?? 'haiku' } : {}), evidence: evidenceDir(run), scratch: work,
  })
  say(`ready at ${site.origin}`)
  stopWhenIdle(statePath(run), limit => {
    say(`no command touched the run for ${limit}; stopping`)
    proof(run, `- Stopped itself ${new Date().toISOString()} after ${limit} with no command touching it`)
    stopAll('idle')
  })
}

main().catch(error => {
  say(`launch failed: ${error.stack ?? error.message}`)
  writeState({ run, repo, pid: process.pid, ready: false, failed: whyNotUp(work, error), scratch: work, evidence: evidenceDir(run) })
  process.kill(process.pid, 'SIGTERM')
})
