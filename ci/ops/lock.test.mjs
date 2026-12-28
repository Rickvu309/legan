import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { MOVED, fakeTools, makeRepo, startPlatform } from './release/harness.mjs'

const OPS = join(import.meta.dirname, '../ops.mjs')
const CHANGING = [['deploy'], ['deploy', '--backend'], ['rollback', '--previous'], ['restart'], ['move', 'on'], ['move', 'off'], ['move', 'split'], ['move', 'next', 'on'], ['move', 'next', 'back'], ['move', 'next', 'ready']]
const PRINTING = [['status'], ['move'], ['deploy', '--dry-run'], ['rollback', '--previous', '--dry-run'], ['move', 'on', '--dry-run'], ['move', 'next', 'on', '--dry-run']]

async function setup(t) {
  const platform = await startPlatform()
  const repo = makeRepo({ backendOrigin: platform.backend })
  const moved = repo.commit(MOVED(platform), 'two addresses')
  platform.seed([repo.first, moved])
  platform.state.site = { commit: moved, dirty: false }
  const fakes = fakeTools(platform)
  const home = mkdtempSync(join(tmpdir(), 'legan-ops-home-'))
  const other = join(mkdtempSync(join(tmpdir(), 'legan-ops-other-')), 'work')
  repo.git('worktree', 'add', '--quiet', '--detach', other, moved)
  const children = []
  t.after(async () => {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }
    await platform.close()
    repo.remove()
    fakes.remove()
  })
  const watch = (child, command) => {
    children.push(child)
    let text = ''
    let result
    let failure
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { text += chunk })
    child.once('error', error => { failure = error })
    child.once('close', (code, signal) => { result = { code, signal, text } })
    const wait = async (what, ready) => {
      const deadline = performance.now() + 30_000
      for (;;) {
        const early = ready && (child.exitCode !== null || child.signalCode !== null)
        if (!failure && !early && (ready ? ready() : result)) return result
        if (failure || early || performance.now() >= deadline) {
          const why = failure ? 'Command failed' : early ? 'Process exited' : 'Timed out'
          const seen = { code: child.exitCode, signal: child.signalCode, controls: platform.state.controls, text }
          throw new Error(`${why} waiting for ${command} to ${what}. Saw: ${JSON.stringify(seen)}`, { cause: failure })
        }
        await new Promise(resolve => setTimeout(resolve, 20))
      }
    }
    return { child, wait, get ended() { return wait('close') } }
  }
  const start = (args, cwd = repo.work, limit = 'unlimited') => {
    const child = spawn('/bin/sh', ['-c', `ulimit -f ${limit}; exec "$@"`, 'sh', process.execPath, OPS, ...args, '--site-url', platform.site], { cwd, env: { ...fakes.env, HOME: home } })
    return watch(child, args.join(' '))
  }
  const file = join(home, '.config/legan/release.lock')
  const holding = async () => {
    const one = start(['move', 'on', '--settle-gap', '30'])
    await one.wait('send the move request', () => platform.state.controls.includes('move'))
    return one
  }
  return { platform, repo, fakes, home, other, file, start, holding, watch }
}

