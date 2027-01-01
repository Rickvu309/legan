import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { runRemote } from './dev/remote.mjs'
import { repositoryOf } from './pr-body.mjs'
import { blockOf, lineOf, noteOf, replaceSection, shownPair, tableOf } from './proof/body.mjs'
import { compare, describeDifference } from './proof/png.mjs'
import { checkTargets, marksOf, parseMark, targetsOf } from './proof/targets.mjs'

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

const stemOf = file => basename(file, extname(file)).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')

export function assetName({ folder, file, bytes }) {
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 10)
  const kind = extname(file).toLowerCase()
  return `${folder}-${stemOf(file)}-${hash}${kind}`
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

const labelOf = file => basename(file, extname(file))

export function markdown(pairs, alone, urls) {
  const marked = pairs.filter(pair => !pair.identical)
  return [
    ...tableOf(marked, urls),
    ...(marked.length && alone.length ? [''] : []),
    ...alone.map(file => `![${labelOf(file)}](${urls.get(file)})`),
    ...(marked.length ? ['', 'Compared by `node ci/proof.mjs`, each pair pixel for pixel:', '', ...marked.map(noteOf)] : []),
  ].join('\n')
}

const USAGE = `Usage: node ci/proof.mjs --before <main.png> --after <branch.png> --mark 'area <n> = <note>'... [--before … --after … --mark …] [more.png …] [--pr <number>]
   or: node ci/proof.mjs --ci --story <id> --mark '<role> <name> = <note>'... [--route <path> --mark …] [--page docs:/<path> --mark …] [--pr <number>]   takes both pictures on CI; --ci --help says more

Compares each pair pixel for pixel. For a pair that differs it draws one annotated picture in a local Chrome: the before
above or beside the after, both cropped to what your notes name, a red number with an arrow at the same spot on each,
and your numbered notes under them. Each --mark after a pair is one number: area <n> = <note> points at changed area
<n>, as the printed line numbers them, and says what changed there in at most 90 characters. A pair that differs needs
at least one. It publishes the before, the after and the annotated picture, and prints them to paste under
## Before / after. A pair is two PNG pictures of the same size. A picture with no --before is published alone.`

const CI_USAGE = `Usage: node ci/proof.mjs --ci [--story <id>[:dark][:<width>][:played] [--mark '<role> <name> = <note>']...]... [--route <path>[:dark][:<width>] [--mark …]...]... [--page docs:/<path>|site:/<path>[#<id>|#"<words>"][:dark][:<width>] [--mark …]...]... [--drive '<JSON list of steps ending in a shot>' [--mark 'area <n> = <note>']...]... [--pr <number>] [--include-dirty]

Builds the merge base with origin/main and this commit on a GitHub runner, captures each target on both at the same
viewport (900 px high, 1440 px wide unless :<width>) and theme (light unless :dark), and says for each pair whether
it is identical or how much differs. For each pair that differs it draws one annotated picture: the
before and the after cropped to what your notes name, a red number with an arrow at the same spot on each side, and
your numbered notes under them. Each --mark after a target is one number, in the order you write them, with a note of
at most 90 characters: '<role> <name> = <note>' points at that control on both sides, grey on a side that lacks it,
and 'area <n> = <note>' points at changed area <n> as the printed line numbers them. A drive takes area marks only. A
pair that differs needs at least one mark; without one nothing is published, and the run prints the numbered areas.
Then it puts the pictures on the proof release and prints the annotated pictures and the Before | After table. With --pr it replaces the generated part of that PR's ## Before / after section, keeps your sentences there,
and writes "No visible change:" with the measured reason when every pair is identical.
A story is a Storybook story id, shot at rest; a story identical at rest is shot again after its play. :played
shoots after the play only. If a play stops, the page is shot where it stopped and the stop is named. A route is a path of the demo app.
A page is a page of the guide (docs) or of the public site (site), built from each side, such as docs:/your-computer/hub#<id>;
with #<id> both sides are shot with that heading at the top. With #"<words>", such as 'docs:/your-computer/hub#"One hub for"',
both sides are shot with the smallest block that shows those words at the top, just under a header that stays in place,
or, if that block is taller than the window and the words stand far down in it, a few lines above the words;
of several, the first, and the printed line says so. A side without the words has no picture, so name words that stand on
both sides, such as the sentence before a new one. A drive runs verify steps on a stack of each side.`

