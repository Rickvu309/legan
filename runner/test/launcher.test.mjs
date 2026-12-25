import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import { pathToFileURL } from 'node:url'
import { buildInstall } from '../install/build.mjs'
import { quotedByBash } from '../launcher.mjs'
import { eventually, NO_TAILSCALE, setup } from './harness.mjs'

const POSIX = { skip: process.platform === 'win32' && 'Windows has another command' }
const dist = mkdtempSync(join(tmpdir(), 'legan-launcher-dist-'))
after(() => rmSync(dist, { recursive: true, force: true }))
const runner = join(dist, 'runner', buildInstall(dist).version)
const { renewLauncher } = await import(pathToFileURL(join(runner, 'launcher.mjs')).href)
const { command } = await import(pathToFileURL(join(runner, 'uninstaller.mjs')).href)

const quoted = (folder, locale = 'C') => execFileSync('bash', ['-c', 'printf %q "$1"', '-', folder], { encoding: 'utf8', env: { PATH: process.env.PATH, LC_ALL: locale } })
const earlier = folder => `#!/usr/bin/env bash
export LEGAN_HOME=${folder}
case "\${1:-}" in
  uninstall) exec bash "$LEGAN_HOME/bin/legan-setup" --uninstall ;;
  restart) exec bash "$LEGAN_HOME/bin/legan-setup" --restart ;;
esac
exec "$LEGAN_HOME/node/bin/node" "$LEGAN_HOME/runner/current/cli.mjs" "$@"
`

