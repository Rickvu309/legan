import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { onlyMadeUp } from './installer.mjs'

const UNIX = { skip: process.platform === 'win32' && 'the installer for Windows is another one' }
const script = readFileSync(new URL('../install/install.sh', import.meta.url), 'utf8')
const start = script.indexOf('legan_uninstall()')
const functions = script.slice(0, start).replace('@@NODE_CASES@@', '')
const body = script.slice(script.indexOf('{\n', start) + 2, script.indexOf('\n}', start))
const STAND_INS = `
LEGAN_OS=${process.platform === 'darwin' ? 'darwin' : 'linux'} LEGAN_PLIST=/dev/null/none LEGAN_UNIT_FILE=/dev/null/none
sleep() { echo wait >>"$WAITS"; }
legan_linger() { echo no; }
legan_stop_hub() { legan_say 'the hub is stopped'; }
legan_service_of_another() { return 1; }
legan_stop_service() { legan_say 'the service is stopped'; }
legan_forget() { :; }
`
const ID = '0b9f1c1e-2a3b-4c5d-8e9f-0123456789ab'
const RUN = `runs/12-${ID}`
const TALK = `conversations/${ID}`
const USED = `used/${ID}`
const KEPT = [`${RUN}/config.toml`, `${RUN}/hooks/legan.json`, `${RUN}/home/.cache/a`, `${TALK}/sessions/a/chat_history.jsonl`, `conversations/${ID.replace('0b', '1b')}/config.toml`, 'checked.json', `checked.json.${ID}.tmp`]

function computer(t, where = 'legan') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan uninstall-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const at = path => join(dir, path)
  const put = (...paths) => { for (const path of paths) { mkdirSync(dirname(at(path)), { recursive: true }); writeFileSync(at(path), path) } }
  const same = (...paths) => { for (const path of paths) assert.equal(readFileSync(at(path), 'utf8'), path) }
  const uninstall = (env = {}, more = '') => {
    onlyMadeUp(dir, [at('me'), at(where), ...Object.values(env)])
    return execFileSync('bash', ['-c', `set -Eeuo pipefail\n${functions}\n${STAND_INS}\n${more}\nuninstall() {\n${body}\n}\nuninstall`], { cwd: dir, env: { PATH: process.env.PATH, HOME: at('me'), LEGAN_HOME: at(where), WAITS: at('waits'), ...env }, encoding: 'utf8' })
  }
  mkdirSync(at('me'))
  mkdirSync(at(where), { recursive: true })
  return { dir, at, put, same, uninstall, keep: () => {
    put(...KEPT.map(path => `${where}/grok/${path}`), `${where}/grok/${USED}`)
    writeFileSync(at(`${where}/grok/${USED}`), '{"used":1798504000000}')
  } }
}

test('uninstall says before it starts that the kept conversations with Grok Build go, and removes them after the work has stopped', UNIX, t => {
  const here = computer(t)
  here.keep()
  const said = here.uninstall()
  assert.equal(existsSync(here.at('legan')), false)
  const lines = said.trim().split('\n')
  assert.match(lines[0], /^This also removes .*Grok Build/)
  assert.ok(lines[0].includes(here.at('legan/grok')))
  assert.equal(lines[1], 'the hub is stopped')
  assert.match(said, /^The conversations .*Grok Build.* gone too/m)
  assert.doesNotMatch(said, /Everything else/)
})

test('uninstall names the whole path of the folder, also where Legan was set to a short one', UNIX, t => {
  const here = computer(t)
  here.keep()
  onlyMadeUp(here.dir, [here.at('legan')])
  assert.ok(here.uninstall({}, 'LEGAN_HOME=legan').split('\n')[0].includes(` ${here.at('legan/grok')}. `))
  assert.equal(existsSync(here.at('legan')), false)
})

test('uninstall says nothing of Grok Build where Legan kept nothing for it', UNIX, t => {
  const here = computer(t)
  here.put('legan/runner.log')
  assert.doesNotMatch(here.uninstall(), /Grok/)
  assert.equal(existsSync(here.at('legan')), false)
  assert.equal(existsSync(here.at('waits')), false)
})

