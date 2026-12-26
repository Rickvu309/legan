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

const quoted = (folder, locale = 'C') => execFileSync('bash', ['-c', 'printf %q "$1"', '-', folder], { env: { PATH: process.env.PATH, LC_ALL: locale } })
const written = (folder, rest) => Buffer.concat([Buffer.from('#!/usr/bin/env bash\nexport LEGAN_HOME='), folder, Buffer.from(`\n${rest}`)])
const earlier = folder => written(folder, `case "\${1:-}" in
  uninstall) exec bash "$LEGAN_HOME/bin/legan-setup" --uninstall ;;
  restart) exec bash "$LEGAN_HOME/bin/legan-setup" --restart ;;
esac
exec "$LEGAN_HOME/node/bin/node" "$LEGAN_HOME/runner/current/cli.mjs" "$@"
`)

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
  for (const name of ['.legan', 'My Legan', "it's", 'a"b', 'a$x`&;()<>!{}*[]?^,|\\y#~=:%@+', 'Dữ liệu', "ü's x", '日本 語', 'a 😀 b', 'Zoë’s']) {
    const here = computer(t, name)
    const folder = quoted(here.home, locale)
    writeFileSync(here.file, earlier(folder), { mode: 0o700 })
    await here.renew()
    assert.deepEqual(here.lines, ['bin/legan is up to date.'], name)
    assert.ok(readFileSync(here.file).equals(written(folder, command)), name)
    assert.equal(statSync(here.file).mode & 0o777, 0o700)
    assert.deepEqual(readdirSync(join(here.home, 'bin')), ['legan'])
    const { ino, mtimeMs } = statSync(here.file)
    await here.renew()
    assert.deepEqual([statSync(here.file).ino, statSync(here.file).mtimeMs, here.lines.length], [ino, mtimeMs, 1], name)
  }
})

const FORMS = {
  '/home/ada/.legan': ['/home/ada/.legan'],
  "/a b/it's": ["/a\\ b/it\\'s"],
  "/ü's x": ["/\xc3\xbc\\'s\\ x", "$'/\\303\\274\\'s x'"],
  'Dữ liệu': ['D\xe1\xbb\xaf\\ li\xe1\xbb\x87u', "$'D\\341\\273\\257 li\\341\\273\\207u'", "$'D\xe1\xbb\xaf li\xe1\xbb\\207u'"],
  '日本 語': ['\xe6\x97\xa5\xe6\x9c\xac\\ \xe8\xaa\x9e', "$'\\346\\227\\245\\346\\234\\254 \\350\\252\\236'", "$'\xe6\\227\xa5\xe6\\234\xac \xe8\xaa\\236'"],
  'a 😀 b': ['a\\ \xf0\x9f\x98\x80\\ b', "$'a \\360\\237\\230\\200 b'", "$'a \xf0\\237\\230\\200 b'"],
  'Zoë’s': ['Zo\xc3\xab\xe2\x80\x99s', "$'Zo\\303\\253\\342\\200\\231s'", "$'Zo\xc3\xab\xe2\\200\\231s'"],
}

test('bash writes a folder in one of three ways, and one with a control character is left to the person', () => {
  for (const [folder, forms] of Object.entries(FORMS)) assert.deepEqual(quotedByBash(folder), forms.map(form => Buffer.from(form, 'latin1')), folder)
  assert.deepEqual(quotedByBash('/a\tb'), [])
})

test('bash reads each of the three back as the same folder', POSIX, () => {
  for (const folder of Object.keys(FORMS)) for (const form of quotedByBash(folder)) for (const locale of ['C', 'C.UTF-8']) {
    const read = execFileSync('bash', ['-s'], { input: Buffer.concat([Buffer.from('folder='), form, Buffer.from(`\nprintf %s "$folder"\n`)]), env: { PATH: process.env.PATH, LC_ALL: locale } })
    assert.deepEqual(read, Buffer.from(folder), `${folder} (${locale})`)
  }
})

test('a command with a folder in any of the three ways is brought up to date, and its folder stays byte for byte', POSIX, async t => {
  for (const name of Object.keys(FORMS).filter(name => !name.includes('/'))) for (const way of [0, 1, 2]) {
    const here = computer(t, name)
    const folder = quotedByBash(here.home)[way]
    writeFileSync(here.file, earlier(folder))
    await here.renew()
    assert.ok(readFileSync(here.file).equals(written(folder, command)), `${name} ${way}`)
  }
})

test('a command that is not as Legan wrote it stays, byte for byte', POSIX, async t => {
  const own = here => earlier(quoted(here.home))
  const kinds = {
    'one byte more': here => writeFileSync(here.file, Buffer.concat([own(here), Buffer.from('\n')])),
    'one byte less': here => writeFileSync(here.file, own(here).subarray(0, -1)),
    'one byte different': here => writeFileSync(here.file, own(here).toString().replace('--restart', '--Restart')),
    'another folder': here => writeFileSync(here.file, earlier(quoted(`${here.home}2`))),
    'a line of the person': here => writeFileSync(here.file, own(here).toString().replace('case', 'export MINE=1\ncase')),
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
      assert.equal(readFileSync(join(bin, 'legan')).equals(own), mode === 0o500)
      assert.deepEqual(readdirSync(bin), ['legan'])
    } finally {
      child.kill('SIGKILL')
      await exited
    }
  } finally {
    chmodSync(bin, 0o700)
  }
})
