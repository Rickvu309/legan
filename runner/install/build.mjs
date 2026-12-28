import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const runner = join(import.meta.dirname, '..')
const LEFT_OUT = new Set(['live-check.mjs'])

export const shipped = name => name === 'package.json' || (name.endsWith('.mjs') && !LEFT_OUT.has(name))

export const runnerFiles = () => [
  ...readdirSync(runner).filter(name => name.endsWith('.mjs') && shipped(name)).sort(),
  'package.json',
]

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

const nodeFile = (version, key) => key.startsWith('win-') ? `${key}/node.exe` : `node-v${version}-${key}.tar.gz`

export function buildInstall(out, { version } = {}) {
  const pkg = JSON.parse(readFileSync(join(runner, 'package.json'), 'utf8'))
  const release = version ?? pkg.version
  if (!/^\d+\.\d+\.\d+$/.test(release)) throw new Error(`The runner version ${release} is not x.y.z.`)
  const node = JSON.parse(readFileSync(join(runner, 'install/node.json'), 'utf8'))
  const dir = join(out, 'runner', release)
  mkdirSync(dir, { recursive: true })
  const fill = (template, values) => template.replace(/@@([A-Z_]+)@@/g, (_, key) => {
    if (!(key in values)) throw new Error(`The installer template has no value for ${key}.`)
    return values[key]
  })
  const installer = readFileSync(join(runner, 'install/install.sh'), 'utf8')
  const command = installer.match(/<<'LAUNCHER'\n([^]*?)LAUNCHER\n/)[1]
  const versions = { RUNNER_VERSION: release, NODE_VERSION: node.version }
  const made = {
    'package.json': JSON.stringify({ ...pkg, version: release }, null, 2) + '\n',
    'uninstaller.mjs': `export const command = ${JSON.stringify(command)}\nexport const uninstaller = ${JSON.stringify(fill(installer, { ...versions, RUNNER_FILES: '', NODE_CASES: '' }).trimEnd())}\n`,
  }
  const files = [...runnerFiles(), 'uninstaller.mjs'].map(name => {
    const bytes = name in made ? Buffer.from(made[name]) : readFileSync(join(runner, name))
    writeFileSync(join(dir, name), bytes)
    return { path: name, sha256: sha256(bytes), size: bytes.length }
  })
  const manifest = {
    version: release,
    files,
    node: {
      version: node.version,
      files: Object.entries(node.sha256).map(([platform, hash]) => ({ platform, path: nodeFile(node.version, platform), sha256: hash })),
    },
  }
  writeFileSync(join(out, 'runner', 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  const by = key => (a, b) => a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0
  const list = {
    format: 1,
    version: release,
    files: files.toSorted(by('path')),
    node: { version: node.version, files: manifest.node.files.toSorted(by('platform')) },
  }
  writeFileSync(join(dir, 'list.json'), JSON.stringify(list, null, 2) + '\n', 'utf8')
  const unix = fill(installer, {
    ...versions,
    RUNNER_FILES: files.map(f => `${f.sha256}  ${f.path}`).join('\n'),
    NODE_CASES: Object.entries(node.sha256).filter(([key]) => !key.startsWith('win-')).map(([key, hash]) => `    ${key}) echo ${hash} ;;`).join('\n'),
  })
  writeFileSync(join(out, 'install.sh'), unix)
  const windows = fill(readFileSync(join(runner, 'install/install.ps1'), 'utf8'), {
    ...versions,
    RUNNER_FILES: files.map(f => `${f.sha256}  ${f.path}`).join('\n'),
    NODE_HASHES: Object.entries(node.sha256).filter(([key]) => key.startsWith('win-')).map(([key, hash]) => `    '${key}' = '${hash}'`).join('\n'),
  })
  writeFileSync(join(out, 'install.ps1'), windows)
  return { version: release, manifest }
}

if (import.meta.main) {
  const out = process.argv[2]
  if (!out) {
    console.error('Usage: node runner/install/build.mjs <out-dir> [version]')
    process.exit(64)
  }
  const { version } = buildInstall(out, { version: process.argv[3] })
  console.log(`Built the installer and runner ${version} into ${out}`)
}
