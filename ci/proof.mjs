import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { repositoryOf } from './pr-body.mjs'

const root = resolve(import.meta.dirname, '..')
export const RELEASE = 'proof'
const LIMIT = 1000
const KINDS = ['.png', '.jpg', '.jpeg', '.gif', '.webp']

export function folderOf({ pr, branch }) {
  if (pr !== undefined) {
    if (!/^\d+$/.test(String(pr))) throw new Error(`--pr takes a pull request number, not ${pr}`)
    return `pr-${pr}`
  }
  const name = String(branch ?? '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  if (!name) throw new Error('This checkout has no branch name. Name the pull request with --pr <number>.')
  return `branch-${name}`
}

export function assetName({ folder, file, bytes }) {
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 10)
  const kind = extname(file).toLowerCase()
  const name = basename(file, extname(file)).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  return `${folder}-${name}-${hash}${kind}`
}

export const imageUrl = (repository, release, asset) =>
  `https://github.com/${repository}/releases/download/${release}/${encodeURIComponent(asset)}`

export function publish({ files, folder, repository, gh }) {
  if (!files.length) throw new Error('Nothing to publish. Name the screenshots.')
  const odd = files.find(file => !KINDS.includes(extname(file).toLowerCase()))
  if (odd) throw new Error(`${odd} is not an image. The proof release holds ${KINDS.join(', ')} files.`)
  const assets = files.map(file => assetName({ folder, file, bytes: readFileSync(file) }))
  let release, existing
  for (let number = 1; ; number++) {
    release = number === 1 ? RELEASE : `${RELEASE}-${number}`
    try {
      existing = new Set(JSON.parse(gh(['release', 'view', release, '--json', 'assets'])).assets.map(asset => asset.name))
    } catch (error) {
      if (!/release not found|Not Found|404/.test(String(error.stderr ?? error.message))) throw error
      gh(['release', 'create', release, '--prerelease', '--title', 'Proof images', '--notes', 'Screenshots shown in pull requests. Not a product release.'])
      existing = new Set()
    }
    if (existing.size + assets.filter(asset => !existing.has(asset)).length <= LIMIT) break
  }
  const scratch = mkdtempSync(join(tmpdir(), 'legan-proof-'))
  try {
    const staged = files.flatMap((file, at) => {
      if (existing.has(assets[at])) return []
      const path = join(scratch, assets[at])
      copyFileSync(file, path)
      return [path]
    })
    if (staged.length) gh(['release', 'upload', release, ...staged])
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  return assets.map(asset => imageUrl(repository, release, asset))
}

export function markdown({ before, after, alone }, urls) {
  const label = file => basename(file, extname(file))
  const pairs = before.map((file, i) => `| ![Before: ${label(file)}](${urls[2 * i]}) | ![After: ${label(after[i])}](${urls[2 * i + 1]}) |`)
  const rest = alone.map((file, i) => `![${label(file)}](${urls[2 * before.length + i]})`)
  return [...(pairs.length ? ['| Before | After |', '| --- | --- |', ...pairs] : []), ...rest].join('\n')
}

function main() {
  let parsed
  try {
    parsed = parseArgs({ options: { before: { type: 'string', multiple: true }, after: { type: 'string', multiple: true }, pr: { type: 'string' } }, allowPositionals: true })
  } catch {
    parsed = null
  }
  const before = parsed?.values.before ?? []
  const after = parsed?.values.after ?? []
  const alone = parsed?.positionals ?? []
  if (!parsed || before.length !== after.length || !before.length && !alone.length) {
    console.error('Usage: node ci/proof.mjs --before <main.png> --after <branch.png> [--before … --after …] [more.png …] [--pr <number>]')
    process.exit(2)
  }
  const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 })
  const pr = parsed.values.pr
  const folder = folderOf({ pr, branch: pr ? undefined : run('git', ['branch', '--show-current']).trim() })
  const repository = repositoryOf(run('git', ['remote', 'get-url', 'origin']))
  const files = [...before.flatMap((file, i) => [file, after[i]]), ...alone]
  try {
    const urls = publish({ files, folder, repository, gh: args => run('gh', args) })
    console.log(markdown({ before, after, alone }, urls))
  } catch (error) {
    console.error(String(error.stderr || error.message).trim())
    process.exit(1)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main()
