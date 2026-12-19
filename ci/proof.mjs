import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { runRemote } from './dev/remote.mjs'
import { repositoryOf } from './pr-body.mjs'
import { blockOf, lineOf, replaceSection } from './proof/body.mjs'
import { checkTargets, parseTarget } from './proof/targets.mjs'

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

const CI_USAGE = `Usage: node ci/proof.mjs --ci [--story <id>[:dark][:<width>][:played]]... [--route <path>[:dark][:<width>]]... [--drive '<JSON list of steps ending in a shot>']... [--pr <number>] [--include-dirty]

Builds the merge base with origin/main and this commit on a GitHub runner, captures each target on both at the same
viewport (900 px high, 1440 px wide unless :<width>) and theme (light unless :dark), and says for each pair whether
it is identical or how much differs. Then it puts the pictures on the proof release and prints the Before | After
table. With --pr it replaces the generated part of that PR's ## Before / after section, keeps your sentences there,
and writes "No visible change:" with the measured reason when every pair is identical.
A story is a Storybook story id, shot at rest; a story identical at rest is shot again after its play. :played
shoots after the play only. If a play stops, the page is shot where it stopped and the stop is named. A route is a path of the demo app. A drive runs verify steps on a stack of each side.`

export async function onCi(values, io) {
  let targets
  try {
    targets = [
      ...(values.story ?? []).map(text => parseTarget('story', text)),
      ...(values.route ?? []).map(text => parseTarget('route', text)),
      ...(values.drive ?? []).map(text => parseTarget('steps', text)),
    ]
  } catch (error) {
    io.err(`${error.message}\n\n${CI_USAGE}`)
    return 2
  }
  const checked = checkTargets(targets)
  if (checked.problems.length) {
    io.err(`${checked.problems.join('\n')}\n\n${CI_USAGE}`)
    return 2
  }
  const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 })
  const pr = values.pr
  if (pr !== undefined && !/^\d+$/.test(pr)) {
    io.err(`--pr takes a pull request number, not ${pr}`)
    return 2
  }
  let body
  try {
    if (pr) body = run('gh', ['api', `repos/{owner}/{repo}/pulls/${pr}`, '--jq', '.body'])
  } catch (error) {
    io.err(`Could not read pull request #${pr}: ${String(error.stderr || error.message).trim().split('\n')[0]}`)
    return 2
  }
  let result
  try {
    result = await runRemote({ task: 'proof', options: { targets: checked.targets } }, { 'include-dirty': values['include-dirty'] }, io)
  } catch (error) {
    io.err(error.message)
    return error.code ?? 2
  }
  const manifestFile = result.files && join(result.root, result.files, 'remote-proof', 'proof', 'manifest.json')
  if (!manifestFile || !existsSync(manifestFile)) {
    for (const failure of result.failures ?? []) {
      io.out(`--- ${failure.name}`)
      for (const line of failure.lines) io.out(`    ${line}`)
    }
    io.out(`${result.verdict} The run kept no pictures: ${result.url}`)
    return result.code || 1
  }
  const folderPath = join(manifestFile, '..')
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
  for (const pair of manifest.pairs) io.out(`pair    ${lineOf(pair)}`)
  const pictures = manifest.pairs.every(pair => pair.identical && !pair.beforePlay && !pair.afterPlay) ? [] : manifest.pairs.flatMap(pair => [pair.before, pair.after, pair.marked].filter(Boolean))
  const urls = new Map()
  try {
    if (pictures.length) {
      const repository = repositoryOf(run('git', ['remote', 'get-url', 'origin']))
      const folder = folderOf({ pr, branch: pr ? undefined : run('git', ['branch', '--show-current']).trim() })
      const published = publish({ files: pictures.map(file => join(folderPath, file)), folder, repository, gh: args => run('gh', args) })
      pictures.forEach((file, at) => urls.set(file, published[at]))
    }
  } catch (error) {
    io.err(String(error.stderr || error.message).trim())
    return 1
  }
  const block = blockOf(manifest, urls)
  io.out(block)
  if (pr) {
    const scratch = mkdtempSync(join(tmpdir(), 'legan-proof-body-'))
    try {
      const file = join(scratch, 'body.md')
      writeFileSync(file, replaceSection(body, block))
      run('gh', ['api', '-X', 'PATCH', `repos/{owner}/{repo}/pulls/${pr}`, '-F', `body=@${file}`, '--silent'])
    } catch (error) {
      io.err(`The pictures are published, but the body of #${pr} did not update: ${String(error.stderr || error.message).trim().split('\n')[0]}`)
      return 1
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
    io.out(`Replaced the generated part of ## Before / after in #${pr}. Rerun its failed pr-body job: gh run rerun <run id> --failed`)
  }
  return result.code
}

async function main() {
  let parsed
  try {
    parsed = parseArgs({
      options: {
        before: { type: 'string', multiple: true }, after: { type: 'string', multiple: true }, pr: { type: 'string' },
        ci: { type: 'boolean' }, story: { type: 'string', multiple: true }, route: { type: 'string', multiple: true }, drive: { type: 'string', multiple: true },
        'include-dirty': { type: 'boolean' },
      },
      allowPositionals: true,
    })
  } catch {
    parsed = null
  }
  if (parsed?.values.ci) {
    const io = { out: line => console.log(line), err: line => console.error(line), env: process.env, cwd: process.cwd() }
    if (parsed.values.before || parsed.values.after || parsed.positionals.length) {
      io.err(CI_USAGE)
      process.exit(2)
    }
    process.exitCode = await onCi(parsed.values, io)
    return
  }
  const before = parsed?.values.before ?? []
  const after = parsed?.values.after ?? []
  const alone = parsed?.positionals ?? []
  if (!parsed || before.length !== after.length || !before.length && !alone.length) {
    console.error('Usage: node ci/proof.mjs --before <main.png> --after <branch.png> [--before … --after …] [more.png …] [--pr <number>]\n   or: node ci/proof.mjs --ci --story <id> [--route <path>] [--pr <number>]   takes both pictures on CI; --ci --help says more')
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

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main()