export const noPicture = pairs => pairs.filter(pair => !pair.before && !pair.after).map(pair => `No picture on either side: ${pair.label}: ${pair.afterError ?? pair.beforeError}.`)

export const notMarked = pairs => pairs.filter(pair => pair.before && pair.after && !pair.identical && !pair.marked).map(pair => `Not marked: ${pair.label}: ${pair.markedError ?? pair.difference}.`)

export async function onCi(values, io, tokens = []) {
  let targets
  try {
    targets = targetsOf(tokens)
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
  const nowhere = noPicture(manifest.pairs)
  if (nowhere.length) {
    io.err(`${nowhere.join('\n')}\nNothing is published${pr ? ` and #${pr} is unchanged` : ''}. Check the name of ${nowhere.length === 1 ? 'this target' : 'each of these targets'}.`)
    return 1
  }
  const unmarked = notMarked(manifest.pairs)
  if (unmarked.length) {
    for (const line of unmarked) io.err(line)
    io.err(`Nothing is published${pr ? ` and #${pr} is unchanged` : ''}: the pr-body check refuses a pair that differs with no annotated picture. Add or fix the --mark, or shoot both sides at one size, and run it again.`)
    const kept = manifest.pairs.filter(pair => pair.before && pair.after && pair.areas?.length && !pair.marked)
    if (kept.length) io.err(`To note changed areas without a new run, annotate the pictures this run kept:\n${kept.map(pair => `  node ci/proof.mjs --before ${join(folderPath, pair.before)} --after ${join(folderPath, pair.after)} --mark 'area 1 = <what changed there>'${pr ? ` --pr ${pr}` : ''}`).join('\n')}`)
    return 1
  }
  const pictures = manifest.pairs.filter(shownPair).flatMap(pair => [pair.before, pair.after, pair.marked].filter(Boolean))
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
    io.out(`Replaced the generated part of ## Before / after in #${pr}. Rerun the ci run: gh run rerun <run id>`)
  }
  return result.code
}

export function picturesOf(tokens) {
  const pairs = []
  const alone = []
  let open = null
  for (const token of tokens) {
    if (token.kind === 'positional') {
      alone.push(token.value)
      continue
    }
    if (token.kind !== 'option') continue
    if (token.name === 'before') {
      if (open) throw new Error(`--before ${open.before} has no --after. Name the branch picture right after it.`)
      open = { before: token.value }
    } else if (token.name === 'after') {
      if (!open) throw new Error(`--after ${token.value} has no --before. Name the main picture right before it.`)
      pairs.push({ before: open.before, after: token.value, marks: [] })
      open = null
    } else if (token.name === 'mark') {
      if (open || !pairs.length) throw new Error(`--mark "${token.value}" belongs right after the --after of the pair it marks.`)
      pairs.at(-1).marks.push(parseMark(token.value))
    }
  }
  if (open) throw new Error(`--before ${open.before} has no --after. Name the branch picture right after it.`)
  return { pairs, alone }
}

function compareFiles(before, after) {
  try {
    return compare(readFileSync(before), readFileSync(after))
  } catch (error) {
    throw new Error(`${before} and ${after} could not be compared: ${error.message}. Save both as plain 8-bit RGB or RGBA PNG, as a browser screenshot is.`, { cause: error })
  }
}

const markOnThisComputer = async (pairs, out) => (await import('./proof/shoot.mjs')).markAll(pairs, out)

export async function onPictures(tokens, io, { pr, run, mark = markOnThisComputer }) {
  let pairs, alone
  try {
    ({ pairs, alone } = picturesOf(tokens))
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE}`)
    return 2
  }
  if (!pairs.length && !alone.length) {
    io.err(USAGE)
    return 2
  }
  const problems = pairs.flatMap(pair => [
    ...[pair.before, pair.after].filter(file => !existsSync(file)).map(file => `${file} does not exist.`),
    ...[pair.before, pair.after].filter(file => existsSync(file) && extname(file).toLowerCase() !== '.png').map(file => `${file} is not a PNG. A pair is compared pixel for pixel, so take both pictures as PNG.`),
    ...[pair.marks.length ? marksOf(pair.marks, 'picture').problem : null].filter(Boolean),
  ])
  const stems = pairs.map(pair => stemOf(pair.after))
  problems.push(...pairs.filter((pair, at) => stems.indexOf(stems[at]) !== at).map(pair => `${pair.after} and ${pairs[stems.indexOf(stemOf(pair.after))].after} publish under one name, ${stemOf(pair.after)}, so their annotated pictures would clash. Rename one.`))
  if (problems.length) {
    io.err(problems.join('\n'))
    return 2
  }
  let compared
  try {
    compared = pairs.map(pair => ({ pair, difference: compareFiles(pair.before, pair.after) })).map(({ pair, difference }) => ({
      label: labelOf(pair.after), before: resolve(pair.before), after: resolve(pair.after), sized: difference.sized, identical: difference.identical, difference: describeDifference(difference),
      ...(!difference.identical && difference.areas.length ? { areas: difference.areas } : {}),
      ...(pair.marks.length ? { marks: pair.marks } : {}),
    }))
  } catch (error) {
    io.err(error.message)
    return 2
  }
  const odd = compared.filter(pair => !pair.sized)
  if (odd.length) {
    for (const pair of odd) io.err(`${pair.label}: ${pair.difference}. Only a pair of the same size can be marked where it differs: take both at the same window size, or publish the after picture alone with node ci/proof.mjs ${pair.after}`)
    return 1
  }
  const changed = compared.filter(pair => !pair.identical)
  for (const pair of compared.filter(pair => pair.identical)) io.out(`pair    ${lineOf(pair)}; left out`)
  if (!changed.length && !alone.length) {
    io.out('Every pair is identical, pixel for pixel, so nothing is published. Under ## Before / after write the line "No visible change:" and what changed instead.')
    return 0
  }
  const scratch = mkdtempSync(join(tmpdir(), 'legan-proof-marked-'))
  try {
    if (changed.length) await mark(changed, scratch)
    for (const pair of changed) io.out(`pair    ${lineOf(pair)}`)
    const unmarked = changed.filter(pair => !pair.marked)
    if (unmarked.length) {
      for (const pair of unmarked) io.err(`Could not annotate ${pair.label}: ${pair.markedError ?? 'nothing to point at'}`)
      return 1
    }
    const folder = folderOf({ pr, branch: pr ? undefined : run('git', ['branch', '--show-current']).trim() })
    const repository = repositoryOf(run('git', ['remote', 'get-url', 'origin']))
    const files = [...changed.flatMap(pair => [pair.before, pair.after, join(scratch, pair.marked)]), ...alone]
    const keys = [...changed.flatMap(pair => [pair.before, pair.after, pair.marked]), ...alone]
    const published = publish({ files, folder, repository, gh: args => run('gh', args) })
    io.out(markdown(changed, alone, new Map(keys.map((key, at) => [key, published[at]]))))
    return 0
  } catch (error) {
    io.err(String(error.stderr || error.message).trim())
    return 1
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

async function main() {
  let parsed
  try {
    parsed = parseArgs({
      options: {
        before: { type: 'string', multiple: true }, after: { type: 'string', multiple: true }, pr: { type: 'string' }, mark: { type: 'string', multiple: true },
        ci: { type: 'boolean' }, story: { type: 'string', multiple: true }, route: { type: 'string', multiple: true }, page: { type: 'string', multiple: true }, drive: { type: 'string', multiple: true },
        'include-dirty': { type: 'boolean' }, help: { type: 'boolean' },
      },
      allowPositionals: true,
      tokens: true,
    })
  } catch {
    parsed = null
  }
  const io = { out: line => console.log(line), err: line => console.error(line), env: process.env, cwd: process.cwd() }
  if (parsed?.values.help) {
    io.out(parsed.values.ci ? CI_USAGE : USAGE)
    return
  }
  if (parsed?.values.ci) {
    if (parsed.values.before || parsed.values.after || parsed.positionals.length) {
      io.err(CI_USAGE)
      process.exit(2)
    }
    process.exitCode = await onCi(parsed.values, io, parsed.tokens)
    return
  }
  if (!parsed) {
    io.err(USAGE)
    process.exit(2)
  }
  const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 })
  const pr = parsed.values.pr
  if (pr !== undefined && !/^\d+$/.test(pr)) {
    io.err(`--pr takes a pull request number, not ${pr}`)
    process.exit(2)
  }
  process.exitCode = await onPictures(parsed.tokens, io, { pr, run })
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main()
