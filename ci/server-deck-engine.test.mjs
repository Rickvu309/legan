import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'

const script = join(import.meta.dirname, '../server/scripts/deck-engine.mjs')

function check(server, status) {
  const result = spawnSync(process.execPath, [script, server], { encoding: 'utf8' })
  assert.equal(result.status, status, result.stderr)
  return result.stderr
}

function entry(name, content, type = '0') {
  const block = Buffer.alloc(1024)
  block.write(name, 0, 100)
  block.write('0000644\0' + '0000000\0' + '0000000\0', 100)
  block.write(Buffer.byteLength(content).toString(8).padStart(11, '0'), 124)
  block.write(`00000000000\0        ${type}`, 136)
  block.write(block.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 ', 148)
  block.write(content, 512)
  return block
}

function fixture(t, extra = []) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'legan-deck-'))
  t.after(() => dir.remove())
  const server = dir.path
  const manifest = JSON.stringify({ name: 'legan-deck-engine', version: '0.0.0-3d35d1a26ec9' })
  const archive = Buffer.concat([...extra, entry('package/package.json', manifest), entry('package/dist/index.js', 'export default 2'), Buffer.alloc(1024)])
  mkdirSync(join(server, 'vendor'))
  writeFileSync(join(server, 'vendor/legan-deck-engine.tgz'), gzipSync(archive))
  const installed = join(server, 'node_modules/legan-deck-engine')
  const file = join(installed, 'dist/index.js')
  function install(content) {
    mkdirSync(join(installed, 'dist'), { recursive: true })
    writeFileSync(join(installed, 'package.json'), manifest)
    if (content !== undefined) writeFileSync(file, content)
  }
  return { server, installed, file, install }
}

test('the same deck engine version with different contents calls for reinstalling the server packages', t => {
  const { server, file, install } = fixture(t)
  install('export default 1')
  assert.match(check(server, 1), /legan-deck-engine.*server.*packages.*installed again/)
  assert.equal(readFileSync(file, 'utf8'), 'export default 1')
})

test('an equal deck engine passes with Bun’s installation marker', t => {
  const { server, installed, install } = fixture(t)
  install('export default 2')
  writeFileSync(join(installed, '.bun-tag'), 'local')
  assert.equal(check(server, 0), '')
})

test('a missing deck engine leaves the existing missing package error alone', t => {
  const { server } = fixture(t)
  assert.equal(check(server, 0), '')
})

test('a missing file in an installed deck engine is a mismatch', t => {
  const { server, install } = fixture(t)
  install()
  assert.match(check(server, 1), /legan-deck-engine/)
})

test('an obsolete file in the installed deck engine is a mismatch', t => {
  const { server, installed, install } = fixture(t)
  install('export default 2')
  writeFileSync(join(installed, 'dist/old.js'), 'old')
  assert.match(check(server, 1), /legan-deck-engine/)
})

test('a matching 120-byte name in a GNU tar long name entry passes', t => {
  const name = 'package/dist/'.padEnd(120, 'a')
  const { server, installed, install } = fixture(t, [entry('././@LongLink', `${name}\0`, 'L'), entry(name, 'long')])
  install('export default 2')
  writeFileSync(join(installed, name.slice('package/'.length)), 'long')
  assert.equal(check(server, 0), '')
})

test('an unknown tar entry type reports an unreadable deck engine archive', t => {
  const { server, install } = fixture(t, [entry('package/unknown', 'unknown', 'Z')])
  install('export default 2')
  assert.equal(check(server, 1), "The check of legan-deck-engine can't read its archive.\n")
})
