import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { changedSince, mergeBase } from '../diff.mjs'
import { faults, missing, proofLinks, repositoryOf, seen } from '../pr-body.mjs'
import { checkTitle } from '../title.mjs'

export const summary = 'write the pull request body skeleton from this branch, or check a body with the code CI runs'

export const DEFAULT_FILE = '.legan/pr-body.md'
export const FOOTER = '🤖 Generated with [Claude Code](https://claude.com/claude-code)'

const USAGE = `Usage: node ci/dev.mjs body new [--out <file>] [--force] [--no-footer]
       node ci/dev.mjs body check [<file>] [--title "type(scope): subject"]

new    writes ${DEFAULT_FILE} (or --out) from this branch: the **Now:** and **Proof:** lead, ## Before / after
       with the proof command and the stories next to the files a person sees, ## What changed with the changed
       files, ## Verification, "Part of LEG-<number>" from the branch name and the footer line. Every line to
       write starts with TODO, and check refuses the body until none is left. It never overwrites without --force.
check  checks the body with the same faults() the pr-body CI job runs, against the files this branch changes,
       and the title (--title, or the first commit's subject, which land uses) with ci/title.mjs. It names each
       fault with its fix. Exit 0 passes, 1 a fault, 2 a setup problem.

Then land it: node ci/dev.mjs land --no-wait, which reads ${DEFAULT_FILE}, then node ci/dev.mjs land --follow in the background.`

const root = resolve(import.meta.dirname, '../..')
const shown = (cwd, path) => (relative(cwd, path).startsWith('..') ? path : relative(cwd, path))

export function issueOf(branch) {
  const found = /(?:^|[/_-])leg-(\d+)(?=$|[/_-])/i.exec(branch ?? '')
  return found ? `LEG-${found[1]}` : null
}

const kebab = text => text.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

export function storyIdOf(source) {
  const head = /export\s+default\s*\{|const\s+meta\s*(?::[^=]+)?=\s*\{/.exec(source)
  const start = head ? head.index + head[0].length - 1 : -1
  const end = source.indexOf('\n}', start)
  let meta = start === -1 ? '' : source.slice(start + 1, end === -1 ? source.indexOf('}\n', start) : end)
  while (/\{[^{}]*\}/.test(meta)) meta = meta.replace(/\{[^{}]*\}/g, '')
  const field = name => new RegExp(`(?:^|[\\s,])${name}:\\s*(['"\`])([^'"\`]+)\\1`).exec(meta)?.[2]
  const prefix = field('id') ?? field('title')
  const story = /^export\s+const\s+([A-Z]\w*)/m.exec(source)?.[1]
  return prefix && story ? `${kebab(prefix)}--${kebab(story)}` : null
}

export function storyIds(root, paths, limit = 3) {
  const story = /\.stories\.[jt]sx?$/
  const stem = path => path.split('/').at(-1).replace(/\..*$/, '')
  const visible = paths.filter(seen)
  const ranked = new Map()
  const offer = (file, rank) => ranked.set(file, Math.min(rank, ranked.get(file) ?? rank))
  for (const path of visible) {
    if (story.test(path)) offer(path, 0)
    const folder = dirname(path)
    if (!existsSync(join(root, folder))) continue
    for (const name of readdirSync(join(root, folder)).sort()) if (story.test(name)) offer(join(folder, name), stem(name) === stem(path) ? 1 : 2)
  }
  const files = [...ranked].sort((a, b) => a[1] - b[1]).map(([file]) => file)
  const ids = []
  for (const file of files) {
    if (!existsSync(join(root, file))) continue
    const id = storyIdOf(readFileSync(join(root, file), 'utf8'))
    if (id && !ids.includes(id)) ids.push(id)
  }
  return ids.slice(0, limit)
}

const listed = (paths, limit) => `${paths.slice(0, limit).map(path => `\`${path}\``).join(', ')}${paths.length > limit ? ` and ${paths.length - limit} more` : ''}`

export function skeleton({ branch, paths, stories = [], footer = true }) {
  const issue = issueOf(branch)
  const shown = [...new Set(paths.filter(seen))]
  const pair = shown.length
    ? [
        `TODO This branch changes what a person sees (${listed(shown, 3)}). Before you land, take both pictures on CI and put the table it prints here in place of this line: \`node ci/proof.mjs --ci --story ${stories[0] ?? '<story id>'}\`${stories.length > 1 ? ` (other stories next to these files: ${stories.slice(1).map(id => `\`${id}\``).join(', ')})` : ''}, with \`--route <path>\` for an app screen. It needs no PR number. Then say in one sentence what to look at.`,
      ]
    : ['No visible change: TODO what changed instead, in one sentence.']
  return [
    '**Now:** TODO what is true after this change, in one sentence.',
    '**Proof:** TODO what you ran and what you saw, with counts.',
    '',
    '## Before / after',
    '',
    ...pair,
    '',
    '## What changed',
    '',
    `TODO what a reviewer reads first, part by part, with the files that hold it. This branch changes ${paths.length ? listed([...new Set(paths)], 12) : 'no file yet'}.`,
    '',
    '## Verification',
    '',
    '- `node ci/run.mjs changed`: TODO what it ran and which lanes it left to CI.',
    ...(issue ? ['', `Part of ${issue}.`] : []),
    ...(footer ? ['', FOOTER] : []),
    '',
  ].join('\n')
}

