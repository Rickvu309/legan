import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { ADDRESS_QUESTIONS, codexAddress, codexRules } from '../codex-address.mjs'
import { codexReplies } from '../codex-app.mjs'

const HOST = 'ai.example.net'
const ELSEWHERE = { host: HOST, custom: false }
const TO_OPENAI = 'openai_base_url = "https://api.openai.com/v1"'
const TO_HOST = `openai_base_url = "https://${HOST}/v1"`
const COMPANY = '/etc/codex'
const provider = (id, lines) => [`model_provider = "${id}"`, `[model_providers.${id}]`, 'name = "Made up"', ...lines].join('\n')

export const OWN_CASES = [
  { title: 'no settings', settings: '', wanted: null, answers: true },
  { title: 'OpenAI by name', settings: TO_OPENAI, wanted: null, answers: true },
  { title: 'an empty address', settings: 'openai_base_url = ""', wanted: null, answers: true },
  { title: 'another address', settings: TO_HOST, wanted: ELSEWHERE, answers: true },
  { title: 'a provider with planted keys', settings: provider('PLANTED-id', [`base_url = "https://PLANTED-name:PLANTED-secret@${HOST}/PLANTED-path?key=PLANTED-query"`, 'experimental_bearer_token = "PLANTED-token"']), wanted: ELSEWHERE, answers: true },
  { title: 'a provider without an address', settings: provider('mine', []), wanted: null, answers: true },
  { title: 'a model on the computer', settings: 'model_provider = "ollama"', wanted: { host: 'localhost:11434', custom: false }, answers: true },
  { title: 'a cloud without an address', settings: 'model_provider = "amazon-bedrock"', wanted: undefined },
  { title: 'a provider that is not there', settings: 'model_provider = "gone"', wanted: undefined },
  { title: 'an address by -c above the settings', settings: TO_OPENAI, flags: ['-c', TO_HOST], wanted: ELSEWHERE, answers: true },
]
const COMPANY_CASES = [
  { file: 'config.toml', text: TO_HOST, title: 'the settings of the whole computer, below the person’s', settings: TO_OPENAI, wanted: ELSEWHERE, answers: true },
  { file: 'config.toml', text: TO_HOST, title: 'the settings of the whole computer alone', settings: '', wanted: ELSEWHERE, answers: true },
  { file: 'managed_config.toml', text: TO_HOST, title: 'the company’s settings above the person’s', settings: TO_OPENAI, wanted: ELSEWHERE, answers: true },
  { file: 'managed_config.toml', text: TO_OPENAI, title: 'the company’s settings bring the person’s back to OpenAI', settings: TO_HOST, wanted: null, answers: true },
  { file: 'requirements.toml', text: `allowed_model_providers = ["company"]\n[model_providers.company]\nname = "Made up"\nbase_url = "https://${HOST}/v1"`, title: 'a company rule with a provider of its own', settings: '', wanted: ELSEWHERE, answers: true, decided: true, notIn: ['0.139.0'] },
  { file: 'requirements.toml', text: 'allowed_model_providers = ["openai"]', title: 'a company rule that allows only OpenAI', settings: TO_HOST, wanted: null, answers: true, decided: true, notIn: ['0.139.0'] },
  { file: 'requirements.toml', text: provider('company', [`base_url = "https://${HOST}/v1"`]), title: 'a company rule that names one provider', settings: TO_OPENAI, wanted: undefined, answers: true, decided: true, notIn: ['0.139.0'] },
  { file: 'requirements.toml', text: `[model_providers.company]\nname = "Made up"\nbase_url = "https://${HOST}/v1"`, title: 'a company rule that only describes a provider', settings: '', wanted: null, answers: true, notIn: ['0.139.0'] },
]

const shellWord = text => `'${text.replaceAll("'", "'\\''")}'`
const shown = value => value === undefined ? 'not known' : JSON.stringify(value)

export async function look({ program, folder, title, settings, flags = [], wanted, answers = false, decided = false }) {
  const [home, command] = [join(folder, 'home'), join(folder, 'codex')]
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, 'config.toml'), `${settings}\n`)
  const variables = { PATH: process.env.PATH, HOME: home, CODEX_HOME: home, TMPDIR: home }
  writeFileSync(command, `#!/bin/sh\nexec env -i ${[...Object.entries(variables).map(([name, value]) => `${name}=${value}`), program, ...flags].map(shellWord).join(' ')} "$@"\n`, { mode: 0o755 })
  const replies = await codexReplies({ answerMs: 30_000 })(command, home, ...ADDRESS_QUESTIONS)
  const said = replies?.map(({ result }) => result)
  const ruled = codexRules(replies?.[1])
  const seen = codexAddress(said ?? [], {})
  const answered = !!said?.[0] && !!said?.[1]
  const right = isDeepStrictEqual(seen, wanted) && (!answers || (answered && ruled === decided))
  const layers = said?.[0]?.layers?.map(layer => layer?.name?.type).join(' > ')
  return { right, line: `${right ? 'pass' : 'FAIL'}  ${title}: ${shown(seen)}${right ? '' : `, wanted ${shown(wanted)}`} (${answered ? `layers ${layers}` : 'no full answer'}${ruled ? ', the company decides' : ''})` }
}

async function main() {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') {
    console.error('This check writes company settings for the whole computer, so it runs only on a machine that GitHub made for one job.')
    process.exit(64)
  }
  const open = Object.values(networkInterfaces()).flat().some(({ internal }) => !internal)
  if (open) {
    console.error('The network is not blocked, so no Codex was started.')
    process.exit(65)
  }
  assert.ok(!existsSync(COMPANY), `${COMPANY} is already here, so nothing was started`)
  const sudo = (...args) => execFileSync('sudo', ['-n', ...args], { stdio: ['ignore', 'ignore', 'inherit'] })
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-address-')))
  const programs = process.argv.slice(2).map(given => [given.slice(0, given.indexOf('=')), given.slice(given.indexOf('=') + 1)])
  const lookAll = async (cases, round) => {
    for (const [version, program] of programs) {
      const some = cases.filter(({ notIn = [] }) => !notIn.includes(version))
      const found = await Promise.all(some.map((one, i) => look({ ...one, program, folder: join(dir, version, `${round}-${i}`) })))
      for (const { right, line } of found) {
        if (!right) process.exitCode = 1
        console.log(line.replace('  ', `  Codex ${version}, `))
      }
    }
  }
  try {
    await lookAll(OWN_CASES, 'own')
    for (const [i, one] of COMPANY_CASES.entries()) {
      const from = join(dir, `company-${i}.toml`)
      writeFileSync(from, `${one.text}\n`)
      try {
        sudo('mkdir', COMPANY)
        sudo('cp', from, join(COMPANY, one.file))
        sudo('chmod', '-R', 'a+rX', COMPANY)
        await lookAll([one], `company-${i}`)
      } finally {
        sudo('rm', '-f', join(COMPANY, one.file))
        sudo('rmdir', COMPANY)
      }
    }
    for (const [version] of programs) console.log(`Every place was looked at with Codex ${version}.`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (import.meta.main) await main()
