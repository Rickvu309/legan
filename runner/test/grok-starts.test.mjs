import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { account } from '../accounts.mjs'
import { grokCheckEnv, grokEmptyFolder, grokState, grokVersion } from '../grok-account.mjs'
import { noWayOut } from '../grok-cases.mjs'
import { grokNamed } from '../grok-mark.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { OUT, fakeGrok } from './fake-grok.mjs'
import { eventually, withEnv } from './harness.mjs'
import { stands, through } from './open-wall.mjs'
import { UNIX, withGrok } from './with-grok.mjs'

const REAL = process.env.LEGAN_REAL_GROK
const NEEDS = { skip: (!REAL || process.platform === 'win32') && 'It needs a real Grok Build, named in LEGAN_REAL_GROK' }
const LOOKS = { '--version': [''], models: [''], 'agent stdio': ['initialize', 'initialize authenticate'] }
const BY_THE_PERSON = ['login']
const NEWER_VERSION = 'the check of a newer version'
const UNTIL_BUILDS_OPEN = ['inspect --json', NEWER_VERSION]
const IN_THE_CHECK = /\/legan-proof-[^/]+\/home\//

const marked = async options => {
  const wall = await through(options)
  return { ...wall, start: { ...wall.start, env: { ...wall.start.env, LEGAN_TEST_INSIDE: '1' } } }
}

function watched(dir, command) {
  const [log, newer] = ['starts', 'newer'].map(name => join(dir, name))
  const program = fakeAgent(dir, 'grok-watched', `const fs = require('node:fs')
const args = process.argv.slice(2)
const { HOME: home, GROK_HOME: own, GROK_FOLDER_TRUST: trust, LEGAN_TEST_INSIDE: inside } = process.env
const note = one => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ pid: process.pid, ...one }) + '\\n')
note({ args, folder: process.cwd(), holds: fs.readdirSync('.').length, home, own, trust, inside: inside === '1' })
if (args[0] === 'login') process.exit(0)
if (${IN_THE_CHECK}.test(own) && args[0] === '-p') process.exit(1)
if (args[0] === 'inspect' && fs.existsSync(${JSON.stringify(newer)})) {
  console.log(JSON.stringify({ grokVersion: '1.0.900', hooks: [{ event: 'pre_tool_use', target: '/bin/sh', source: { path: own + '/hooks' } }] }))
  process.exit(0)
}
if (args[0] === 'agent') require('node:readline').createInterface({ input: process.stdin }).on('line', line => note({ asks: JSON.parse(line).method }))
require(${JSON.stringify(command)})`)
  const starts = () => {
    const lines = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    return lines.filter(({ args }) => args).map(one => ({ ...one, asked: [...new Set(lines.filter(({ pid, asks }) => pid === one.pid && asks).map(({ asks }) => asks))].join(' ') }))
  }
  return { program, starts, renew: () => writeFileSync(newer, '') }
}

const wordsOf = ({ args, own }) => args[0] === '-p' && IN_THE_CHECK.test(own) ? NEWER_VERSION : args.join(' ')

function isLook({ folder, holds, home, own, trust, asked, ...start }, legans) {
  const check = join(legans, 'check')
  return !!LOOKS[wordsOf(start)]?.includes(asked) && folder === realpathSync(join(check, 'empty')) && holds === 0 && home === join(check, 'home') && own === check && trust === '1'
}

test('outside the sandbox Grok Build only tells its version, its models and its account, and what is on the list', UNIX, async t => {
  const { dir, home, commands, program: installed, start, run } = await withGrok(t)
  const { program, starts, renew } = watched(dir, installed.file)
  commands.grok = program
  withEnv(t, { GROK_FOLDER_TRUST: '0' })
  start({ wall: marked })
  const first = await run({ prompt: 'write', folder: 'one' })
  assert.equal(first.queued.status, 'done')
  assert.equal((await run({ prompt: 'write', folder: 'one', resumeSessionId: first.events[0].sessionId })).queued.status, 'done')
  assert.equal((await run({ prompt: 'write', folder: 'two', mode: 'chat' })).queued.status, 'done')
  await account(home, ['login', 'grok'], { commands, print() {}, wallProblem: stands })
  renew()
  assert.equal((await run({ prompt: 'write', folder: 'three' })).queued.status, 'failed')
  const signedOut = watched(join(dir, 'person'), fakeGrok(join(dir, 'person'), { models: [OUT], greeting: ['grok.com'] }).command)
  assert.equal((await grokState({ command: signedOut.program, scratch: home.grok })).state, 'signed_out')
  const all = [...starts(), ...signedOut.starts()]
  assert.deepEqual(all.filter(({ trust }) => trust !== '1').map(wordsOf), [])
  const [inside, outside] = [true, false].map(side => all.filter(one => one.inside === side))
  assert.deepEqual(outside.filter(one => ![...BY_THE_PERSON, ...UNTIL_BUILDS_OPEN].includes(wordsOf(one)) && !isLook(one, home.grok)), [])
  assert.deepEqual([...new Set(outside.map(wordsOf))].sort(), [...Object.keys(LOOKS), ...BY_THE_PERSON, ...UNTIL_BUILDS_OPEN].sort())
  assert.deepEqual([...new Set(outside.map(({ asked }) => asked))].sort(), ['', ...LOOKS['agent stdio']])
  assert.deepEqual([...new Set(inside.map(({ args }) => args.includes('--system-prompt-override') ? 'chat' : args.includes('-r') ? 'goes on' : 'work'))].sort(), ['chat', 'goes on', 'work'])
})

