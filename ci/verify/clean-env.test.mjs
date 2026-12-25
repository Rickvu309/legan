import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { cleanEnv } from '../acceptance/clean-env.mjs'
import { runnerEnv } from './core/runners.mjs'

const CI = join(import.meta.dirname, '..')
const STARTED_BY_A_RUNNER = ['acceptance/agent.mjs', 'verify/factory/claude.mjs']
const STARTS_ONLY_THE_SUPERVISOR = ['verify/core/stack-control.mjs']
const START = /\b(?:spawn|spawnSync|execFile|execFileSync|fork)\(\s*(?!['"`)])/g
const PROGRAM = /\bcli\b|bin\/legan|claude|codex/i
const RUNNER = /runner\/cli\.mjs|\.legan\/bin\/legan/

function callAt(text, from) {
  let depth = 0
  for (let at = text.indexOf('(', from); at < text.length; at++) {
    if (text[at] === '(') depth++
    if (text[at] === ')' && --depth === 0) return text.slice(from, at + 1)
  }
  return text.slice(from)
}

function past(text) {
  const calls = [...text.matchAll(START)].map(({ index }) => callAt(text, index))
  const starts = calls.filter(call => PROGRAM.test(call))
  if (!starts.length && !(calls.length && RUNNER.test(text))) return []
  return [
    ...(/^import \{[^}]*\bcleanEnv\b[^}]*\} from '[^']*clean-env\.mjs'/m.test(text) && /\bcleanEnv\(/.test(text) ? [] : ['does not take its variables from cleanEnv']),
    ...(/\.\.\.\s*process\.env(?![.[\w])|\bentries\(process\.env\)|\benv: process\.env(?![.[\w])/.test(text) ? ['hands down the whole environment'] : []),
    ...(starts.some(call => !/\benv\b/i.test(call)) ? ['starts a program without env'] : []),
  ]
}

test('every journey that starts a runner or an agent takes its variables from cleanEnv', () => {
  const files = readdirSync(CI, { recursive: true }).map(path => path.replaceAll('\\', '/')).filter(path => /\.mjs$/.test(path) && !/\.(?:ui-)?test\.mjs$|(?:^|\/)node_modules\//.test(path) && ![...STARTED_BY_A_RUNNER, ...STARTS_ONLY_THE_SUPERVISOR].includes(path))
  const texts = files.map(path => [path, readFileSync(join(CI, path), 'utf8')])
  assert.deepEqual(texts.flatMap(([path, text]) => past(text).map(why => `ci/${path} ${why}`)), [])
  const using = texts.filter(([, text]) => /\bcleanEnv\(/.test(text)).map(([path]) => path)
  for (const path of ['acceptance.mjs', 'verify/core/runners.mjs', 'verify/core/supervisor.mjs', 'verify/factory/world.mjs', 'outcome/drive.mjs', 'outcome/rubric.mjs', 'ops/runners.mjs']) assert.ok(using.includes(path), path)
})

test('a journey that starts one with variables of its own is found', () => {
  const uses = "import { cleanEnv } from './acceptance/clean-env.mjs'\n"
  const start = env => `spawn(process.execPath, [join(repo, 'runner/cli.mjs'), 'start'], { ${env} })\n`
  assert.deepEqual(past(uses + start('env: { ...cleanEnv(), HOME: home }')), [])
  assert.deepEqual(past("spawnSync('git', ['status'], { env: { ...process.env } })"), [])
  for (const text of [
    start('env: { ...process.env, HOME: home }'),
    start("env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^CLAUDE/.test(key)))"),
    uses + start('env: { ...cleanEnv(), ...process.env }'),
    uses + start('env: { ...cleanEnv() }') + start("cwd: home"),
    "const cli = join(root, 'runner/cli.mjs')\nspawnSync(process.execPath, [cli, 'pair'], { env })",
    'spawn(claude(), args, { env: process.env })',
    "const program = join(home, '.legan/bin/legan')\nrun(program)\nfunction run(command) { spawnSync(command, [], { env: process.env }) }",
  ]) assert.notDeepEqual(past(text), [], text)
})

test('a runner and its agent get nothing the session set, and all that the journey sets', t => {
  const planted = ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_HOME', 'CLAUDECODE', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_MADE_UP', 'LEGAN_TOKEN', 'ACCEPTANCE_REAL_CLAUDE', 'Anthropic_Made_Up']
  const before = { ...process.env }
  t.after(() => { for (const name of planted) if (name in before) process.env[name] = before[name]; else delete process.env[name] })
  for (const name of planted) process.env[name] = 'made up'
  const left = env => Object.keys(env).filter(name => /^(?:ANTHROPIC|OPENAI|CODEX|CLAUDE|LEGAN|ACCEPTANCE)/i.test(name)).sort()
  assert.deepEqual(left(cleanEnv()), [])
  assert.equal(cleanEnv().PATH, process.env.PATH)
  for (const real of [true, false]) {
    const env = runnerEnv('/made-up', '/made-up/claude', { real })
    assert.deepEqual(left(env), ['LEGAN_CLAUDE', 'LEGAN_CODEX', 'LEGAN_HOME'])
    assert.equal(env.HOME, real ? before.HOME : '/made-up')
  }
})
