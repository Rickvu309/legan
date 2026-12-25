import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { fakeAgent } from '../test/fake-agents.mjs'
import { fakeBackend } from '../test/fake-backend.mjs'

const RUNNER = realpathSync(fileURLToPath(new URL('..', import.meta.url)))
const MAC = process.platform === 'darwin'
const folder = realpathSync(mkdtempSync(join(tmpdir(), 'legan-mac-hub-')))
const KEY = 'made-up-provider-key-0123456789abcdef'
const WORDS = ['One ', 'answer ', 'in ', 'pieces.']
const own = new Set()
let red = 0

async function line(says, work) {
  let fine = false
  try {
    fine = await work() !== false
  } catch {}
  if (!fine) red++
  console.log(`${fine ? 'passed    ' : 'not passed'}  ${says}`)
}

async function until(work, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const found = await Promise.resolve().then(work).catch(() => null)
    if (found) return found
  }
  throw new Error()
}

const asked = []
const provider = createServer(async (req, res) => {
  for await (const _ of req) continue
  asked.push(req.headers['x-api-key'] === KEY)
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const word of WORDS) {
    res.write(`data: ${word}\n\n`)
    await sleep(400)
  }
  res.end()
})
await new Promise(ok => provider.listen(0, '127.0.0.1', ok))

const node = { ID: 'n1', HostName: 'mac', DNSName: 'mac.example.ts.net.', UserID: 1, TailscaleIPs: ['127.0.0.1'], AllowedIPs: ['127.0.0.1/32'] }
const tailscale = fakeAgent(folder, 'tailscale', `
  const node = ${JSON.stringify(node)}
  if (process.argv[2] === 'status') console.log(JSON.stringify({ BackendState: 'Running', Self: node, Peer: {} }))
  else if (process.argv[2] === 'whois') console.log(JSON.stringify({ Node: { ...node, StableID: 'n1', User: 1, Addresses: ['127.0.0.1/32'] } }))
  else console.log('false')`)
const program = fakeAgent(folder, 'claude', `
  const { execFileSync } = require('node:child_process')
  if (!process.argv.includes('--settings')) process.exit(1)
  const settings = JSON.parse(require('node:fs').readFileSync(process.argv[process.argv.indexOf('--settings') + 1], 'utf8'))
  const key = execFileSync('sh', ['-c', settings.apiKeyHelper], { encoding: 'utf8' }).trim()
  fetch(settings.env.ANTHROPIC_BASE_URL + '/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model: 'made-up', max_tokens: 9, stream: true, messages: [{ role: 'user', content: 'hello' }] }) }).then(async answer => {
    const pieces = []
    for await (const piece of answer.body) pieces.push({ at: Date.now(), text: Buffer.from(piece).toString() })
    console.log(JSON.stringify({ status: answer.status, pieces }))
  })`)

const backend = await fakeBackend({ me: { hub: true }, beatMs: 3000 })

function computer(name) {
  const home = join(folder, name)
  const legan = join(home, '.legan')
  mkdirSync(home, { recursive: true })
  const env = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: home, LANG: 'en_US.UTF-8', TMPDIR: folder, LEGAN_HOME: legan, LEGAN_TAILSCALE: tailscale, LEGAN_CLAUDE: program, LEGAN_CODEX: join(folder, 'none'), LEGAN_GH: join(folder, 'none') }
  const start = (args, input = '') => {
    const child = spawn(process.execPath, [join(RUNNER, 'cli.mjs'), ...args], { env, cwd: home, stdio: ['pipe', 'pipe', 'pipe'] })
    own.add(child)
    let said = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', piece => { said += piece })
    child.stdin.end(input)
    return { child, ended: new Promise(ok => child.once('close', code => ok({ code, said }))) }
  }
  const read = file => JSON.parse(readFileSync(join(legan, file), 'utf8'))
  return { name, legan, start, read, run: (args, input) => start(args, input).ended, hubPid: () => read('hub/live.json').pid }
}

const alive = pid => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const mine = () => spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).stdout.split('\n').filter(one => one.includes(`${join(RUNNER, 'cli.mjs')} hub `) || one.includes(folder)).filter(one => !one.includes('ps -axo'))
const machineOf = name => until(() => [...backend.machines.values()].find(machine => machine.name === name && machine.polls))

async function begin(at) {
  if ((await at.run(['pair', backend.pairingCode(), '--server', backend.url, '--name', at.name])).code !== 0) throw new Error()
  at.runner = at.start(['start'])
  return machineOf(at.name)
}

async function addKey(at) {
  return (await at.run(['hub', 'add', 'key'], `Stand-in\n1\nhttp://127.0.0.1:${provider.address().port}\n\n${KEY}\n`)).code === 0 && at.read('hub/accounts.json').accounts.length === 1
}