const STORY_FAULT = /^This changes what a person sees .* has (no|one) screenshot/

export function explain(found, { stories = [], pr = false } = {}) {
  return found.map(fault => {
    if (pr || !STORY_FAULT.test(fault)) return fault
    return `${fault} There is no PR yet, so leave out --pr: node ci/proof.mjs --ci --story ${stories[0] ?? '<story id>'} prints the table to paste.`
  })
}

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

function branchState() {
  const branch = git('branch', '--show-current')
  const paths = changedSince(root, mergeBase(root)).map(change => change.path)
  return { branch, paths }
}

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { out: { type: 'string' }, force: { type: 'boolean' }, 'no-footer': { type: 'boolean' }, title: { type: 'string' }, help: { type: 'boolean' } },
    })
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE}`)
    return 2
  }
  const { values, positionals: [command, file, ...extra] } = parsed
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  if (!['new', 'check'].includes(command) || extra.length || (command === 'new' && file)) {
    io.err(USAGE)
    return 2
  }
  const { branch, paths } = branchState()
  const stories = storyIds(root, paths)

  if (command === 'new') {
    const out = resolve(io.cwd, values.out ?? join(root, DEFAULT_FILE))
    if (existsSync(out) && !values.force) {
      io.err(`${shown(io.cwd, out)} exists. Check it with node ci/dev.mjs body check, or pass --force to write a new one over it.`)
      return 1
    }
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, skeleton({ branch, paths, stories, footer: !values['no-footer'] }))
    const title = git('log', '--reverse', '--format=%s', 'origin/main..HEAD').split('\n')[0]
    const problems = title ? checkTitle(title) : []
    io.out([
      `wrote   ${shown(io.cwd, out)}, ${paths.length} changed file${paths.length === 1 ? '' : 's'}, ${paths.filter(seen).length} a person sees`,
      title ? `title   ${title}${problems.length ? `: ${problems.join(' ')}` : ' (passes ci/title.mjs)'}` : 'title   none yet: land takes the first commit subject, or --title "type(scope): subject"',
      `next    replace every TODO line, then node ci/dev.mjs body check, then node ci/dev.mjs land --no-wait${values.out ? ` --body-file ${shown(io.cwd, out)}` : ''}`,
    ].join('\n'))
    return 0
  }

  const target = resolve(io.cwd, file ?? join(root, DEFAULT_FILE))
  if (!existsSync(target)) {
    io.err(`${shown(io.cwd, target)} does not exist. Write it with node ci/dev.mjs body new.`)
    return 2
  }
  const repository = repositoryOf(git('remote', 'get-url', 'origin'))
  const body = readFileSync(target, 'utf8')
  const found = [...explain(faults({ body, paths, repository }), { stories }), ...await missing(proofLinks(body, repository), { fetch: io.fetch })]
  const title = values.title ?? git('log', '--reverse', '--format=%s', 'origin/main..HEAD').split('\n')[0]
  const titled = title ? checkTitle(title).map(problem => `Title "${title}": ${problem} Pass land --title "type(scope): subject".`) : []
  const all = [...found, ...titled]
  if (all.length) {
    io.out(all.map((fault, at) => `${at + 1}. ${fault}`).join('\n'))
    io.out(`${all.length} fault${all.length === 1 ? '' : 's'} in ${shown(io.cwd, target)}. Nothing was sent anywhere.`)
    return 1
  }
  io.out(`${shown(io.cwd, target)} passes the pr-body check${title ? ` and the title "${title}" passes ci/title.mjs` : ''}. Land it: node ci/dev.mjs land --no-wait${file ? ` --body-file ${shown(io.cwd, target)}` : ''}, then node ci/dev.mjs land --follow in the background.`)
  return 0
}
