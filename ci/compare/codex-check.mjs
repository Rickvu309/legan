import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { signedInCodex } from '../../runner/install/codex-tools-check.mjs'
import { startService } from './service.mjs'
import { output } from './shared.mjs'

const [codex, name] = [resolve(process.argv[2]), process.argv[3]]
const work = mkdtempSync(join(homedir(), 'codex-check-'))
const own = join(work, 'own')
mkdirSync(own)
process.env.CODEX_HOME = own
for (const key of Object.keys(process.env)) if (/^(OPENAI|CODEX_(?!HOME))/.test(key)) delete process.env[key]
const version = (await output(codex, ['--version'])).trim().split(' ').at(-1)
const { watchAccounts } = await import('../../runner/accounts.mjs')
const { legan } = await import('../../runner/home.mjs')
const { askCodex } = await import('../../runner/codex-app.mjs')
writeFileSync(join(own, 'auth.json'), await signedInCodex())
const service = await startService(join(work, 'service.jsonl'))
for (const [what, config] of Object.entries({ nothing: '', keyring: 'cli_auth_credentials_store = "keyring"\n', auto: 'cli_auth_credentials_store = "auto"\n', file: 'cli_auth_credentials_store = "file"\n', address: 'openai_base_url = "https://ai.example.com/v1"\n' })) {
  writeFileSync(join(own, 'config.toml'), `chatgpt_base_url = "${service.url}/codex/backend-api"\n${config}`)
  const began = performance.now()
  const [account, read] = await askCodex(codex, work, ['account/read', { refreshToken: false }], ['config/read', { includeLayers: false }]) ?? []
  const shown = read?.config && Object.fromEntries(['cli_auth_credentials_store', 'model_provider', 'openai_base_url', 'chatgpt_base_url', 'profile', 'experimental_thread_config_endpoint'].map(key => [key, read.config[key]]))
  console.log(`CODEX CHECK ${name} ${version} ${what}: ${Math.round(performance.now() - began)} ms, account ${account?.account?.type}, config ${JSON.stringify(shown)}`)
}
writeFileSync(join(own, 'config.toml'), `chatgpt_base_url = "${service.url}/codex/backend-api"\n`)
const accounts = watchAccounts({ commands: { codex }, home: legan(join(work, 'home')), open: agent => agent === 'codex', versionOf: () => version })
await accounts.check()
console.log(`CODEX CHECK ${name} ${version} first check: ${JSON.stringify(accounts.report()?.map(({ method, fingerprint }) => [method, !!fingerprint]))}`)
const { method, fingerprint } = accounts.report().find(({ agent }) => agent === 'codex')
await new Promise(done => setTimeout(done, 3500))
const times = []
for (let i = 0; i < 21; i++) {
  const began = performance.now()
  const problem = await accounts.problem('codex', { method, fingerprint })
  times.push(Math.round(performance.now() - began))
  if (problem) console.log(`CODEX CHECK ${name} ${version} PROBLEM ${problem.reason}`)
}
const [first, ...rest] = times
rest.sort((a, b) => a - b)
console.log(`CODEX CHECK ${name} ${version} times: first ${first} ms, then 20: ${rest[0]} / ${rest[10]} / ${rest[19]} ms`)
process.exit()