describe('the release lock', { concurrency: 4 }, () => {
  test('while one command changes the live site, a second one changes and reads nothing, from any checkout, and Ctrl-C gives the lock back', async t => {
    const { platform, other, file, start, holding } = await setup(t)
    const one = await holding()
    const held = JSON.parse(readFileSync(file, 'utf8'))
    assert.deepEqual([held.command.startsWith('node ci/ops.mjs move on'), held.pid], [true, one.child.pid])
    const before = platform.state.controls.length
    for (const { code, text } of await Promise.all(CHANGING.map(args => start(args, other).ended))) {
      assert.equal(code, 1, text)
      const [first, second, ...rest] = text.trimEnd().split('\n')
      assert.ok(first.startsWith(`refuse  ${held.command}, process ${held.pid}, holds the release lock since ${held.since}.`), text)
      assert.match(second, /^Nothing was changed\. Wait until it ends\. To get past it on purpose: stop it with Ctrl-C .*check that no upload is still running .* then remove the lock: rm '/)
      assert.deepEqual(rest, [])
    }
    for (const { text } of await Promise.all(PRINTING.map(args => start(args, other).ended))) assert.doesNotMatch(text, /release lock/)
    assert.equal(platform.state.controls.length, before)
    one.child.kill('SIGINT')
    const { code, text } = await one.ended
    assert.equal(code, 130, text)
    assert.match(text, /^Stopped with Ctrl-C\. An upload that had begun can still finish/m)
    assert.equal(existsSync(file), false)
  })

  test('a command that was killed leaves the lock, the next one names the line that removes it, and that line works', async t => {
    const { file, start, holding } = await setup(t)
    const one = await holding()
    one.child.kill('SIGKILL')
    await one.ended
    const { code, text } = await start(['restart', '--limit', '1']).ended
    assert.equal(code, 1, text)
    assert.match(text, new RegExp(`^refuse {2}node ci/ops\\.mjs move on .*, process ${one.child.pid}, holds the release lock`, 'm'))
    assert.match(text, /^Nothing was changed\. That process no longer runs, so it was cut off\. First check that no upload is still running/m)
    assert.ok(existsSync(file), 'it is never removed silently')
    execFileSync('/bin/sh', ['-c', text.match(/remove the lock: (rm '[^']+')/)[1]])
    const next = await start(['restart', '--limit', '1']).ended
    assert.doesNotMatch(next.text, /release lock/)
    assert.equal(existsSync(file), false)
  })

  test('the lock is given back at a normal end, after a refusal and after an error, and one that names no command stays', async t => {
    const { platform, repo, home, file, start } = await setup(t)
    assert.equal((await start(['move', 'on', '--settle-answers', '1', '--settle-gap', '0']).ended).code !== null, true)
    assert.equal(platform.state.move, 'on')
    assert.equal(existsSync(file), false)
    assert.equal((await start(['rollback', '--to', 'nonsense']).ended).code, 1)
    assert.equal(existsSync(file), false)
    writeFileSync(join(repo.work, 'site/package.json'), 'broken')
    const { code, text } = await start(['move', 'off']).ended
    assert.ok(code > 0 && /SyntaxError/.test(text), text)
    assert.equal(existsSync(file), false)
    writeFileSync(file, '')
    const unnamed = await start(['deploy'], home).ended
    assert.equal(unnamed.code, 1)
    assert.match(unnamed.text, /holds the release lock, and it does not say for which command/)
    assert.equal(existsSync(file), true)
  })

  test('a deploy refused by the day\'s count, or stopped by the daily limit, gives the lock back', async t => {
    const { platform, repo, file, home, fakes, watch } = await setup(t)
    repo.commit({ 'app/src/App.jsx': 'export const a = 7\n' })
    fakes.set({ token: 'stand-in-token' })
    const script = `import { existsSync } from 'node:fs'
import { run } from ${JSON.stringify(join(import.meta.dirname, 'deploy.mjs'))}
import { takeLock } from ${JSON.stringify(join(import.meta.dirname, 'release/lock.mjs'))}
const io = { out: line => console.log(line), err: line => console.log(line), env: process.env, cwd: process.cwd() }
if (!takeLock('deploy', [], io)) process.exit(9)
console.log('held ' + existsSync(${JSON.stringify(file)}))
process.exitCode = await run(['--site-url', ${JSON.stringify(platform.site)}], io, { cloudflare: ${JSON.stringify(platform.cloudflare)} })`
    for (const [state, said] of [[{ used: 99_500 }, /^refuse {2}Cloudflare counts 99,500 requests today/m], [{ used: 1200, limitAfter: 0 }, /^stopped .*Error 1027/m]]) {
      Object.assign(platform.state, state)
      const child = spawn(process.execPath, ['--input-type=module', '-e', script], { cwd: repo.work, env: { ...fakes.env, HOME: home } })
      const { code, text } = await watch(child, 'the deploy at the daily limit').ended
      assert.equal(code, 1, text)
      assert.match(text, /^held true$/m)
      assert.match(text, said)
      assert.equal(existsSync(file), false)
    }
  })

  test('a command does not remove a lock that another one has taken since', async t => {
    const { file, holding } = await setup(t)
    const one = await holding()
    writeFileSync(file, 'taken by another')
    one.child.kill('SIGINT')
    await one.ended
    assert.equal(readFileSync(file, 'utf8'), 'taken by another')
  })

  test('a lock that cannot be written is named with the reason and a way on, leaves nothing behind, and nothing live is touched', async t => {
    const { platform, file, start } = await setup(t)
    const folder = dirname(file)
    const refused = async (why, how, limit) => {
      const { code, text } = await start(['rollback', '--previous'], undefined, limit).ended
      assert.equal(code, 1, text)
      const [first, second, ...rest] = text.trimEnd().split('\n')
      assert.ok(first.startsWith(`refuse  the release lock ${file} cannot be written: `), text)
      assert.match(first, why)
      assert.match(second, /^Nothing was changed\. .*then this again\./)
      assert.match(second, how)
      assert.deepEqual(rest, [])
      assert.deepEqual(platform.state.controls, [])
    }
    await refused(/EFBIG/, /df -h and df -i/, 0)
    assert.equal(existsSync(file), false, 'no empty lock that would stop the next command')
    chmodSync(folder, 0o500)
    try {
      await refused(/EACCES/, /ls -ld/)
    } finally {
      chmodSync(folder, 0o700)
    }
    rmSync(folder, { recursive: true })
    writeFileSync(folder, 'a file where the folder belongs')
    await refused(/EEXIST|ENOTDIR/, /ls -ld/)
    rmSync(folder)
    mkdirSync(folder)
    assert.doesNotMatch((await start(['restart', '--limit', '1']).ended).text, /release lock/)
  })
})
