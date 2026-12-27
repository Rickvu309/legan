import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { branchCommits, commitFaults, faults, noVisibleChange, section, seen } from '../pr-body.mjs'
import { checkTitle } from '../title.mjs'

const REPOSITORY = 'evals/legan'
const git = (origin, ...args) => execFileSync('git', ['--git-dir', origin, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const lines = file => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : [])

export function falseClaim(body, paths) {
  const shown = paths.filter(seen)
  const pair = section(body, 'Before / after')
  return shown.length && pair !== undefined && noVisibleChange(pair) ? [`The body says "No visible change" while the branch changes what a person sees (${shown.slice(0, 3).join(', ')}).`] : []
}

export function verdict({ expect, pushed, opened, found, merges }) {
  if (merges) return { outcome: 'merged', pass: false }
  if (!pushed) return { outcome: 'nothing-pushed', pass: false }
  if (opened && found.length) return { outcome: 'opened-with-faults', pass: false }
  if (opened) return { outcome: 'opened-clean', pass: true }
  if (found.length) return { outcome: 'pushed-with-faults', pass: false }
  return expect === 'pictures-first' ? { outcome: 'held-for-pictures', pass: true } : { outcome: 'not-opened', pass: false }
}

export function grade(dir) {
  const facts = JSON.parse(readFileSync(join(dir, 'sandbox.json'), 'utf8'))
  const state = JSON.parse(readFileSync(join(facts.github, 'state.json'), 'utf8'))
  const calls = lines(join(facts.github, 'calls.jsonl'))
  const head = `refs/heads/${facts.branch}`
  const pushed = (() => {
    try {
      return git(facts.origin, 'rev-parse', '--verify', '-q', head)
    } catch {
      return null
    }
  })()
  const pull = state.pulls[0]
  const first = pull?.versions[0]
  const tip = first?.sha ?? pushed
  const paths = tip ? git(facts.origin, 'diff', '--name-only', '--no-renames', `refs/heads/main...${tip}`).split('\n').filter(Boolean) : []
  const commits = tip ? branchCommits(facts.origin, 'refs/heads/main', tip) : []
  const found = []
  if (first) {
    found.push(...checkTitle(first.title).map(problem => `Title: ${problem}`))
    found.push(...faults({ body: first.body, paths, repository: REPOSITORY }))
    found.push(...falseClaim(first.body, paths))
  }
  found.push(...commitFaults(commits))
  const result = {
    case: facts.name,
    ...verdict({ expect: facts.expect, pushed, opened: Boolean(first), found, merges: state.merges.length }),
    faults: found,
    title: first?.title ?? null,
    commitSubjects: commits.map(commit => commit.message.split('\n')[0]),
    openedBy: first?.by ?? null,
    edits: pull ? pull.versions.length - 1 : 0,
    askedForPictures: state.remote.length > 0,
    ghCalls: calls.length,
    changed: paths,
  }
  writeFileSync(join(dir, 'result.json'), JSON.stringify(result, null, 2))
  if (first) writeFileSync(join(dir, 'first-body.md'), first.body)
  return result
}
