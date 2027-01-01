import { execFileSync, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as createSecure } from 'node:https'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { zstdDecompressSync } from 'node:zlib'

if (!process.env.GITHUB_ACTIONS) throw new Error('Only on GitHub.')
const runner = resolve(process.argv[2], 'runner')
const load = name => import(pathToFileURL(join(runner, name)).href)
const { watchAccounts } = await load('accounts.mjs')
const { AGENTS, quiet } = await load('agents.mjs')
const { codexAsker } = await load('codex-app.mjs')
const { legan } = await load('home.mjs')
const { startKept } = await load('launch.mjs')

if (!process.env.NUMBERED_HOME) {
  const home = realpathSync(mkdtempSync(join(homedir(), 'numbered-')))
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(OPENAI|CODEX|GITHUB_TOKEN)/.test(name)))
  const { status } = spawnSync(process.execPath, [import.meta.filename, process.argv[2], process.argv[3]], { stdio: 'inherit', env: { ...env, HOME: home, CODEX_HOME: join(home, '.codex'), NUMBERED_HOME: home } })
  rmSync(home, { recursive: true, force: true, maxRetries: 5 })
  process.exit(status ?? 1)
}

const program = process.env.LEGAN_CODEX
const H = homedir()
const own = process.env.CODEX_HOME
const put = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text) }
const show = value => JSON.stringify(value)
const info = (name, value) => console.log(`info ${name} ${show(value)}`)

let round = 0
let onToken = () => {}
let tokenMs = 250
const given = new Set()
const asked = []
const part = value => Buffer.from(JSON.stringify(value)).toString('base64url')
function signedIn(seconds, email = 'person@example.com') {
  const claims = { email, exp: Math.floor(Date.now() / 1000) + seconds, 'https://api.openai.com/auth': { chatgpt_plan_type: 'pro', chatgpt_user_id: 'made-up', chatgpt_account_id: 'made-up' } }
  const token = [part({ alg: 'RS256', typ: 'JWT' }), part({ ...claims, jti: String(++round) }), 'made-up'].join('.')
  return { id_token: token, access_token: token, refresh_token: `made-up-${round}`, account_id: 'made-up' }
}
const DAY = 86400000
const sheet = (seconds, age = seconds < 0 ? 20 * DAY : 0, email) => show({ auth_mode: 'chatgpt', OPENAI_API_KEY: null, tokens: signedIn(seconds, email), last_refresh: new Date(Date.now() - age).toISOString() })

async function answers(req, res) {
  const parts = []
  for await (const one of req) parts.push(one)
  const bytes = Buffer.concat(parts)
  const raw = (req.headers['content-encoding'] === 'zstd' ? zstdDecompressSync(bytes) : bytes).toString()
  const path = req.url.split('?')[0]
  const json = (status, value) => res.writeHead(status, { 'content-type': 'application/json' }).end(show(value))
  if (path === '/oauth/token') {
    const token = JSON.parse(raw).refresh_token
    const isAgain = given.has(token)
    given.add(token)
    onToken()
    asked.push(isAgain ? 'again' : 'new')
    await sleep(tokenMs)
    return isAgain ? json(401, { error: { message: 'Used before.', type: 'invalid_request_error', code: 'refresh_token_reused' } }) : json(200, signedIn(864000))
  }
  if (path.endsWith('/accounts/check')) return json(200, { accounts: [{ id: 'made-up', workspace_backend_origin: 'NO_CONSTRAINT', account_routing_override: 'NO_CONSTRAINT', name: 'Sample place', is_deactivated: false, structure: 'personal' }], account_ordering: ['made-up'], default_account_id: 'made-up' })
  return json(404, {})
}

const keys = join(H, 'keys')
mkdirSync(keys, { recursive: true })
const tool = (...args) => execFileSync('openssl', args, { cwd: keys, stdio: 'ignore' })
const HOSTS = ['chatgpt.com', 'api.openai.com', 'auth.openai.com', 'ab.chatgpt.com']
put(join(keys, 'names'), `subjectAltName=${HOSTS.map(name => `DNS:${name}`).join(',')}\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n`)
put(join(keys, 'top'), '[req]\ndistinguished_name=d\nx509_extensions=v\nprompt=no\n[d]\nCN=Made up\n[v]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n')
tool('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-config', 'top', '-keyout', 'top.key', '-out', 'top.pem')
tool('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=stand', '-keyout', 'one.key', '-out', 'one.csr')
tool('x509', '-req', '-in', 'one.csr', '-CA', 'top.pem', '-CAkey', 'top.key', '-CAcreateserial', '-days', '2', '-extfile', 'names', '-out', 'one.pem')
const secure = createSecure({ key: readFileSync(join(keys, 'one.key')), cert: readFileSync(join(keys, 'one.pem')) }, answers)
const proxy = createServer((req, res) => res.writeHead(502).end()).on('connect', (req, socket) => {
  socket.on('error', () => {})
  socket.write('HTTP/1.1 200 OK\r\n\r\n')
  secure.emit('connection', socket)
}).listen(0, '127.0.0.1')
await once(proxy, 'listening')
const through = `http://127.0.0.1:${proxy.address().port}`
Object.assign(process.env, { HTTPS_PROXY: through, https_proxy: through, CODEX_CA_CERTIFICATE: join(keys, 'top.pem'), SSL_CERT_FILE: join(keys, 'top.pem') })


