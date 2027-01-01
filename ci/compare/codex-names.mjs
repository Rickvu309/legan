import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { signedInCodex } from '../../runner/install/codex-tools-check.mjs'

const codex = resolve(process.argv[2])
const own = mkdtempSync(join(homedir(), 'codex-names-'))
mkdirSync(join(own, 'work'))
const account = { id: 'made-up', account_id: 'made-up', account_user_id: 'made-up', user_id: 'made-up', name: null, structure: 'personal', plan_type: 'pro', is_default: true, role: 'account-owner', profile_picture_url: null, email: 'person@example.com' }
const ANSWERS = {
  nothing: null, empty: {},
  list: { accounts: [account], account_ordering: ['made-up'], default_account_id: 'made-up' },
  table: { accounts: { 'made-up': { account, entitlement: { subscription_plan: 'pro', has_active_subscription: true }, features: [] } }, account_ordering: ['made-up'], default_account_id: 'made-up' },
}
let now
let seen = []
const server = createServer((req, res) => {
  seen.push(`${req.method} ${req.url}`)
  req.resume()
  const answer = req.url.includes('accounts/check') ? now : null
  res.writeHead(answer ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(answer ?? {}))
}).listen(0, '127.0.0.1')
await once(server, 'listening')
writeFileSync(join(own, 'auth.json'), signedInCodex())
writeFileSync(join(own, 'config.toml'), `chatgpt_base_url = "http://127.0.0.1:${server.address().port}/backend-api"\n`)
for (const [name, answer] of Object.entries(ANSWERS)) {
  now = answer
  seen = []
  const child = spawn(codex, ['-c', 'features.plugins=false', 'app-server'], { cwd: join(own, 'work'), env: { ...process.env, CODEX_HOME: own, RUST_LOG: 'warn,codex_backend_client=debug,codex_login=debug,codex_app_server=debug' } })
  let wrong = ''
  child.stderr.on('data', part => { wrong += part })
  const say = one => child.stdin.write(`${JSON.stringify(one)}\n`)
  const answered = new Promise(done => createInterface({ input: child.stdout }).on('line', line => {
    const one = JSON.parse(line)
    if (one.id === 1) { say({ method: 'initialized' }); say({ id: 2, method: 'account/read', params: { refreshToken: false } }) }
    if (one.id === 2) done(line)
  }))
  say({ id: 1, method: 'initialize', params: { clientInfo: { name: 'legan', version: '1' } } })
  const line = await Promise.race([answered, new Promise(done => setTimeout(done, 8000, 'no answer'))])
  console.log(`CODEX NAMES ${name}: ${line.slice(0, 500)} | asked ${JSON.stringify(seen)}`)
  for (const one of wrong.split('\n').filter(one => /account|decode|missing|invalid|error/i.test(one)).slice(0, 6)) console.log(`CODEX NAMES ${name} says ${one.slice(0, 400)}`)
  child.kill()
}
process.exit()
