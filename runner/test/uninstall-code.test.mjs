import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { legan } from '../home.mjs'
import { repo } from '../repos.mjs'
import { repository, run } from './git-fixture.mjs'

const script = readFileSync(new URL('../install/install.sh', import.meta.url), 'utf8')
const at = script.indexOf('legan_uninstall()')
const functions = script.slice(0, at).replace('@@NODE_CASES@@', '')
const uninstall = script.slice(at, script.indexOf('\n}', at))

test('the uninstall removes the unfinished code from every repository before it removes the runner', { skip: process.platform === 'win32' }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan [code] '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'home')
  for (const folder of ['node/bin', 'runner']) mkdirSync(join(root, folder), { recursive: true })
  symlinkSync(process.execPath, join(root, 'node/bin/node'))
  symlinkSync(fileURLToPath(new URL('..', import.meta.url)), join(root, 'runner/current'))
  const drop = () => execFileSync('bash', ['-c', `${functions}\nlegan_drop_code`], { cwd: dir, env: { ...process.env, LEGAN_HOME: root }, encoding: 'utf8' })
  const made = ['one', 'two'].map(name => repository(dir, name))
  for (const { folder, first } of made) {
    assert.equal(await repo(legan(root), ['add', folder], () => {}), 0)
    for (const name of ['refs/legan-unfinished/wo-1-attempt-1-abcdef', 'refs/heads/legan/wo-1-attempt-2-abcdef']) run(folder, 'update-ref', name, first)
  }
  rmSync(made[0].folder, { recursive: true })
  drop()
  assert.equal(run(made[1].folder, 'for-each-ref', '--format=%(refname)', 'refs/legan-unfinished', 'refs/heads/legan'), 'refs/heads/legan/wo-1-attempt-2-abcdef')
  writeFileSync(join(root, 'repos.json'), 'broken')
  assert.equal(drop(), '')
  const order = ['legan_stop_service "$theirs"', 'legan_drop_code', 'for file in runtime runner'].map(line => uninstall.indexOf(line))
  assert.deepEqual([order.every(place => place > 0), order], [true, order.toSorted((a, b) => a - b)])
})
