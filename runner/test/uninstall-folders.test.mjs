import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const script = readFileSync(new URL('../install/install.sh', import.meta.url), 'utf8')
const functions = script.slice(0, script.indexOf('legan_uninstall()')).replace('@@NODE_CASES@@', '')
const report = script.slice(script.indexOf("  legan_say 'Legan is removed"), script.indexOf("\n}", script.indexOf('legan_uninstall()')))

function folders(t) {
  const home = mkdtempSync(join(tmpdir(), 'folder [check] '))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const path = name => join(home, name)
  const run = () => execFileSync('bash', ['-c', `${functions}\nhub=no sources=no linger=no grok=no\n${report}`], {
    cwd: home, env: { PATH: process.env.PATH, HOME: home, LEGAN_HOME: home }, encoding: 'utf8',
  })
  return { path, run }
}

test('uninstall lists each remaining folder and says that the person can delete it', { skip: process.platform === 'win32' }, t => {
  const { path, run } = folders(t)
  const names = ['work', 'tasks', 'unsent']
  for (const name of names) mkdirSync(path(name))
  assert.doesNotMatch(run(), /are still in/)
  assert.ok(lstatSync(path('work')).isDirectory())
  for (const name of names) {
    mkdirSync(path(name + '/sample'), { recursive: true })
    writeFileSync(path(name + '/sample/.draft'), 'saved')
  }
  const output = run()
  assert.doesNotMatch(output, /sample|draft|Everything else/)
  assert.match(output, /copies of your code/)
  for (const name of names) {
    const lines = output.split('\n').filter(line => line.includes(path(name)))
    assert.equal(lines.length, 1, output)
    assert.match(lines[0], /\(about \d.*\).*Delete that folder yourself/)
    assert.match(lines[0], name === 'tasks' ? /Legan doesn’t delete them\./ : /Legan no longer cleans them up/)
    assert.equal(readFileSync(path(name + '/sample/.draft'), 'utf8'), 'saved')
  }
})

test('uninstall follows no links, and names a folder without its size when it can’t measure it', { skip: process.platform === 'win32' }, t => {
  const { path, run } = folders(t)
  mkdirSync(path('tasks'))
  writeFileSync(path('tasks/sample'), 'saved')
  symlinkSync(path('tasks'), path('work'))
  symlinkSync(path('tasks'), path('unsent'))
  chmodSync(path('tasks'), 0)
  try {
    const output = run()
    assert.ok(output.includes(path('tasks')))
    assert.doesNotMatch(output, /copies of your code|Answers that|sample/)
    if (process.getuid() !== 0) assert.doesNotMatch(output, /\(about \d/)
    for (const name of ['work', 'unsent']) assert.ok(lstatSync(path(name)).isSymbolicLink())
  } finally {
    chmodSync(path('tasks'), 0o700)
  }
})
