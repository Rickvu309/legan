import { execFile, execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs, promisify } from 'node:util'
import { changes } from '../changes.mjs'
import { changedSince, mergeBase } from '../diff.mjs'
import { readRegistry } from '../nx.mjs'
import { cachedTargets, globRegex } from '../nx/audit.mjs'
import { branchCommits, commitFaults, faults, repositoryOf } from '../pr-body.mjs'
import { selectTests } from '../tests.mjs'
import { checkTitle } from '../title.mjs'

export const summary = 'before pushing, check this diff and optionally a pull request body and title offline'
const usage = 'Usage: node ci/dev.mjs preflight [<body file>] [--title "type(scope): subject"]'
const root = resolve(import.meta.dirname, '../..')
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim()

export function jobsFor(diff) {
  if (!diff.length) return []
  const jobs = [
    { file: 'ci/comments.mjs', fix: 'Remove the comments at the reported lines.' },
    { file: 'ci/checks.mjs', fix: 'Follow the fix printed for each failed rule.' },
  ]
  const paths = diff.map(change => change.path)
  const reshaped = diff.filter(change => change.status !== 'M').map(change => change.path)
  const packs = cachedTargets(readRegistry(root), JSON.parse(readFileSync(resolve(root, 'nx.json')))).find(target => target.id === 'ci:boundaries')
  if (packs.include.map(globRegex).some(pattern => paths.some(path => pattern.test(path)))) {
    jobs.push({ file: 'ci/nx/boundaries.mjs', fix: 'Use the public entry of the owning pack and respect pack.yml dependencies.' })
  }
  const stories = 'ci/stories.test.mjs'
  if (selectTests(root, paths, reshaped).tests.includes(stories)) {
    jobs.push({ file: stories, fix: 'Resolve missing imports and connect unreachable files to a story, preview or app entry.' })
  }
  if (changes(paths).stories) {
    jobs.push({ file: 'app/scripts/check-overview.mjs', fix: 'Check the story title and the matching section in app/src/design-system/docs/Overview.tsx.' })
  }
  return jobs
}

const execute = file => promisify(execFile)(process.execPath, [file], {
  cwd: root, maxBuffer: 2 ** 24,
  env: { ...process.env, LEGAN_CHECK_FLOWS: '1', LEGAN_REUSE_SCANS: '1', LEGAN_REUSE_PERSONA: '1' },
})

export async function preflight(io, { diff, commits, file, title, repository }, runJob = execute) {
  const jobs = jobsFor(diff)
  const results = jobs.map(async ({ file, fix }) => {
    try {
      const { stdout } = await runJob(file)
      io.out('pass  ' + file)
      if (stdout.includes('not checked:')) io.out(stdout.trim())
      return true
    } catch (error) {
      const details = [error.stdout, error.stderr].join('\n').split('\n').filter(line => !/^(pass  |✔ )/.test(line)).join('\n').trim()
      io.out(`fail  ${file}\n${details || error.message}\nFix: ${fix}`)
      return false
    }
  })
  const problems = commitFaults(commits)
  if (title !== undefined) problems.push(...checkTitle(title).map(problem => `Title: ${problem} Supply --title "type(scope): subject".`))
  else io.out('not checked: pull request title (no commit or --title)')
  if (file) {
    try {
      const body = readFileSync(resolve(io.cwd, file), 'utf8')
      problems.push(...faults({ body, paths: diff.map(change => change.path), repository }).map(problem => `${file}: ${problem}`))
    } catch (error) {
      problems.push(`${file}: ${error.message}. Supply a readable body file.`)
    }
  } else io.out('not checked: pull request body (supply a file)')
  if (problems.length) io.out('fail  pull request\n' + problems.join('\n'))
  else if (file || title || commits.length) io.out('pass  ' + [file, title && 'title', commits.length && 'commit credits'].filter(Boolean).join(', '))
  if (!diff.length) io.out('No files changed since the merge base with origin/main.')
  const passed = await Promise.all(results)
  io.out('not checked: whether the pictures can be opened, rendered Overview links, or CI beyond the checks listed above.')
  return problems.length || passed.includes(false) ? 1 : 0
}

export function run(argv, io) {
  const { values, positionals: [file, ...rest] } = parseArgs({ args: argv, allowPositionals: true, options: { title: { type: 'string' }, help: { type: 'boolean' } } })
  if (values.help || rest.length) {
    io.out(usage)
    return values.help ? 0 : 2
  }
  const base = mergeBase(root)
  return preflight(io, {
    diff: changedSince(root, base), commits: branchCommits(root, base), file,
    repository: file && repositoryOf(git('remote', 'get-url', 'origin')),
    title: values.title ?? (git('log', '--reverse', '--format=%s', 'origin/main..HEAD').split('\n')[0] || undefined),
  })
}
