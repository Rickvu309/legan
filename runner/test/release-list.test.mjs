import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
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
