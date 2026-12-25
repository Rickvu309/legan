import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { ANYWHERE, anywhere, leganHere, linkCommand, usage } from '../command.mjs'

const UNIX = { skip: process.platform === 'win32' && 'the link is for Linux and macOS' }

function person(t, { folder = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-command-'))
  const old = process.env.HOME
  process.env.HOME = dir
  t.after(() => {
    process.env.HOME = old
    rmSync(dir, { recursive: true, force: true })
  })
  const home = join(dir, '.legan')
  const bin = join(dir, '.local/bin')
  const script = file => { writeFileSync(file, '#!/bin/sh\necho x\n'); chmodSync(file, 0o755) }
  mkdirSync(join(home, 'bin'), { recursive: true })
  script(join(home, 'bin/legan'))
  if (folder) mkdirSync(bin, { recursive: true })
  return { dir, home, bin, link: join(bin, 'legan'), script }
}

test('with ~/.local/bin on the PATH, legan is linked there and named by its short name', UNIX, t => {
  const { home, bin, link } = person(t)
  assert.equal(leganHere(home), '~/.legan/bin/legan', 'before the link, the full path is named')
  linkCommand(home, `/usr/bin:${bin}`)
  assert.equal(readlinkSync(link), join(home, 'bin/legan'))
  assert.equal(leganHere(home), 'legan')
  linkCommand(home, `/usr/bin:${bin}`)
  assert.equal(leganHere(home), 'legan', 'doing it again changes nothing')
  linkCommand(home, '/usr/bin')
  assert.equal(leganHere(home), '~/.legan/bin/legan', 'a terminal without the folder gets the full path')
})

test('a legan of someone else is left as it is, and never named as ours', UNIX, t => {
  const { dir, home, bin, link, script } = person(t)
  script(link)
  const before = readFileSync(link, 'utf8')
  linkCommand(home, bin)
  assert.deepEqual([lstatSync(link).isSymbolicLink(), readFileSync(link, 'utf8'), leganHere(home)], [false, before, '~/.legan/bin/legan'])
  rmSync(link)
  symlinkSync(join(dir, 'gone'), link)
  linkCommand(home, bin)
  assert.equal(readlinkSync(link), join(dir, 'gone'), 'a broken link of theirs stays too')
  rmSync(link)
  const first = join(dir, 'first')
  mkdirSync(first)
  script(join(first, 'legan'))
  linkCommand(home, `${first}:${bin}`)
  assert.equal(leganHere(home), '~/.legan/bin/legan', 'another legan comes first on the PATH')
})

test('no folder is made and nothing is linked when ~/.local/bin is missing or not on the PATH', UNIX, t => {
  const { home, bin, link } = person(t, { folder: false })
  linkCommand(home, bin)
  assert.equal(existsSync(bin), false)
  mkdirSync(bin, { recursive: true })
  linkCommand(home, '/usr/bin')
  assert.equal(existsSync(link), false)
})

test('texts that reach the app name the form that works on this computer’s system', () => {
  assert.equal(anywhere('win32'), '& "$env:USERPROFILE\\.legan\\bin\\legan.cmd"')
  assert.deepEqual([anywhere('linux'), anywhere('darwin')], ['~/.legan/bin/legan', '~/.legan/bin/legan'])
  assert.equal(ANYWHERE, anywhere(process.platform))
})

test('a name that works is put into usage texts, and a runner that is not installed says legan', () => {
  assert.equal(leganHere(undefined), 'legan')
  assert.equal(usage('Usage:\n  legan status   what is connected'), 'Usage:\n  legan status   what is connected')
})
