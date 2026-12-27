import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { rulesNow } from '../accounts.mjs'

const TOKEN = 'made-up-token'
const WORKSPACE = 'made-up-workspace'
const COMPANY = '[model_providers.company]\nname = "Made up"\nbase_url = "https://ai.example.net/v1"'
const CASES = [
  { title: 'nothing', status: 200, rule: '', wanted: false },
  { title: 'one provider', status: 200, rule: `model_provider = "company"\n${COMPANY}`, wanted: true },
  { title: 'a list of providers', status: 200, rule: 'allowed_model_providers = ["openai"]', wanted: true },
  { title: 'only what a provider is', status: 200, rule: COMPANY, wanted: false },
  { title: 'an error', status: 500, rule: '', wanted: undefined },
]

const part = value => Buffer.from(JSON.stringify(value)).toString('base64url')
const idToken = () => [part({ alg: 'none', typ: 'JWT' }), part({ email: 'made-up@example.org', 'https://api.openai.com/auth': { chatgpt_plan_type: 'enterprise', chatgpt_user_id: 'made-up-person', chatgpt_account_id: WORKSPACE } }), Buffer.from('made-up').toString('base64url')].join('.')
const shellWord = text => `'${text.replaceAll("'", "'\\''")}'`

async function cloud({ status, rule }) {
  let asked = 0
  const server = createServer((req, res) => {
    const known = req.url === '/backend-api/wham/config/bundle' && req.headers.authorization === `Bearer ${TOKEN}`
    if (known) asked++
    res.writeHead(known ? status : 404, { 'content-type': 'application/json' })
    res.end(JSON.stringify(known && rule ? { requirements_toml: { enterprise_managed: [{ id: 'made-up', name: 'Made up', contents: rule }] } } : {}))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { address: `http://127.0.0.1:${server.address().port}/backend-api`, asked: () => asked, close: () => { server.close(); server.closeAllConnections() } }
}

async function look({ version, program, folder, title, wanted, ...answer }) {
  const { address, asked, close } = await cloud(answer)
  const [home, tasks, command] = ['home', 'tasks', 'codex'].map(name => join(folder, name))
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, 'config.toml'), `cli_auth_credentials_store = "file"\nchatgpt_base_url = "${address}"\n`)
  writeFileSync(join(home, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', OPENAI_API_KEY: null, tokens: { id_token: idToken(), access_token: TOKEN, refresh_token: 'made-up', account_id: WORKSPACE }, last_refresh: new Date().toISOString() }), { mode: 0o600 })
  const variables = { PATH: process.env.PATH, HOME: home, CODEX_HOME: home, TMPDIR: home, NO_PROXY: '127.0.0.1' }
  writeFileSync(command, `#!/bin/sh\nexec env -i ${[...Object.entries(variables).map(([name, value]) => `${name}=${value}`), program].map(shellWord).join(' ')} "$@"\n`, { mode: 0o755 })
  try {
    const ruled = await rulesNow({ command, home: { tasks }, version })
    const right = ruled === wanted && asked() > 0
    if (!right) process.exitCode = 1
    console.log(`${right ? 'pass' : 'FAIL'}  Codex ${version}, its cloud says ${title}: ${ruled}${right ? '' : `, wanted ${wanted}`} (its cloud was asked ${asked()} times)`)
  } finally {
    close()
  }
}

async function main() {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') {
    console.error('This check starts the real Codex with a made-up sign-in, so it runs only on a machine that GitHub made for one job.')
    process.exit(64)
  }
  if (Object.values(networkInterfaces()).flat().some(({ internal }) => !internal)) {
    console.error('The network is not blocked, so no Codex was started.')
    process.exit(65)
  }
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-cloud-')))
  try {
    await Promise.all(process.argv.slice(2).flatMap(given => {
      const [version, program] = [given.slice(0, given.indexOf('=')), given.slice(given.indexOf('=') + 1)]
      return CASES.map((one, i) => look({ ...one, version, program, folder: join(dir, version, String(i)) }))
    }))
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
  }
}

if (import.meta.main) await main()