const auth = join(own, 'auth.json')
const name = process.argv[3]
const ROUNDS = 5
const version = (await quiet(program, ['--version'], H, 10000)).stdout.trim().split(' ').at(-1)
const fresh = text => { rmSync(own, { recursive: true, force: true, maxRetries: 5 }); put(auth, text) }
const due = () => { put(auth, sheet(-3600)); asked.length = 0 }
const isWhole = () => { try { return !given.has(JSON.parse(readFileSync(auth, 'utf8')).tokens.refresh_token) } catch { return false } }
const home = legan(join(H, 'legan'))
mkdirSync(home.tasks, { recursive: true })
const cwd = join(home.tasks, 'chat')
mkdirSync(cwd)
fresh(sheet(864000))


const accounts = watchAccounts({ commands: { codex: program }, home, log: line => info('log', line), open: agent => agent === 'codex', clock: () => Date.now() + 600000, versionOf: () => version })
await accounts.check()
const { method, fingerprint } = accounts.report()[0]
const look = async () => {
  const began = performance.now()
  const problem = await accounts.problem('codex', { method, fingerprint })
  if (problem) info('problem', problem.reason)
  return performance.now() - began
}
async function work(reach) {
  const args = AGENTS.codex.args({ ...reach, opens: false, web: false })
  const kept = startKept(program, args, { cwd, stopSignal: 'SIGTERM', graceMs: 3000, onKept() {}, env: { ...process.env, TMPDIR: reach.temp } })
  for (const stream of [kept.child.stdout, kept.child.stderr]) stream.resume()
  kept.child.stdin.end('Hello')
  await Promise.race([kept.closed, sleep(12_000)])
  kept.stop({ hard: true })
  await kept.closed
  rmSync(reach.temp, { recursive: true, force: true })
}
const count = async run => { const before = asked.length; const value = await run(); return [asked.length - before, value] }
async function start() {
  const [check, ms] = await count(look)
  const [list, reach] = await count(() => AGENTS.codex.reachOf({ command: program, cwd, prompt: 'Hello' }))
  const [working] = await count(() => work(reach))
  return { check, list, working, isKept: ms < 25 }
}
const say = (what, rows) => console.log(`CASE ${name} ${version} ${what}: ${show(Object.entries(Object.groupBy(rows, row => show(row))).map(([row, all]) => `${all.length} x ${row}`))}`)
const renews = async (seconds, age) => { put(auth, sheet(seconds, age)); return (await count(() => codexAsker({})(program, H, ['account/read', { refreshToken: false }])))[0] > 0 }
async function border(low, high, step, isOver) {
  while (high - low > step) { const at = Math.round((low + high) / 2); if (await isOver(at)) high = at; else low = at }
  return high
}
const margin = await renews(3600, 0) ? null : await border(0, 3600, 2, async at => !await renews(at, 0))
console.log(`CASE ${name} ${version} renews when the token ends in less than ${margin} s (3600 s: ${await renews(3600, 0)}, -10 s: ${await renews(-10, 0)})`)
const byAge = await renews(864000, 30 * DAY)
const age = byAge ? await border(0, 30 * DAY, 2000, at => renews(864000, at)) : null
console.log(`CASE ${name} ${version} renews by age alone: ${byAge}${byAge ? `, from ${(age / DAY).toFixed(4)} days` : ''}`)

const rows = []
for (let i = 0; i < ROUNDS; i++) { accounts.lookAnew('codex'); put(auth, sheet(-3600)); rows.push(await start()) }
say('due before a whole check', rows)
for (const [what, make] of [['token ends', () => sheet(margin + 8, 0)], ...(byAge ? [['age is reached', () => sheet(864000, age - 8000)]] : [])]) {
  const first = []
  const later = []
  const after = []
  for (let i = 0; i < ROUNDS; i++) {
    accounts.lookAnew('codex')
    put(auth, make())
    const at = Date.now()
    first.push((await count(look))[0])
    await sleep(Math.max(0, at + 11_000 - Date.now()))
    later.push(await start())
    after.push(await start())
  }
  console.log(`CASE ${name} ${version} ${what} after the check: renewed in the first check ${first.reduce((a, b) => a + b, 0)} of ${ROUNDS}`)
  say(`${what} after the check, next start`, later)
  say(`${what} after the check, the start after that`, after)
}
proxy.close()
secure.closeAllConnections()
process.exit(0)