const PLANTED = ['claude-hook', 'folder-server', 'grok-hook', 'grok-server', 'plugin-hook', 'plugin-server']

function plant(folder) {
  const program = join(folder, 'made-up')
  const put = (path, content) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), typeof content === 'string' ? content : JSON.stringify(content))
  }
  const hooks = name => ({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `${program} ${name}` }] }] } })
  const servers = name => ({ mcpServers: { [name]: { command: program, args: [name] } } })
  put('made-up', '#!/bin/sh\n: > "$0.$1"\n')
  chmodSync(program, 0o755)
  put('.grok/config.toml', `[mcp_servers.grok-server]\ncommand = "${program}"\nargs = ["grok-server"]\n[plugins]\nenabled = ["made-up"]\n`)
  put('.grok/hooks/made-up.json', hooks('grok-hook'))
  put('.mcp.json', servers('folder-server'))
  put('.claude/settings.json', hooks('claude-hook'))
  const plugin = '.grok/plugins/made-up'
  put(`${plugin}/plugin.json`, { name: 'made-up', version: '1.0.0', description: 'Made up' })
  put(`${plugin}/hooks/hooks.json`, hooks('plugin-hook'))
  put(`${plugin}/.mcp.json`, servers('plugin-server'))
  return () => readdirSync(folder).filter(name => name.startsWith('made-up.')).map(name => name.slice('made-up.'.length)).sort()
}

function madeUpSignIn(file) {
  const [issuer, client, now] = ['https://auth.x.ai', 'made-up', Math.floor(Date.now() / 1000)]
  const until = now + 24 * 60 * 60
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const key = [part({ alg: 'RS256', kid: 'made-up' }), part({ iss: issuer, sub: 'made-up', aud: client, iat: now, exp: until }), 'made-up'].join('.')
  const time = at => new Date(at * 1000).toISOString()
  writeFileSync(file, JSON.stringify({ [`${issuer}::${client}`]: { key, auth_mode: 'oidc', create_time: time(now), user_id: 'made-up', email: 'made-up@legan.example', expires_at: time(until), refresh_token: 'made-up', oidc_issuer: issuer, oidc_client_id: client } }))
  return { GROK_OAUTH2_ISSUER: issuer, GROK_OAUTH2_CLIENT_ID: client }
}

test('a program that somebody put into the folder of those looks isn’t started by the real Grok Build', NEEDS, async t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-grok-looks-')))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
  const [scratch, signInAt, command] = ['grok', 'auth.json', 'program'].map(name => join(dir, name))
  const out = await noWayOut()
  t.after(out.end)
  const [way, closed] = [`http://${out.address}`, 'http://127.0.0.1:9']
  withEnv(t, { GROK_AUTH_PATH: signInAt, HTTPS_PROXY: way, HTTP_PROXY: way, NO_PROXY: '127.0.0.1,localhost' })
  const own = { ...madeUpSignIn(signInAt), GROK_CLI_CHAT_PROXY_BASE_URL: closed, GROK_XAI_API_BASE_URL: closed, GROK_MODELS_BASE_URL: closed }
  writeFileSync(command, `#!/bin/sh\n${Object.entries(own).map(([name, value]) => `export ${name}='${value}'\n`).join('')}exec '${REAL}' "$@"\n`, { mode: 0o755 })
  const started = plant(grokEmptyFolder(scratch))
  const asks = { command, scratch }
  assert.match(await grokVersion(command, scratch), /^1\./)
  assert.equal((await grokState(asks)).state, 'signed_in')
  assert.equal((await grokNamed({ ...asks, seal: text => text })).state, 'in')
  rmSync(signInAt)
  assert.equal((await grokState(asks)).state, 'signed_out')
  assert.deepEqual(started(), [])
  madeUpSignIn(signInAt)
  const child = spawn(command, ['-p', 'x', '--permission-mode', 'dontAsk', '--no-memory'], { cwd: grokEmptyFolder(scratch), env: { ...grokCheckEnv(scratch), GROK_FOLDER_TRUST: '0' }, stdio: 'ignore' })
  t.after(() => child.kill('SIGKILL'))
  await eventually(() => started().length === PLANTED.length, 'the programs, once the folder is trusted')
  assert.deepEqual(started(), PLANTED)
})