async function joins(at, hub) {
  await until(() => hub.machine.hub?.state?.address)
  const row = backend.hub.press(at.machine, hub.machine)
  await until(() => row.state === 'joined' && existsSync(join(at.legan, 'hub-use.json')))
}

async function answered(at) {
  const { code, said } = await at.run(['hub', 'run', 'claude'])
  const { status, pieces } = JSON.parse(said.trim().split('\n').at(-1))
  if (code !== 0 || status !== 200 || pieces.map(piece => piece.text).join('') !== WORDS.map(word => `data: ${word}\n\n`).join('')) throw new Error()
  return pieces
}

const wrong = async hub => (await fetch(`http://${hub.read('hub/live.json').address}/v1/messages`, { method: 'POST', headers: { 'x-api-key': `lgh_${'A'.repeat(43)}`, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: '{}' })).status

const hub = computer('Desktop')
const asker = computer('Laptop')
let pieces = []

console.log(MAC ? 'On a Mac, hub started by the command itself' : 'Not a Mac, for trying this file only')
await line('two computers connect to Legan', async () => { hub.machine = await begin(hub); asker.machine = await begin(asker) })
await line('legan hub on turns the hub on', async () => { const { code, said } = await hub.run(['hub', 'on']); return code === 0 && said.includes('The hub is on, at http://127.0.0.1:') && alive(hub.hubPid()) })
await line('legan hub status says that it is on, and that it is no installed copy', async () => { const { code, said } = await hub.run(['hub', 'status']); return code === 0 && said.includes('The hub is on') && said.includes('isn’t installed') })
await line('legan hub add key adds an account', () => addKey(hub))
await line('the other computer joins the hub through Legan', () => joins(asker, hub))
await line('a request is answered through the hub', async () => { pieces = await answered(asker) })
await line('the answer arrives in pieces while it is written', () => pieces.length > 1 && pieces.at(-1).at - pieces[0].at > 800)
await line('the provider got its own key and no other', () => asked.length > 0 && asked.every(Boolean))
await line('a wrong key is refused', async () => await wrong(hub) === 401)
await line('legan hub off ends the hub', async () => { const pid = hub.hubPid(); return (await hub.run(['hub', 'off'])).code === 0 && await until(() => !alive(pid)) && (await hub.run(['hub', 'status'])).said.includes('The hub is off') })
await line('no process of the hub is left', () => until(() => !mine().some(one => one.includes(' hub '))))

if (MAC) {
  console.log('\nOn a Mac, hub started by launchd')
  const service = `gui/${process.getuid()}/app.legan.hub`
  const loaded = () => spawnSync('launchctl', ['print', service]).status === 0
  mkdirSync(join(hub.legan, 'runner'), { recursive: true })
  mkdirSync(join(hub.legan, 'node', 'bin'), { recursive: true })
  symlinkSync(RUNNER, join(hub.legan, 'runner', 'current'))
  symlinkSync(process.execPath, join(hub.legan, 'node', 'bin', 'node'))
  let first = null
  await line('legan hub on starts the hub as a service of macOS', async () => { const { code } = await hub.run(['hub', 'on']); first = hub.hubPid(); return code === 0 && loaded() && alive(first) })
  await line('legan hub status says that it starts by itself', async () => (await hub.run(['hub', 'status'])).said.includes('It starts by itself'))
  await line('a request is answered through this hub', () => answered(asker).then(Boolean))
  await line('after its process was ended, the hub comes back by itself', async () => { process.kill(first, 'SIGKILL'); return until(() => { const pid = hub.hubPid(); return pid !== first && alive(pid) && hub.read('hub/live.json').address }, 60_000) })
  await line('a request is answered again, with nothing done on the other computer', () => until(() => answered(asker), 60_000).then(Boolean))
  await line('legan hub off ends the service, and it stays off', async () => { const pid = hub.hubPid(); const { code } = await hub.run(['hub', 'off']); await sleep(15_000); return code === 0 && !alive(pid) && !loaded() })
  spawnSync('launchctl', ['bootout', service])
}

for (const at of [asker, hub]) at.runner?.child.kill('SIGTERM')
await line('no process of the two computers is left', () => until(() => !mine().length))
for (const child of own) child.kill('SIGKILL')
await backend.close?.()
provider.close()
provider.closeAllConnections()
await line('no file that both computers wrote holds the provider’s key, but the hub’s account file', () => {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter(one => one.isFile()).map(one => join(one.parentPath, one.name)).filter(file => realpathSync(file) === file)
  const holding = files.filter(file => readFileSync(file, 'latin1').includes(KEY))
  return holding.length === 1 && holding[0] === join(hub.legan, 'hub', 'accounts.json')
})
rmSync(folder, { recursive: true, force: true })
console.log(`\n${red ? `${red} not passed` : 'all passed'}`)
process.exit(red ? 1 : 0)
