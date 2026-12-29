import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { cleanEnv } from '../acceptance/clean-env.mjs'
import { runnerEnv } from './core/runners.mjs'
import { makeComputer } from './factory/bench.mjs'

const CI = join(import.meta.dirname, '..')
const STARTED_BY_A_RUNNER = ['acceptance/agent.mjs', 'verify/factory/claude.mjs']
const STARTS_ONLY_THE_SUPERVISOR = ['verify/core/stack-control.mjs']
const REAL_WHEN = {
  'acceptance.mjs': ['!options.standIn'],
  'outcome/drive.mjs': ['true'],
  'outcome/rubric.mjs': ['true'],
  'verify/core/runners.mjs': ["record.standIn === 'real'", "standIn === 'real'"],
  'verify/core/supervisor.mjs': ['!!options.claude'],
}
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

function around(text, index) {
  let [from, depth] = [index, 0]
  while (from > 0 && (text[--from] !== '{' || depth--)) if (text[from] === '}') depth++
  let to = index
  for (depth = 0; to < text.length && (text[to] !== '}' || depth--); to++) if (text[to] === '{') depth++
  return text.slice(from, to + 1)
}

const computersIn = text => [...text.matchAll(/\bLEGAN_CODEX\s*:/g)].map(({ index }) => around(text, index))
const namesNoGrok = computer => /\bLEGAN_GROK: join\(\w+, 'no-grok'\)/.test(computer)

function realWhen(text) {
  const calls = [...text.matchAll(/\b(?:cleanEnv|runnerEnv)\(/g)].map(({ index }) => callAt(text, index)).filter(call => /\breal\b/.test(call))
  const named = [...text.matchAll(/^\s*(?:const|let|var) real = (.+)$/gm)].map(([, when]) => when)
  return [...new Set(calls.flatMap(call => /\breal: ([^,}]+?)\s*[,}]/.exec(call)?.[1] ?? (named.length ? named : ['no switch'])))].sort()
}

const programs = () => readdirSync(CI, { recursive: true }).map(path => path.replaceAll('\\', '/')).filter(path => /\.mjs$/.test(path) && !/\.(?:ui-)?test\.mjs$|(?:^|\/)node_modules\//.test(path)).map(path => [path, readFileSync(join(CI, path), 'utf8')])

test('every journey that starts a runner or an agent takes its variables from cleanEnv', () => {
  const texts = programs().filter(([path]) => ![...STARTED_BY_A_RUNNER, ...STARTS_ONLY_THE_SUPERVISOR].includes(path))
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

test('only a run that is asked for a real agent keeps the names of a sign-in, by its own switch', () => {
  assert.deepEqual(Object.fromEntries(programs().map(([path, text]) => [path, realWhen(text)]).filter(([, when]) => when.length)), REAL_WHEN)
  assert.deepEqual(realWhen('cleanEnv()\ncleanEnv(env)'), [])
  assert.deepEqual(realWhen('cleanEnv(process.env, { real: true })'), ['true'])
  assert.deepEqual(realWhen('const real = !options.standIn\ncleanEnv(process.env, { real })'), ['!options.standIn'])
  assert.deepEqual(realWhen('cleanEnv(process.env, { real })'), ['no switch'])
})

test('a runner and its agent get nothing the session set, and all that the journey sets; a real one also gets the sign-in its caller set, and no more', t => {
  const planted = ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'CODEX_API_KEY', 'CODEX_HOME', 'CODEX_HOME_MADE_UP', 'CLAUDECODE', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_MADE_UP', 'LEGAN_TOKEN', 'ACCEPTANCE_REAL_CLAUDE', 'GROK_AUTH_PATH', 'GROK_HOME', 'XAI_API_KEY', 'Anthropic_Made_Up']
  const signIn = ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'OPENAI_API_KEY', 'OPENAI_BASE_URL']
  const left = env => Object.keys(env).filter(name => /^(?:ANTHROPIC|OPENAI|CODEX|CLAUDE|LEGAN|ACCEPTANCE|GROK|XAI)/i.test(name)).sort()
  const clear = () => { for (const name of left(process.env)) delete process.env[name] }
  const before = { ...process.env }
  t.after(() => { clear(); for (const name of left(before)) process.env[name] = before[name] })
  clear()
  for (const name of planted) process.env[name] = 'made up'
  const own = ['LEGAN_CLAUDE', 'LEGAN_CODEX', 'LEGAN_GROK', 'LEGAN_HOME']
  const envs = real => [cleanEnv(process.env, { real }), runnerEnv('/made-up', '/made-up/claude', { real })].map(left)
  assert.deepEqual(left(cleanEnv()), [])
  assert.deepEqual(envs(false), [[], own])
  assert.deepEqual(envs(true), [['Anthropic_Made_Up', ...signIn].sort(), ['Anthropic_Made_Up', ...signIn, ...own].sort()])
  assert.equal(cleanEnv().PATH, process.env.PATH)
  for (const real of [true, false]) assert.equal(runnerEnv('/made-up', '/made-up/claude', { real }).HOME, real ? before.HOME : '/made-up')
  clear()
  process.env.OPENAI_API_KEY = 'made up'
  assert.deepEqual(envs(true), [['OPENAI_API_KEY'], [...own, 'OPENAI_API_KEY']])
})

test('every throwaway computer that names its Codex names a Grok Build that isn’t there', () => {
  const computers = programs().flatMap(([path, text]) => computersIn(text).map(computer => [path, computer]))
  assert.deepEqual(computers.map(([path]) => path).sort(), ['acceptance.mjs', 'outcome/drive.mjs', 'verify/core/runners.mjs', 'verify/factory/bench.mjs'])
  assert.deepEqual(computers.filter(([, computer]) => !namesNoGrok(computer)).map(([path]) => path), [])
  const [first, second] = ["{ ...{ HOME: home }, LEGAN_CODEX: join(home, 'no-codex'), LEGAN_GROK: join(home, 'no-grok') }", "{ LEGAN_CODEX: join(home, 'no-codex'), ...{ HOME: home } }"]
  assert.deepEqual(computersIn(`${first}\n${second}`), [first, second])
  assert.deepEqual([first, second].map(namesNoGrok), [true, false])
})

test('the Grok Build of a throwaway computer isn’t on the disk, with a real agent or without', t => {
  const home = mkdtempSync(join(tmpdir(), 'legan-no-grok-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const envs = [...[true, false].map(real => runnerEnv(home, join(home, 'claude'), { real })), makeComputer(join(home, 'computer'), { remotes: join(home, 'remotes') }).env]
  assert.deepEqual(envs.map(({ LEGAN_GROK: grok }) => typeof grok === 'string' && isAbsolute(grok) && !existsSync(grok)), [true, true, true])
})
