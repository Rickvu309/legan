import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { fakeBackend } from '../test/fake-backend.mjs'
import { fakeClaude } from '../test/fake-agents.mjs'
import { REMOVE } from '../test/remove.mjs'
import { buildInstall } from './build.mjs'
import { eventually, run, runnerPid, serveFiles } from './check.mjs'

const TASK = 'Legan runner'
const system32 = name => join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', name)
const POWERSHELL = system32('WindowsPowerShell\\v1.0\\powershell.exe')
const sleep = ms => new Promise(ok => setTimeout(ok, ms))
const bump = version => version.replace(/\d+$/, n => String(Number(n) + 1))
const show = text => { if (text.trim()) console.log(`    | ${text.trim().replaceAll('\n', '\n    | ')}`) }

export const elevated = () => spawnSync(system32('net.exe'), ['session'], { stdio: 'ignore' }).status === 0

export function taskState() {
  const out = spawnSync(system32('schtasks.exe'), ['/Query', '/TN', TASK, '/FO', 'CSV', '/NH'], { encoding: 'utf8' })
  if (out.status !== 0) return 'absent'
  return /"Running"/.test(out.stdout) ? 'running' : 'ready'
}

function taskXml() {
  return spawnSync(system32('schtasks.exe'), ['/Query', '/TN', TASK, '/XML'], { encoding: 'utf8' }).stdout
}

