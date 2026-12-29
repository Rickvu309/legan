import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildInstall, runnerFiles } from '../install/build.mjs'
import node from '../install/node.json' with { type: 'json' }

test('A runner release lists its built files and Node downloads in a stable order', t => {
  const version = '1.2.3'
  const build = () => {
    const out = mkdtempSync(join(tmpdir(), 'release-list-'))
    t.after(() => rmSync(out, { recursive: true, force: true }))
    const { manifest } = buildInstall(out, { version })
    const dir = join(out, 'runner', version)
    const bytes = readFileSync(join(dir, 'list.json'))
    return { out, dir, bytes, manifest }
  }
  const { out, dir, bytes, manifest } = build()
  assert.deepEqual(bytes, build().bytes)
  const paths = readdirSync(dir).filter(path => path !== 'list.json').sort()
  const shipped = [...runnerFiles(), 'uninstaller.mjs']
  assert.deepEqual(paths, shipped.toSorted())
  const entry = path => {
    const data = readFileSync(join(dir, path))
    return { path, sha256: createHash('sha256').update(data).digest('hex'), size: data.length }
  }
  const download = platform => ({
    platform,
    path: platform.startsWith('win-') ? `${platform}/node.exe` : `node-v${node.version}-${platform}.tar.gz`,
    sha256: node.sha256[platform],
  })
  const platforms = Object.keys(node.sha256)
  const expected = {
    format: 1,
    version,
    files: paths.map(entry),
    node: { version: node.version, files: platforms.toSorted().map(download) },
  }
  assert.deepEqual(bytes, Buffer.from(JSON.stringify(expected, null, 2) + '\n'))
  const legacy = { version, files: shipped.map(entry), node: { version: node.version, files: platforms.map(download) } }
  assert.deepEqual(manifest, legacy)
  assert.equal(readFileSync(join(out, 'runner', 'manifest.json'), 'utf8'), JSON.stringify(legacy, null, 2) + '\n')
})

test('format one keeps the bytes used to check earlier releases', t => {
  const out = mkdtempSync(join(tmpdir(), 'release-one-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  const source = join(out, 'source')
  mkdirSync(join(source, 'install'), { recursive: true })
  for (const [name, text] of Object.entries({
    'package.json': '{"name":"example","version":"1.2.3"}',
    'cli.mjs': 'export {}\n',
    'live-check.mjs': 'skip',
    'install/install.sh': "<<'LAUNCHER'\nstart\nLAUNCHER\n@@RUNNER_VERSION@@ @@NODE_VERSION@@\n",
    'install/install.ps1': 'start',
    'install/node.json': JSON.stringify({ version: '24.0.0', sha256: { 'win-x64': 'a'.repeat(64), 'linux-x64': 'b'.repeat(64) } }),
  })) writeFileSync(join(source, name), text)
  buildInstall(out, { source })
  const list = readFileSync(join(out, 'runner/1.2.3/list.json'))
  assert.equal(createHash('sha256').update(list).digest('hex'), 'd323a4eff7fb1ba9c6faeadb06d1c45b75b7a2e932ce085c2f5b6545640afb27')
})

test('the current format builds the same release as its rollback builder', async t => {
  const { buildInstall: previous } = await import('../install/build-v1.mjs')
  const out = mkdtempSync(join(tmpdir(), 'release-parity-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  const build = builder => {
    const folder = mkdtempSync(join(out, 'build-'))
    builder(folder)
    return readdirSync(folder, { recursive: true, withFileTypes: true }).filter(file => file.isFile()).map(file => {
      const path = join(file.parentPath, file.name)
      return [path.slice(folder.length), createHash('sha256').update(readFileSync(path)).digest('hex')]
    }).sort()
  }
  assert.deepEqual(build(buildInstall), build(previous), 'Keep format one for rollback and add a new format for changed releases.')
})