test('uninstall leaves the Grok Build of the person as it is, in its usual folder and in one of their own', UNIX, t => {
  for (const [where, env] of [['me/.grok', () => ({})], ['me/apart', at => ({ GROK_HOME: at('me/apart') })], ['legan/mine', at => ({ GROK_HOME: at('legan/mine') })]]) {
    const here = computer(t)
    here.keep()
    const own = ['auth.json', 'auth.json.lock', 'config.toml', 'checked.json', 'sessions/a/chat_history.jsonl', `${RUN}/a`, `${TALK}/sessions/a`].map(path => `${where}/${path}`)
    here.put(...own)
    here.uninstall(env(here.at))
    here.same(...own)
    assert.equal(existsSync(here.at('legan/grok')), false)
  }
})

test('uninstall keeps what is not Legan’s beside the kept conversations, and names the folder', UNIX, t => {
  const here = computer(t)
  here.keep()
  const others = ['auth.json', 'notes.txt', 'checked.json.old', 'mine/a.txt', 'runs/notes.txt', 'runs/mine/a.txt', 'runs/12-mine/a.txt', 'conversations/letter.txt', 'conversations/holiday/sessions/a', 'conversations/task_1-a/config.toml', 'conversations/a.b/sessions/a', 'used/notes', 'used/a/b.txt', `used/${ID.replace('0b', '2b')}`].map(path => `legan/grok/${path}`)
  here.put(...others)
  const said = here.uninstall()
  here.same(...others)
  assert.deepEqual([readdirSync(here.at('legan/grok/runs')).sort(), readdirSync(here.at('legan/grok/conversations')).sort()], [['12-mine', 'mine', 'notes.txt'], ['a.b', 'holiday', 'letter.txt', 'task_1-a']])
  assert.equal(said.split('\n').filter(line => line.startsWith('Everything else')).join('\n'), `Everything else in ${here.at('legan/grok')} is left as it is.`)
})

test('uninstall follows no link to or inside the kept conversations', UNIX, t => {
  for (const place of ['grok', 'grok/runs', 'grok/conversations', 'grok/used', `grok/${USED}`, `grok/${RUN}`, `grok/${TALK}`]) {
    const here = computer(t)
    const away = KEPT.concat('sessions/a', 'config.toml').map(path => `away/${path}`)
    here.put(...away, `away/${ID}`)
    writeFileSync(here.at(`away/${ID}`), '{"used":1}')
    mkdirSync(dirname(here.at(`legan/${place}`)), { recursive: true })
    symlinkSync(here.at('away'), here.at(`legan/${place}`))
    const said = here.uninstall()
    here.same(...away)
    assert.ok(existsSync(here.at(`away/${ID}`)), place)
    assert.equal(readdirSync(dirname(here.at(`legan/${place}`))).length, 1, place)
    assert.match(said, /^Everything else in /m, place)
  }
  const inside = computer(t)
  inside.keep()
  inside.put('away/a.txt', 'away/b.txt', 'away/closed/c.txt')
  chmodSync(inside.at('away/closed'), 0o500)
  symlinkSync(inside.at('away'), inside.at(`legan/grok/${TALK}/away`))
  symlinkSync(inside.at('away/closed'), inside.at(`legan/grok/${RUN}/closed`))
  linkSync(inside.at('away/b.txt'), inside.at(`legan/grok/${RUN}/b.txt`))
  inside.uninstall()
  inside.same('away/a.txt', 'away/b.txt', 'away/closed/c.txt')
  assert.throws(() => writeFileSync(inside.at('away/closed/new'), ''), process.getuid() ? /EACCES/ : undefined)
  chmodSync(inside.at('away/closed'), 0o700)
  assert.equal(existsSync(inside.at('legan')), false)
})

test('uninstall removes a kept folder that the program had closed', UNIX, t => {
  const here = computer(t)
  here.keep()
  for (const path of [`${TALK}/sessions/a`, `${RUN}/hooks`, RUN]) chmodSync(here.at(`legan/grok/${path}`), 0)
  const said = here.uninstall()
  assert.equal(existsSync(here.at('legan')), false, said)
})