function grantees(path) {
  const { stdout } = spawnSync(system32('icacls.exe'), [path], { encoding: 'utf8' })
  return [...stdout.replace(path, '').matchAll(/^\s*([^:\r\n]+):\(/gm)].map(m => m[1].trim().toLowerCase())
}

function processes() {
  const query = "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress"
  const out = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', query], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, maxBuffer: 2 ** 26 })
  return JSON.parse(out.stdout || '[]')
}

let serial = 0
export async function asUser(work, { command, env = {}, timeoutMs = 300000 }) {
  const id = ++serial
  const out = join(work, `user-${id}.out`)
  const done = join(work, `user-${id}.done`)
  const wrapper = join(work, `user-${id}.cmd`)
  const lines = ['@echo off', ...Object.entries(env).map(([key, value]) => `set "${key}=${value}"`), `${command} > "${out}" 2>&1`, `(echo %ERRORLEVEL%)> "${done}"`]
  writeFileSync(wrapper, lines.join('\r\n') + '\r\n')
  const runas = spawnSync(system32('runas.exe'), ['/trustlevel:0x20000', `"${system32('cmd.exe')} /d /c ${wrapper}"`], { encoding: 'utf8', windowsVerbatimArguments: true })
  try {
    try {
      await eventually(() => existsSync(done) && readFileSync(done, 'utf8').trim() !== '', `the command run as a standard user (${id})`, timeoutMs)
    } catch (error) {
      console.log(`    runas answered ${runas.status}: ${(runas.stdout + runas.stderr).trim()}`)
      if (existsSync(out)) show(readFileSync(out, 'utf8'))
      throw error
    }
    const output = readFileSync(out, 'utf8')
    show(output)
    return { status: Number(readFileSync(done, 'utf8').trim()), output }
  } finally {
    rmSync(wrapper, REMOVE)
  }
}

const piped = (url, shell = POWERSHELL) => `"${shell}" -NoProfile -NonInteractive -ExecutionPolicy Restricted -Command "try { irm '${url}' | iex } catch { Write-Host $_; exit 9 }; exit $LASTEXITCODE"`

async function main() {
  const { values } = parseArgs({ options: { keep: { type: 'boolean' } } })
  if (process.platform !== 'win32') throw new Error('This check runs on Windows. On macOS and Linux, run runner/install/check.mjs.')
  const home = homedir()
  const legan = join(home, '.legan')
  if (existsSync(legan)) throw new Error(`${legan} already exists. Run this on a computer without Legan on it.`)
  const work = mkdtempSync(join(tmpdir(), 'legan-install-check-'))
  const bin = join(home, '.local', 'bin')
  mkdirSync(bin, { recursive: true })
  fakeClaude(bin)
  const pwsh = spawnSync('where.exe', ['pwsh'], { encoding: 'utf8' }).stdout.split(/\r?\n/)[0].trim()

  const first = buildInstall(join(work, 'dist-1')).version
  const second = buildInstall(join(work, 'dist-2'), { version: bump(first) }).version
  const third = buildInstall(join(work, 'dist-3'), { version: bump(second) }).version
  const files = await serveFiles()
  files.use(join(work, 'dist-1'))
  const backend = await fakeBackend({ holdMs: 1000 })
  const env = { LEGAN_SERVER: backend.url, LEGAN_DOWNLOADS: files.url }
  const install = ({ code, path = 'install.ps1', shell } = {}) => asUser(work, { command: piped(`${files.url}/${path}`, shell), env: { ...env, ...(code && { LEGAN_CODE: code }) } })
  const launcher = join(legan, 'bin', 'legan.cmd')
  const results = []
  const step = async (name, body) => {
    const started = performance.now()
    console.log(`\n▶ ${name}`)
    await body()
    const secs = ((performance.now() - started) / 1000).toFixed(1)
    results.push(`ok  ${name} (${secs}s)`)
    console.log(`✔ ${name} (${secs}s)`)
  }
  let machineId

  try {
    await step('a download cut off halfway runs nothing', async () => {
      const { status } = await install({ code: backend.pairingCode(), path: 'truncated/install.ps1' })
      assert.notEqual(status, 0)
      assert.equal(existsSync(legan), false, 'nothing was written to ~/.legan')
      assert.equal(backend.machines.size, 0)
    })

    if (elevated()) {
      await step('run as administrator, it refuses and says why', async () => {
        const { status, output } = await run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', `try { irm '${files.url}/install.ps1' | iex } catch { exit 9 }; exit $LASTEXITCODE`], { ...process.env, ...env, LEGAN_CODE: backend.pairingCode() })
        assert.equal(status, 1)
        assert.match(output, /Legan runs as you, not as the administrator/)
        assert.equal(existsSync(legan), false)
        assert.equal(backend.machines.size, 0)
      })
    } else {
      console.log('\nThis session is not elevated, so the administrator refusal is not checked here.')
    }

    await step('a command with no code and nothing installed says to copy the whole command', async () => {
      const { status, output } = await install()
      assert.equal(status, 1)
      assert.match(output, /missing its connection code\. Copy the whole command from Legan/)
    })

    await step('install: one irm | iex in Windows PowerShell 5.1, under the Restricted execution policy, downloads, links and starts the hidden task', async () => {
      const code = backend.pairingCode()
      const started = performance.now()
      const { status, output } = await install({ code })
      console.log(`    install took ${((performance.now() - started) / 1000).toFixed(1)}s`)
      assert.equal(status, 0, output)
      assert.match(output, /Connected to Legan as .+\./)
      assert.match(output, /Claude Code: ready \(version 2\.1\.347\)\./)
      assert.match(output, new RegExp(`runner ${first.replaceAll('.', '\\.')} is running in the background\\. It starts by itself when you log in`))
      assert.ok(!output.includes(code), 'the code is never printed')
      const config = JSON.parse(readFileSync(join(legan, 'runner.json'), 'utf8'))
      assert.ok(!output.includes(config.token), 'the device token is never printed')
      const me = process.env.USERNAME.toLowerCase()
      for (const path of [legan, join(legan, 'runner.json')]) assert.deepEqual(grantees(path).map(g => g.split('\\').at(-1)), [me], `${path} is readable only by ${me}`)
      machineId = config.machineId
      await backend.until(() => backend.machines.get(machineId)?.polls > 0, 30000, 'the service to poll')
      assert.equal(backend.machines.get(machineId).version, first)
      const xml = taskXml()
      assert.match(xml, /<LogonTrigger>/)
      assert.doesNotMatch(xml, /HighestAvailable/, 'the task never asks for administrator rights')
      assert.match(xml, /<ExecutionTimeLimit>PT0S<\/ExecutionTimeLimit>/)
      assert.match(xml, /conhost\.exe<\/Command>\s*<Arguments>--headless /)
      assert.equal(taskState(), 'running')
      const all = processes()
      const runner = all.find(p => p.ProcessId === runnerPid(legan))
      const chain = []
      for (let p = runner; p && !chain.some(seen => seen.ProcessId === p.ProcessId); p = all.find(q => q.ProcessId === p.ParentProcessId)) chain.push(p)
      console.log(`    runner process chain: ${chain.map(p => p.Name).join(' < ')}`)
      assert.ok(chain.some(p => p.Name === 'conhost.exe' && /--headless/.test(p.CommandLine ?? '')), 'the runner lives under a headless console, so no window opens')
      const log = readFileSync(join(legan, 'runner.log'), 'utf8')
      assert.ok(!log.includes(config.token) && !log.includes(code), 'the log holds no code or token')
    })

    await step('the task takes a run and finishes it with the agent it found in .local\\bin', async () => {
      const run = backend.queueRun({ prompt: 'Write the note.', folder: 'install-check' })
      await backend.settled(run.id, 30000)
      assert.equal(run.status, 'done', JSON.stringify(backend.events(run.id)))
      assert.ok(existsSync(join(legan, 'tasks', 'install-check', 'note.md')))
    })

    await step('a killed runner is brought back', async () => {
      const pid = runnerPid(legan)
      assert.ok(pid, 'the runner holds its lock')
      process.kill(pid)
      await eventually(() => { const next = runnerPid(legan); return next && next !== pid }, 'a new runner process', 45000)
      const polls = backend.machines.get(machineId).polls
      await backend.until(() => backend.machines.get(machineId).polls > polls, 30000, 'polls from the new process')
    })

    await step('a used code says to copy a fresh command, and the existing link keeps working', async () => {
      const used = backend.pairingCode()
      const elsewhere = await fetch(`${backend.url}/api/runner/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: used, name: 'Elsewhere', os: 'Windows' }), signal: AbortSignal.timeout(30_000) })
      assert.equal(elsewhere.status, 200)
      const { status, output } = await install({ code: used })
      assert.equal(status, 1)
      assert.match(output, /This command has expired or was used already\. Copy a fresh command from Legan/)
      assert.equal(JSON.parse(readFileSync(join(legan, 'runner.json'), 'utf8')).machineId, machineId)
      await eventually(() => runnerPid(legan), 'the old service to run again')
      const polls = backend.machines.get(machineId).polls
      await backend.until(() => backend.machines.get(machineId).polls > polls, 30000, 'polls after the failed relink')
    })

    await step(`running the command again without a code${pwsh ? ', in PowerShell 7,' : ''} updates the runner and keeps the link`, async () => {
      files.use(join(work, 'dist-2'))
      const machines = backend.machines.size
      const { status, output } = await install({ shell: pwsh || POWERSHELL })
      assert.equal(status, 0, output)
      assert.match(output, new RegExp(`runner ${second.replaceAll('.', '\\.')} is running`))
      assert.equal(backend.machines.size, machines, 'no new computer was linked')
      assert.equal(realpathSync(join(legan, 'runner', 'current')), realpathSync(join(legan, 'runner', second)))
      assert.deepEqual(readdirSync(join(legan, 'runner')).sort(), [second, 'current'].sort())
      await backend.until(() => backend.machines.get(machineId).version === second, 30000, 'the new version to poll')
    })

    await step('a running runner updates itself, but only once no work is running', async () => {
      files.use(join(work, 'dist-3'))
      const pid = runnerPid(legan)
      process.kill(pid)
      await eventually(() => { const next = runnerPid(legan); return next && next !== pid }, 'a new runner process', 45000)
      const busy = backend.queueRun({ prompt: '[wait] keep working', folder: 'update-wait' })
      await backend.until(() => backend.events(busy.id).some(e => e.type === 'started'), 30000, 'the run to start')
      await eventually(() => readFileSync(join(legan, 'runner.log'), 'utf8').includes(`Downloaded Legan runner ${third}`), 'the update to download', 60000)
      await sleep(6000)
      assert.equal(backend.machines.get(machineId).version, second, 'the update waits for the run')
      assert.equal(busy.status, 'running')
      backend.askStop(busy.id)
      await backend.settled(busy.id, 30000)
      assert.equal(busy.status, 'stopped')
      await backend.until(() => backend.machines.get(machineId).version === third, 90000, 'the runner to update itself')
      assert.equal(realpathSync(join(legan, 'runner', 'current')), realpathSync(join(legan, 'runner', third)))
      assert.match(readFileSync(join(legan, 'runner.log'), 'utf8'), new RegExp(`Switching to Legan runner ${third.replaceAll('.', '\\.')}`))
    })

    await step('a home folder that is a junction works for a start, a recovery and an update', async () => {
      const storage = join(work, "Today's Dữ liệu")
      const alias = join(work, 'alias')
      mkdirSync(join(storage, 'bin'), { recursive: true })
      symlinkSync(storage, alias, 'junction')
      const start = join(alias, 'bin', 'start.mjs')
      cpSync(join(legan, 'bin', 'start.mjs'), start)
      const root = join(alias, 'runner')
      const current = join(root, 'current')
      cpSync(join(work, 'dist-2', 'runner', second), join(root, second), { recursive: true })
      symlinkSync(join(root, second), current, 'junction')
      const node = join(legan, 'node', 'node.exe')
      const startVersion = () => asUser(work, { command: `"${node}" "${start}" version`, env: { LEGAN_HOME: alias } })
      const expectVersion = async expected => {
        const result = await startVersion()
        assert.equal(result.status, 0)
        assert.equal(result.output.trim(), expected)
        assert.equal(realpathSync(current), realpathSync(join(storage, 'runner', expected)))
      }
      await expectVersion(second)
      rmdirSync(current)
      writeFileSync(join(root, 'last'), second)
      await expectVersion(second)
      const update = join(work, 'update.mjs')
      writeFileSync(update, `import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const [, , home, server, version] = process.argv
const { createUpdater } = await import(pathToFileURL(join(home, 'runner', 'current', 'update.mjs')))
const updater = createUpdater({ home: { home }, config: { server }, version, log: console.log })
if (!await updater.takeNow()) process.exit(1)
`)
      writeFileSync(join(root, 'last'), first)
      const result = await asUser(work, { command: `"${node}" "${update}" "${alias}" "${files.url}" "${second}"` })
      assert.equal(result.status, 0)
      assert.equal(readFileSync(join(root, 'last'), 'utf8'), second)
      await expectVersion(third)
      rmdirSync(current)
      const redirected = join(root, first)
      symlinkSync(join(root, third), redirected, 'junction')
      symlinkSync(redirected, current, 'junction')
      assert.match((await startVersion()).output, /install command/)
      rmdirSync(redirected)
      mkdirSync(redirected)
      symlinkSync(join(root, third), join(redirected, 'cli.mjs'), 'junction')
      assert.match((await startVersion()).output, /install command/)
      rmdirSync(current)
      rmdirSync(join(redirected, 'cli.mjs'))
      rmdirSync(alias)
    })

    await step('Windows recognizes the task with an apostrophe or Vietnamese letters in the folder name', async () => {
      const setup = readFileSync(join(legan, 'bin', 'legan-setup.ps1'), 'utf8')
      const match = setup.match(/function TaskUses\([^]*?^  }/m)[0]
      const script = `${match}
foreach ($folder in @("C:\\Today's files", "C:\\Dữ liệu")) {
  $cli = "$folder\\bin\\start.mjs"
  $old = "$folder\\runner\\current\\cli.mjs"
  $path = [Text.Encoding]::ASCII.GetString([Text.Encoding]::ASCII.GetBytes($folder))
  $task = "<Arguments>--headless node.exe &quot;$path\\bin\\start.mjs&quot; background</Arguments>"
  $legacy = "<Arguments>--headless node.exe $path\\runner\\current\\cli.mjs background</Arguments>"
  if (!(TaskUses $cli $task) -or !(TaskUses $old $legacy) -or (TaskUses $cli $legacy)) { exit 1 }
}
exit 0`
      const encoded = Buffer.from(script, 'utf16le').toString('base64')
      assert.equal((await asUser(work, { command: `"${POWERSHELL}" -NoProfile -NonInteractive -EncodedCommand ${encoded}` })).status, 0)
    })

    const root = join(legan, 'runner')
    const current = join(root, 'current')
    const active = join(root, third)
    const last = join(root, 'last')
    const staged = join(root, bump(third))
    const fourth = buildInstall(join(work, 'dist-4'), { version: bump(third) }).version
    cpSync(join(work, 'dist-4', 'runner', fourth), staged, { recursive: true })
    const helper = join(work, 'switch.mjs')
    writeFileSync(helper, `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const [, , home, staged] = process.argv
const current = join(home, 'runner', 'current')
const remove = fs.rmdirSync
fs.rmdirSync = path => {
  remove(path)
  if (path === current) process.exit(73)
}
syncBuiltinESMExports()
const { switchTo } = await import(pathToFileURL(join(current, 'update.mjs')))
switchTo({ home }, staged)
`)
    const task = (...args) => spawnSync(system32('schtasks.exe'), [...args, '/TN', TASK]).status
    const stop = async () => {
      const service = runnerPid(legan)
      const file = join(legan, 'background.pid')
      const background = existsSync(file) && Number(readFileSync(file, 'utf8'))
      const ids = [background, service].filter(Boolean)
      const live = () => processes().filter(p => ids.includes(p.ProcessId) && p.CommandLine?.toLowerCase().includes(legan.toLowerCase()))
      if (taskState() === 'running') assert.equal(task('/End'), 0)
      for (const p of live()) {
        try { process.kill(p.ProcessId) } catch (error) { if (error.code !== 'ESRCH') throw error }
      }
      await eventually(() => taskState() !== 'running' && !runnerPid(legan) && !live().length, 'the task and both processes to end')
    }
    const version = () => asUser(work, { command: `call "${launcher}" version` })
    const failures = []
    const routes = {
      task: 'the task starts the version that ran last',
      version: 'legan.cmd version answers from the version that ran last',
      restart: 'legan.cmd restart starts the version that ran last',
    }
    for (const [route, title] of Object.entries(routes)) {
      if (route !== 'restart') await stop()
      if (route === 'restart') {
        assert.equal(task('/Delete', '/F'), 0)
        assert.equal(taskState(), 'absent')
      }
      if (!existsSync(current)) symlinkSync(active, current, 'junction')
      assert.equal(realpathSync(current), realpathSync(active))
      writeFileSync(last, second)
      const interrupted = await asUser(work, { command: `"${join(legan, 'node', 'node.exe')}" "${helper}" "${legan}" "${staged}"` })
      assert.equal(interrupted.status, 73)
      assert.equal(lstatSync(current, { throwIfNoEntry: false }), undefined)
      assert.ok(!processes().some(p => p.CommandLine?.toLowerCase().includes(legan.toLowerCase())))
      try {
        await step(title, async () => {
          if (route === 'version') {
            const result = await version()
            assert.equal(result.status, 0)
            assert.equal(result.output.trim(), third)
          } else {
            const machine = backend.machines.get(machineId)
            const polls = machine.polls
            if (route === 'task') assert.equal(task('/Run'), 0)
            else assert.equal((await asUser(work, { command: `call "${launcher}" restart` })).status, 0)
            await backend.until(() => machine.polls > polls && machine.version === third, 30000, 'a fresh poll from the same computer')
          }
          assert.equal(realpathSync(current), realpathSync(active))
          assert.equal(readFileSync(last, 'utf8'), third)
        })
      } catch (error) {
        console.log(`Windows ${route}: ${error.message}`)
        failures.push(route)
      }
    }
    assert.deepEqual(failures, [])

    await step('a start uses only a version folder inside Legan’s own folder, and keeps the current version', async () => {
      await stop()
      writeFileSync(last, second)
      assert.equal((await version()).output.trim(), third)
      rmdirSync(current)
      const redirected = bump(fourth)
      symlinkSync(active, join(root, redirected), 'junction')
      try {
        for (const invalid of [redirected, third + '\n', '../runner/' + third]) {
          writeFileSync(last, invalid)
          const result = await version()
          assert.notEqual(result.status, 0)
          assert.match(result.output, /install command/)
          assert.equal(lstatSync(current, { throwIfNoEntry: false }), undefined)
        }
      } finally {
        rmdirSync(join(root, redirected))
        symlinkSync(active, current, 'junction')
      }
      assert.equal(JSON.parse(readFileSync(join(legan, 'runner.json'), 'utf8')).machineId, machineId)
      assert.ok(existsSync(join(legan, 'tasks', 'install-check', 'note.md')))
    })

    await step('running it again with a new code links again and retires the old link', async () => {
      const { status, output } = await install({ code: backend.pairingCode() })
      assert.equal(status, 0, output)
      const next = JSON.parse(readFileSync(join(legan, 'runner.json'), 'utf8')).machineId
      assert.notEqual(next, machineId)
      assert.equal(backend.machines.get(machineId).revoked, true)
      machineId = next
      await backend.until(() => backend.machines.get(machineId).polls > 0, 30000, 'the relinked service to poll')
    })

    await step('disconnecting in Legan stops it for good, even when the task starts again as at the next logon', async () => {
      backend.revoke()
      await eventually(() => !runnerPid(legan) && existsSync(join(legan, 'disconnected')), 'the runner to stop', 30000)
      await eventually(() => taskState() !== 'running', 'the task to end', 30000)
      const polls = backend.machines.get(machineId).polls
      spawnSync(system32('schtasks.exe'), ['/Run', '/TN', TASK], { stdio: 'ignore' })
      await sleep(15000)
      assert.equal(runnerPid(legan), null, 'nothing started it again')
      assert.equal(backend.machines.get(machineId).polls, polls)
      assert.equal(readFileSync(join(legan, 'runner.log'), 'utf8').match(/was disconnected in Legan, so the runner has stopped and will not start again by itself/g)?.length, 2)
      const restart = await asUser(work, { command: `call "${launcher}" restart` })
      assert.notEqual(restart.status, 0)
      assert.match(restart.output, /disconnected in Legan/)
      assert.equal(runnerPid(legan), null)
    })

    await step('uninstall reports a folder it cannot measure and leaves a junction in place', async () => {
      const root = mkdtempSync(join(work, 'folders-'))
      const tasks = join(root, 'tasks')
      const target = join(root, 'target')
      for (const folder of [tasks, target, join(root, 'work')]) mkdirSync(folder)
      for (const folder of [tasks, target]) writeFileSync(join(folder, 'sample'), 'saved')
      symlinkSync(target, join(root, 'unsent'), 'junction')
      const script = readFileSync(join(work, 'dist-1', 'install.ps1'), 'utf8')
      const remaining = script.match(/^  function Remaining\([^]*?^  }/m)[0]
      const notices = script.match(/^    Remaining .+$/gm).join('\n')
      const command = `$ErrorActionPreference = 'Stop'
$LeganHome = (Get-Location).Path
function Say($Text) { Write-Host $Text }
${remaining}
${notices}`
      const access = (...args) => assert.equal(spawnSync(system32('icacls.exe'), [tasks, ...args]).status, 0)
      access('/deny', '*S-1-1-0:(RD)')
      try {
        const result = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', command], { cwd: root, encoding: 'utf8', timeout: 30000 })
        assert.equal(result.status, 0, result.stderr)
        assert.match(result.stdout, /Your task folders are still in .*tasks\. They hold/)
        assert.doesNotMatch(result.stdout, /Build folders|Answers that|sample|about/)
      } finally {
        access('/remove:d', '*S-1-1-0')
      }
      assert.ok(lstatSync(join(root, 'unsent')).isSymbolicLink())
      assert.ok(lstatSync(join(root, 'work')).isDirectory())
      for (const folder of [tasks, target]) assert.equal(readFileSync(join(folder, 'sample'), 'utf8'), 'saved')
    })

    await step('uninstall removes the task and the runner, leaves no process behind, and keeps the task folders', async () => {
      mkdirSync(join(legan, 'hub'), { recursive: true })
      for (const name of ['hub-use.json', join('hub', 'accounts.json'), 'hub.log']) writeFileSync(join(legan, name), '{}')
      for (const name of ['accounts.key', 'accounts.shared-key', 'accounts.key.12.tmp', 'accounts.shared-key.12.tmp', 'hub-use.json.12.tmp']) writeFileSync(join(legan, name), 'made-up')
      mkdirSync(join(legan, 'work'), { recursive: true })
      writeFileSync(join(legan, 'work', 'sample'), 'saved')
      mkdirSync(join(legan, 'unsent'))
      writeFileSync(join(legan, 'unsent', 'run_1.txt'), 'made-up')
      const result = await asUser(work, { command: `call "${launcher}" uninstall` })
      assert.equal(result.status, 0, result.output)
      assert.match(result.output, /Legan is removed from this computer/)
      assert.match(result.output, /t store are still in .*unsent \(about .+\)\./)
      assert.match(result.output, /Your task folders are still in .*tasks/)
      assert.match(result.output, /Build folders are still in .*work \(about .+\).*Legan no longer cleans/)
      assert.equal(readFileSync(join(legan, 'work', 'sample'), 'utf8'), 'saved')
      assert.doesNotMatch(result.output, /cannot find the batch file|batch file cannot be found|cannot find the path/i)
      for (const name of ['hub-use.json', 'hub', 'hub.log']) assert.equal(existsSync(join(legan, name)), false, `${name} is gone`)
      await eventually(() => readdirSync(legan).sort().join() === 'tasks,unsent,work', 'the three folders to remain', 15000)
      assert.equal(taskState(), 'absent')
      const left = processes().filter(p => (p.CommandLine ?? '').toLowerCase().includes(legan.toLowerCase()))
      assert.deepEqual(left.map(p => `${p.Name} ${p.ProcessId}`), [], 'no Legan process is left')
    })

    console.log(`\n${results.join('\n')}\nAll ${results.length} install checks passed on ${process.platform}-${process.arch}.`)
  } catch (error) {
    for (const name of ['runner.log', 'runner-errors.log']) {
      const file = join(legan, name)
      if (existsSync(file)) console.log(`\n--- last lines of ${file}\n${readFileSync(file, 'utf8').trim().split('\n').slice(-40).join('\n')}`)
    }
    throw error
  } finally {
    if (existsSync(launcher)) await asUser(work, { command: `call "${launcher}" uninstall` }).catch(() => {})
    for (const name of ['claude.cmd', 'claude.js']) rmSync(join(bin, name), REMOVE)
    await backend.close()
    await files.close()
    if (!values.keep) try { rmSync(work, REMOVE) } catch (error) { console.log(`Couldn't remove ${work}: ${error.message}`) }
  }
}

if (import.meta.main) await main()
