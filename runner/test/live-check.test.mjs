import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { variablesOf } from '../live-check.mjs'

test('the check by hand keeps the person’s Claude Code, and names no other agent that is there', t => {
  const home = mkdtempSync(join(tmpdir(), 'legan-by-hand-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const kept = { HOME: '/made-up', PATH: '/made-up/bin', LEGAN_CLAUDE: '/made-up/claude', CLAUDE_CONFIG_DIR: '/made-up/settings' }
  const { LEGAN_CODEX: codex, LEGAN_GROK: grok, ...others } = variablesOf(home, { ...kept, LEGAN_HOME: '/made-up/.legan', LEGAN_CODEX: '/made-up/codex', LEGAN_GROK: '/made-up/grok', GROK_HOME: 'x', GROK_AUTH_PATH: 'x', XAI_API_KEY: 'x', Grok_Made_Up: 'x' })
  assert.deepEqual(others, { ...kept, LEGAN_HOME: home })
  assert.deepEqual([codex, grok], ['no-codex', 'no-grok'].map(name => join(home, name)))
  assert.deepEqual([codex, grok].map(path => existsSync(path)), [false, false])
})

test('the check by hand starts the runner only with those variables', () => {
  const text = readFileSync(new URL('../live-check.mjs', import.meta.url), 'utf8')
  assert.deepEqual(text.match(/^.*\bprocess\.env\b.*$/gm), ['export const variablesOf = (home, env = process.env) => ({'])
  assert.deepEqual(text.match(/\bspawn\(.*$/gm), ["spawn(process.execPath, [CLI, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })"])
  assert.match(text, /^ {2}const env = variablesOf\(home\)$/m)
})
