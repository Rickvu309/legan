import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { fakeAgent } from './fake-agents.mjs'

const RUNNER = join(import.meta.dirname, '..')
const GUARD = pathToFileURL(join(import.meta.dirname, 'start-nothing.mjs')).href
const IMPORT = 'await import(process.env.LEGAN_IMPORT); await new Promise(done => setTimeout(done, 50)); process.exit()'
const STARTS = {
  'keeper.mjs': 'It is started as a process of its own, to end the program it holds when the runner is gone.',
  'bench/runner-child.mjs': 'The benchmark forks it, and it runs a runner for the numbers.',
  'bench/fake-agent.mjs': 'The benchmark runs it in place of Claude Code and Codex.',
}

const scripts = ['.', 'bench', 'install'].flatMap(folder => readdirSync(join(RUNNER, folder)).filter(name => name.endsWith('.mjs')).map(name => folder === '.' ? name : `${folder}/${name}`)).sort()

async function guarded(file, args = ['--input-type=module', '-e', IMPORT]) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-import-'))
  try {
    const at = name => join(dir, name)
    for (const name of ['home', 'legan', 'tmp', 'bin']) mkdirSync(at(name))
    const found = at('found.txt')
    for (const name of ['claude', 'codex']) fakeAgent(at('bin'), name, `require('node:fs').appendFileSync(${JSON.stringify(found)}, '${name} ran\\n')`)
    const env = { PATH: at('bin'), HOME: at('home'), USERPROFILE: at('home'), LEGAN_HOME: at('legan'), TMPDIR: at('tmp'), TEMP: at('tmp'), TMP: at('tmp'), LEGAN_FOUND: found, LEGAN_IMPORT: pathToFileURL(file).href, ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }) }
    const { code, stderr } = await new Promise(done => execFile(process.execPath, ['--import', GUARD, ...args], { cwd: at('home'), env, timeout: 60000 }, (error, _, text) => done({ code: error ? error.code ?? error.signal : 0, stderr: text })))
    return { started: existsSync(found) ? readFileSync(found, 'utf8').trim().split('\n') : [], loaded: code === 0 ? true : stderr.trim().slice(0, 600) || `exit ${code}` }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('the guard of this test sees and refuses each way to start something', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-import-ways-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const ways = {
    'spawn claude': "import { spawn } from 'node:child_process'; spawn('claude', ['--version'])",
    'spawnSync claude': "import { spawnSync } from 'node:child_process'; spawnSync('claude')",
    'execFileSync claude': "import { execFileSync } from 'node:child_process'; try { execFileSync('claude') } catch {}",
    'fork': "import { fork } from 'node:child_process'; fork('x.mjs')",
    'listen': "import { createServer } from 'node:http'; createServer().listen(0, '127.0.0.1')",
    'connect': "import { request } from 'node:http'; request('http://127.0.0.1:9/').on('error', () => {})",
    'fetch http://127.0.0.1:9/': "await fetch('http://127.0.0.1:9/').catch(() => {})",
    'dgram bind': "import { createSocket } from 'node:dgram'; createSocket('udp4').bind(0)",
    'dns resolve4': "import { resolve4 } from 'node:dns'; resolve4('localhost', () => {})",
    'dns resolveTxt': "import { Resolver } from 'node:dns/promises'; await new Resolver().resolveTxt('localhost').catch(() => {})",
    'execve': "process.execve(process.execPath, [process.execPath, '--version'])",
    'worker': "import { Worker } from 'node:worker_threads'; new Worker('x', { eval: true })",
    'spawn later': "import { spawn } from 'node:child_process'; setTimeout(() => spawn('later'), 5)",
  }
  await Promise.all(Object.entries(ways).map(async ([way, code], at) => {
    const file = join(dir, `${at}.mjs`)
    writeFileSync(file, code)
    const { started } = await guarded(file)
    assert.equal(started.length, 1, `${way}: ${started}`)
    assert.ok(started[0].startsWith(way), `${way}: ${started}`)
  }))
})

test('a script of the runner starts nothing when it is only imported', async () => {
  assert.deepEqual(Object.keys(STARTS).filter(name => !scripts.includes(name)), [])
  const waiting = scripts.filter(name => !(name in STARTS))
  assert.ok(waiting.includes('live-check.mjs') && waiting.includes('cli.mjs'))
  const found = []
  await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, async () => {
    for (let name; (name = waiting.shift());) {
      const { started, loaded } = await guarded(join(RUNNER, name))
      if (started.length || loaded !== true) found.push({ name, started, loaded })
    }
  }))
  assert.deepEqual(found, [], 'Put the work behind `if (import.meta.main)`.')
})

test('a script that is run itself still does its work', async () => {
  for (const name of ['live-check.mjs', 'install/escape-check.mjs', 'install/build-check.mjs', 'install/read-check.mjs']) {
    const file = join(RUNNER, name)
    assert.notDeepEqual((await guarded(file, [file])).started, [], name)
  }
})