function computer(t, name = '.legan') {
  const dir = mkdtempSync(join(tmpdir(), 'legan-launcher-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = join(dir, name)
  const file = join(home, 'bin/legan')
  mkdirSync(join(home, 'bin'), { recursive: true })
  const lines = []
  return { dir, home, file, lines, renew: () => renewLauncher({ home }, line => lines.push(line)) }
}

for (const locale of ['C', 'C.UTF-8']) test(`the command from an earlier setup is brought up to date once, whatever its folder is called (${locale})`, POSIX, async t => {
  for (const name of ['.legan', 'My Legan', "it's", 'a"b', 'a$x`&;()<>!{}*[]?^,|\\y#~=:%@+', ...(process.platform === 'linux' ? ['Dữ liệu', "ü's x", '日本'] : [])]) {
    const here = computer(t, name)
    const folder = quoted(here.home, locale)
    writeFileSync(here.file, earlier(folder), { mode: 0o700 })
    await here.renew()
    assert.deepEqual(here.lines, ['bin/legan is up to date.'], name)
    assert.equal(readFileSync(here.file, 'utf8'), `#!/usr/bin/env bash\nexport LEGAN_HOME=${folder}\n${command}`)
    assert.equal(statSync(here.file).mode & 0o777, 0o700)
    assert.deepEqual(readdirSync(join(here.home, 'bin')), ['legan'])
    const { ino, mtimeMs } = statSync(here.file)
    await here.renew()
    assert.deepEqual([statSync(here.file).ino, statSync(here.file).mtimeMs, here.lines.length], [ino, mtimeMs, 1], name)
  }
})

test('bash writes a folder in one of two ways, and one with a control character is left to the person', () => {
  assert.deepEqual(quotedByBash('/home/ada/.legan'), ['/home/ada/.legan'])
  assert.deepEqual(quotedByBash("/a b/it's"), ["/a\\ b/it\\'s"])
  assert.deepEqual(quotedByBash("/ü's x"), ["/ü\\'s\\ x", "$'/\\303\\274\\'s x'"])
  assert.deepEqual(quotedByBash('/a\tb'), [])
})

test('a command that is not as Legan wrote it stays, byte for byte', POSIX, async t => {
  const own = here => earlier(quoted(here.home))
  const kinds = {
    'one byte more': here => writeFileSync(here.file, `${own(here)}\n`),
    'one byte less': here => writeFileSync(here.file, own(here).slice(0, -1)),
    'one byte different': here => writeFileSync(here.file, own(here).replace('--restart', '--Restart')),
    'another folder': here => writeFileSync(here.file, earlier(quoted(`${here.home}2`))),
    'a line of the person': here => writeFileSync(here.file, own(here).replace('case', 'export MINE=1\ncase')),
    empty: here => writeFileSync(here.file, ''),
    'a link': here => { writeFileSync(join(here.dir, 'mine'), own(here)); symlinkSync(join(here.dir, 'mine'), here.file) },
    'a link in place of bin': here => { rmSync(join(here.home, 'bin'), { recursive: true }); mkdirSync(join(here.dir, 'mine')); symlinkSync(join(here.dir, 'mine'), join(here.home, 'bin')); writeFileSync(here.file, own(here)) },
    'a folder': here => { mkdirSync(here.file); writeFileSync(join(here.file, 'a.txt'), own(here)) },
  }
  for (const [what, make] of Object.entries(kinds)) {
    const here = computer(t)
    make(here)
    const look = () => readdirSync(here.dir, { recursive: true, withFileTypes: true }).map(entry => {
      const path = join(entry.parentPath, entry.name)
      return [path, entry.isFile() ? readFileSync(path, 'utf8') : '', lstatSync(path).ino]
    }).sort()
    const before = look()
    await here.renew()
    assert.deepEqual(look(), before, what)
    assert.deepEqual(here.lines, ['bin/legan is not as Legan wrote it, so it stays as it is.'], what)
  }
  const none = computer(t)
  await none.renew()
  assert.deepEqual([readdirSync(join(none.home, 'bin')), none.lines], [[], []])
})

for (const [what, mode, said] of [
  ['and brings the command from an earlier setup up to date', 0o700, /bin\/legan is up to date\.$/m],
  ['and leaves the command whole when it can’t write beside it', 0o500, /Couldn't bring bin\/legan up to date \(EACCES\)\.$/m],
]) test(`the runner starts, takes work ${what}`, { skip: POSIX.skip || (process.getuid() === 0 && 'root may write everywhere') }, async t => {
  const ctx = await setup(t)
  const home = ctx.home.home
  const bin = join(home, 'bin')
  mkdirSync(join(home, 'runner'), { recursive: true })
  mkdirSync(bin)
  symlinkSync(runner, join(home, 'runner/current'))
  const own = earlier(quoted(home))
  writeFileSync(join(bin, 'legan'), own, { mode: 0o700 })
  chmodSync(bin, mode)
  try {
    const child = spawn(process.execPath, [join(home, 'runner/current/cli.mjs'), 'service'], { stdio: 'ignore', env: { ...process.env, LEGAN_HOME: home, LEGAN_TAILSCALE: NO_TAILSCALE, CLAUDE_CONFIG_DIR: join(ctx.dir, 'own-settings'), LEGAN_CLAUDE: ctx.commands.claude, LEGAN_CODEX: ctx.commands.codex, LEGAN_GH: ctx.commands.gh } })
    const exited = new Promise(ok => child.once('exit', ok))
    try {
      const run = ctx.backend.queueRun({ agent: 'claude', folder: 'f-1', prompt: 'Write.' })
      await ctx.backend.settled(run.id)
      assert.equal(ctx.backend.events(run.id).at(-1).type, 'done')
      const log = () => existsSync(ctx.home.log) ? readFileSync(ctx.home.log, 'utf8') : ''
      await eventually(() => said.test(log()), 'the line in the log')
      assert.equal(log().match(/bin\/legan/g).length, 1)
      assert.equal(readFileSync(join(bin, 'legan'), 'utf8') === own, mode === 0o500)
      assert.deepEqual(readdirSync(bin), ['legan'])
    } finally {
      child.kill('SIGKILL')
      await exited
    }
  } finally {
    chmodSync(bin, 0o700)
  }
})
