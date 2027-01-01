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
const sheet = (seconds, email) => show({ auth_mode: 'chatgpt', OPENAI_API_KEY: null, tokens: signedIn(seconds, email), last_refresh: new Date(Date.now() - (seconds < 0 ? 20 * 86400000 : 0)).toISOString() })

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
const ROUNDS = 10
const way = process.env.WAY
const version = (await quiet(program, ['--version'], H, 10000)).stdout.trim().split(' ').at(-1)
const fresh = text => { rmSync(own, { recursive: true, force: true, maxRetries: 5 }); put(auth, text) }
const due = () => { put(auth, sheet(-3600)); asked.length = 0 }
const isWhole = () => { try { return !given.has(JSON.parse(readFileSync(auth, 'utf8')).tokens.refresh_token) } catch { return false } }
const home = legan(join(H, 'legan'))
mkdirSync(home.tasks, { recursive: true })
const cwd = join(home.tasks, 'chat')
mkdirSync(cwd)
fresh(sheet(864000))

const reach = await AGENTS.codex.reachOf({ command: program, cwd, prompt: 'Hello' })
const opens = way === 'open'
const args = AGENTS.codex.args({ ...reach, opens, web: false })
const PLANS = { A: { signal: 'SIGTERM' }, B: { signal: 'SIGINT' }, C: { signal: 'SIGTERM', hard: true }, D: { signal: 'SIGTERM', laterMs: 1000 } }
const middle = list => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]
async function one({ signal, hard = false, laterMs = 0 }, wait) {
  due()
  const began = Promise.withResolvers()
  onToken = () => { onToken = () => {}; setTimeout(() => began.resolve(true), wait) }
  const kept = startKept(program, args, { cwd, stopSignal: signal, graceMs: 3000, onKept() {}, env: { ...process.env, TMPDIR: reach.temp } })
  for (const stream of [kept.child.stdout, kept.child.stderr]) stream.resume()
  if (opens) {
    for (const message of [{ id: 1, method: 'initialize', params: { clientInfo: { name: 'compare', version: '1' }, capabilities: null } }, { method: 'initialized' }, { id: 2, method: 'account/read', params: { refreshToken: false } }]) kept.child.stdin.write(`${JSON.stringify(message)}\n`)
  } else kept.child.stdin.end('Hello')
  const reached = await Promise.race([began.promise, sleep(15_000).then(() => false), kept.closed.then(() => false)])
  const at = performance.now()
  if (opens) kept.child.stdin.end()
  if (laterMs) await sleep(laterMs)
  kept.stop({ hard })
  const end = await kept.closed
  const ms = Math.round(performance.now() - at)
  await sleep(Math.max(300, tokenMs - ms + 300))
  return { reached, ms, end: `${end.code ?? end.signal}`, whole: isWhole(), asked: asked.length }
}
const cases = [...Object.keys(PLANS).flatMap(plan => [20, 100].map(wait => [plan, wait, 250])), ['A', 100, 1500], ['B', 100, 1500]]
for (const [plan, wait, slow] of cases) {
  tokenMs = slow
  const list = []
  for (let i = 0; i < ROUNDS; i++) list.push(await one(PLANS[plan], wait))
  console.log(`CASE ${name} ${version} ${way} ${plan} ${wait} ms, answer after ${slow} ms: whole ${list.filter(({ whole }) => whole).length} of ${ROUNDS}, reached ${list.filter(({ reached }) => reached).length}, asked ${list.reduce((sum, { asked }) => sum + asked, 0)}, over after ${middle(list.map(({ ms }) => ms))} ms (most ${Math.max(...list.map(({ ms }) => ms))}), ends ${[...new Set(list.map(({ end }) => end))]}`)
}
rmSync(reach.temp, { recursive: true, force: true })
proxy.close()
secure.closeAllConnections()
process.exit(0)
