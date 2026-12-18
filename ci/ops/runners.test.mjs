import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { processes } from '../verify/core/homes.mjs'
import { run } from './runners.mjs'

const TOKEN = 'planted-device-token'

function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-runners-test-')))
  const root = join(dir, 'acc')
  const realHome = join(dir, 'me')
  mkdirSync(root)
  mkdirSync(realHome)
  const children = []
  t.after(() => {
    for (const child of children) child.kill('SIGKILL')
    rmSync(dir, { recursive: true, force: true })
  })
  const lines = []
  const asked = []
  const io = { out: l => lines.push(l), err: l => lines.push(l), env: { PATH: process.env.PATH, HOME: realHome, XDG_CONFIG_HOME: join(realHome, '.config') }, cwd: dir, ask: async q => { asked.push(q); return false } }
  const home = (name, { live = false, forgets = true, launcher = true, stops = true } = {}) => {
    const h = join(root, name)
    mkdirSync(join(h, '.legan/bin'), { recursive: true })
    mkdirSync(join(h, '.legan/runner/current'), { recursive: true })
    writeFileSync(join(h, '.legan/runner.json'), JSON.stringify({ server: 'https://legan.app', machineId: 'mach_1', name: `${name}-computer`, token: TOKEN }))
    writeFileSync(join(h, '.legan/tasks.bin'), Buffer.alloc(2048))
    if (launcher) {
      writeFileSync(join(h, '.legan/bin/legan'), [
        '#!/bin/sh',
        '[ "$1" = uninstall ] || exit 64',
        `[ "$HOME" = "${h}" ] || exit 9`,
        '[ -z "$XDG_CONFIG_HOME" ] || exit 8',
        stops ? 'pid=$(cat "$HOME/.legan/background.pid" 2>/dev/null) && kill "$pid"' : 'true',
        forgets ? 'echo "Legan no longer lists this computer."' : 'echo "Couldn\'t tell Legan to forget this computer (offline). Remove it in Legan (Settings, Computers)."',
        'rm -rf "$HOME/.legan/bin" "$HOME/.legan/runner" "$HOME/.legan/runner.json"',
        'echo "Legan is removed from this computer."',
      ].join('\n') + '\n', { mode: 0o755 })
    }
    if (live) {
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', join(h, '.legan/runner/current/cli.mjs'), 'background'], { stdio: 'ignore' })
      children.push(child)
      writeFileSync(join(h, '.legan/background.pid'), String(child.pid))
    }
    return h
  }
  mkdirSync(join(root, 'not-a-runner'))
  return { dir, root, io, lines, asked, home, text: () => lines.join('\n'), children }
}

async function until(check) {
  for (let i = 0; i < 40 && !(await check()); i++) await new Promise(r => setTimeout(r, 50))
}

test('a runner started with only its environment pointing at the home is live, as runner down sees it', async t => {
  const s = setup(t)
  const h = s.home('env-home')
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', env: { PATH: process.env.PATH, HOME: h, LEGAN_HOME: join(h, '.legan') } })
  s.children.push(child)
  await until(async () => (await processes()).some(p => p.pid === child.pid))
  assert.equal(await run(['list', '--root', s.root], s.io), 0)
  assert.match(s.text(), new RegExp(`live +env-home +.*pid ${child.pid}`))
})

test('runners list shows each throwaway home, its state, size and computer, never the token', async t => {
  const s = setup(t)
  s.home('ask-home')
  const live = s.home('telegram-home', { live: true })
  await until(async () => (await processes()).some(p => p.args.includes(`${live}/.legan/`)))
  assert.equal(await run(['list', '--root', s.root], s.io), 0)
  assert.match(s.text(), /dead +ask-home +\d\.\d KB, computer "ask-home-computer"/)
  assert.match(s.text(), new RegExp(`live +telegram-home +\\d\\.\\d KB, pid ${s.children[0].pid}, computer "telegram-home-computer"`))
  assert.match(s.lines.at(-1), /^2 throwaway homes under .*: 1 live, 1 dead, \d\.\d KB$/)
  assert.doesNotMatch(s.text(), new RegExp(TOKEN))
  assert.doesNotMatch(s.text(), /not-a-runner/)
})

test('a process that only names the home is not a runner', async t => {
  const s = setup(t)
  const h = s.home('doc-home')
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', '--keep', h], { stdio: 'ignore' })
  s.children.push(child)
  await until(async () => (await processes()).some(p => p.pid === child.pid))
  assert.equal(await run(['list', '--root', s.root], s.io), 0)
  assert.match(s.text(), /dead +doc-home/)
})