test('uninstall says that the conversations are gone only when they are', UNIX, t => {
  const here = computer(t)
  here.keep()
  const said = here.uninstall({}, 'rm() { case "$*" in *conversations*) return 1 ;; esac; command rm "$@"; }')
  here.same(`legan/grok/${TALK}/sessions/a/chat_history.jsonl`)
  assert.doesNotMatch(said, /gone too/)
  assert.ok(said.includes(`Everything else in ${here.at('legan/grok')} is left as it is.`), said)
})

for (const program of ['keeper.mjs', 'cli.mjs']) test(`uninstall waits for work that has not ended, and leaves its folder while it goes on, seen by ${program}`, UNIX, async t => {
  const here = computer(t)
  here.keep()
  const file = 'legan/runner/0.2.0/' + program
  here.put(file)
  writeFileSync(here.at(file), 'setInterval(() => {}, 1000)\nconsole.log("on")\n')
  const work = spawn(process.execPath, [here.at(file), ...(program === 'cli.mjs' ? ['service'] : [])], { stdio: ['ignore', 'pipe', 'inherit'] })
  const ended = once(work, 'exit')
  t.after(() => work.kill('SIGKILL'))
  await once(work.stdout, 'data')
  const said = here.uninstall()
  here.same(...KEPT.map(path => `legan/grok/${path}`))
  assert.ok(readFileSync(here.at('waits'), 'utf8').split('\n').length > 10)
  assert.equal(work.exitCode, null)
  assert.ok(said.includes(`Work that Legan started may still be going on, so ${here.at('legan/grok')} is still there.`), said)
  assert.doesNotMatch(said, /gone too|Everything else/)
  work.kill('SIGKILL')
  await ended
  assert.match(here.uninstall(), /gone too/)
  assert.equal(existsSync(here.at('legan')), false)
})

test('uninstall does not wait for the work of another Legan', UNIX, async t => {
  const here = computer(t)
  here.keep()
  here.put('other/runner/0.2.0/keeper.mjs')
  writeFileSync(here.at('other/runner/0.2.0/keeper.mjs'), 'setInterval(() => {}, 1000)\nconsole.log("on")\n')
  const work = spawn(process.execPath, [here.at('other/runner/0.2.0/keeper.mjs')], { stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => work.kill('SIGKILL'))
  await once(work.stdout, 'data')
  here.uninstall()
  assert.deepEqual([existsSync(here.at('legan')), existsSync(here.at('waits'))], [false, false])
})

test('with Legan in the home folder, a folder of the person that is called grok stays', UNIX, t => {
  const here = computer(t, 'me')
  const own = ['me/grok/readme.md', 'me/grok/runs/one/a.txt', 'me/grok/conversations/two/a.txt']
  here.put(...own)
  const said = here.uninstall()
  here.same(...own)
  assert.doesNotMatch(said, /Grok Build/)
})

test('a folder with only what Legan kept for Grok Build is one of its own at an install', UNIX, t => {
  const here = computer(t)
  const others = () => { onlyMadeUp(here.dir, [here.at('me'), here.at('legan')]); return execFileSync('bash', ['-c', `${functions}\nLEGAN_OS=linux\nif legan_holds_others; then echo others; else echo own; fi`], { env: { PATH: process.env.PATH, HOME: here.at('me'), LEGAN_HOME: here.at('legan') }, encoding: 'utf8' }).trim() }
  here.keep()
  assert.equal(others(), 'own')
  here.put('legan/grok/readme.md')
  assert.equal(others(), 'others')
})

test('the uninstall on Windows leaves a folder of that name, because Legan makes none there', () => {
  const windows = readFileSync(new URL('../install/install.ps1', import.meta.url), 'utf8')
  const list = /foreach \(\$name in @\('runtime', ([^)]*)\)\)/.exec(windows.slice(windows.indexOf('function Uninstall')))[1]
  assert.match(list, /'proxy-sessions'/)
  assert.doesNotMatch(windows, /'grok/)
})
