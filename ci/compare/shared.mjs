import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export async function until(check, what, ms = 90_000) {
  for (const end = performance.now() + ms; ; await sleep(50)) {
    const found = await check()
    if (found) return found
    if (performance.now() > end) throw new Error(`Timed out after ${ms} ms waiting for ${what}.`)
  }
}

export function output(command, args, options = {}) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 180_000, ...options })
  let [out, wrong] = ['', '']
  child.stdout.on('data', part => { out += part })
  child.stderr.on('data', part => { wrong += part })
  return new Promise((done, failed) => child.on('error', failed).on('close', code => code === 0 ? done(out) : failed(new Error(`${command} ${args.join(' ')} exited ${code}: ${`${wrong.slice(0, 700)} … ${out.slice(-700)}`}`))))
}

export function putClaude(bin, { real, service, email }) {
  mkdirSync(bin, { recursive: true })
  const path = join(bin, 'claude')
  const status = JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email, orgId: '00000000-0000-4000-8000-000000000001', orgName: 'Made up', subscriptionType: 'max' })
  writeFileSync(path, `#!/bin/sh\ncase " $* " in *" auth status "*) echo '${status}'; exit 0;; esac\nexport ANTHROPIC_BASE_URL=${service} CLAUDE_CODE_OAUTH_TOKEN=made-up ENABLE_TOOL_SEARCH=true CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 DISABLE_AUTOUPDATER=1\nexec ${real} "$@"\n`)
  chmodSync(path, 0o755)
  return path
}

export async function putCodex(home, { real, service }) {
  const { signedInCodex } = await import('../../runner/install/codex-tools-check.mjs')
  const at = join(home, '.codex')
  mkdirSync(at, { recursive: true })
  mkdirSync(join(home, 'bin'), { recursive: true })
  writeFileSync(join(at, 'auth.json'), signedInCodex())
  writeFileSync(join(at, 'config.toml'), `model_provider = "stand"\nchatgpt_base_url = "${service}/codex/backend-api"\n[model_providers.stand]\nname = "stand"\nbase_url = "${service}/codex/v1"\nwire_api = "responses"\nrequires_openai_auth = true\n`)
  symlinkSync(real, join(home, 'bin/codex'))
  return real
}

export const withoutOwn = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ANTHROPIC|CLAUDE|CODEX|OPENAI|GITHUB_|ACTIONS_|RUNNER_|LEGAN_|T3)/.test(name)))