test('runners sweep uninstalls and deletes dead homes, asks before a live one and keeps named ones', async t => {
  const s = setup(t)
  const dead = s.home('ask-home')
  const offline = s.home('mail-home', { forgets: false })
  const kept = s.home('runner-home')
  const live = s.home('telegram-home', { live: true })
  await until(async () => (await processes()).some(p => p.args.includes(`${live}/.legan/`)))
  assert.equal(await run(['sweep', '--root', s.root, '--keep', 'runner-home'], s.io), 1)
  assert.equal(existsSync(dead), false)
  assert.equal(existsSync(offline), false)
  assert.equal(existsSync(kept), true)
  assert.equal(existsSync(live), true)
  assert.equal(s.asked.length, 1)
  assert.match(s.text(), /removed +ask-home +\d\.\d KB, Legan forgot its computer/)
  assert.match(s.text(), /removed +mail-home +\d\.\d KB, its computer "mail-home-computer" may still be listed/)
  assert.match(s.text(), /skipped +telegram-home +running, pid \d+; not touched/)
  assert.match(s.text(), /action +computers +remove in Legan, Settings, Computers: "mail-home-computer"/)
  assert.match(s.lines.at(-1), /^swept .*: 2 removed \(\d\.\d KB freed\), 1 kept, 1 skipped, 0 failed$/)
  assert.equal(existsSync(join(s.root, 'not-a-runner')), true)
  assert.doesNotMatch(s.text(), new RegExp(TOKEN))
})

test('runners sweep --yes stops a live runner through its own uninstall', async t => {
  const s = setup(t)
  const live = s.home('telegram-home', { live: true })
  await until(async () => (await processes()).some(p => p.args.includes(`${live}/.legan/`)))
  assert.equal(await run(['sweep', '--root', s.root, '--yes'], s.io), 0)
  assert.equal(existsSync(live), false)
  assert.equal(s.asked.length, 0)
  assert.equal((await processes()).some(p => p.args.includes(`${live}/.legan/`)), false)
})

test('runners sweep does not delete a home whose runner survives uninstall', async t => {
  const s = setup(t)
  const stuck = s.home('stuck-home', { live: true, launcher: false })
  await until(async () => (await processes()).some(p => p.args.includes(`${stuck}/.legan/`)))
  assert.equal(await run(['sweep', '--root', s.root, '--yes'], s.io), 1)
  assert.equal(existsSync(stuck), true)
  assert.match(s.text(), /failed +stuck-home +pid \d+ is running and the home has no launcher to uninstall with; not deleted/)
})

test('runners sweep keeps a home whose runner outlives its uninstall', async t => {
  const s = setup(t)
  const h = s.home('card-home', { live: true, stops: false })
  await until(async () => (await processes()).some(p => p.args.includes(`${h}/.legan/`)))
  assert.equal(await run(['sweep', '--root', s.root, '--yes'], s.io), 1)
  assert.equal(existsSync(h), true)
  assert.match(s.text(), /failed +card-home +pid \d+ is still running after uninstall; not deleted/)
})

test('runners sweep --dry-run changes nothing', async t => {
  const s = setup(t)
  const dead = s.home('ask-home')
  assert.equal(await run(['sweep', '--root', s.root, '--dry-run'], s.io), 0)
  assert.equal(existsSync(join(dead, '.legan/bin/legan')), true)
  assert.match(s.text(), /would +ask-home +uninstall and delete/)
})

test('runners sweep skips a home with a login service file', async t => {
  const s = setup(t)
  const h = s.home('service-home')
  mkdirSync(join(h, '.config/systemd/user'), { recursive: true })
  writeFileSync(join(h, '.config/systemd/user/legan-runner.service'), '')
  assert.equal(await run(['sweep', '--root', s.root], s.io), 0)
  assert.equal(existsSync(h), true)
  assert.match(s.text(), /skipped +service-home +it has a login service file/)
})

test('runners refuse your home folder or one above it as the root', async t => {
  const s = setup(t)
  assert.equal(await run(['sweep', '--root', s.dir], s.io), 2)
  assert.match(s.lines.at(-1), /^Refusing /)
  s.lines.length = 0
  assert.equal(await run(['list', '--root', '/'], s.io), 2)
  assert.equal(await run(['sweep'], s.io), 2)
})
