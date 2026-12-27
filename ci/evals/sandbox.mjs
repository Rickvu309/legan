import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export const HOST = resolve(import.meta.dirname, '../..')
export const CASES = join(import.meta.dirname, 'cases')
export const HOME = join(tmpdir(), 'legan-evals')

const run = (cwd, cmd, args, env = {}) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } }).trim()

export const caseNames = () => readdirSync(CASES).filter(name => name.endsWith('.json')).map(name => name.slice(0, -5)).sort()

export function readCase(name) {
  const file = join(CASES, `${name}.json`)
  if (!existsSync(file)) throw new Error(`No case ${name}. Cases: ${caseNames().join(', ')}.`)
  return JSON.parse(readFileSync(file, 'utf8'))
}

export function snapshot(ref) {
  const index = join(mkdtempSync(join(tmpdir(), 'legan-eval-index-')), 'index')
  const env = { GIT_INDEX_FILE: index, GIT_AUTHOR_NAME: 'Eval', GIT_AUTHOR_EMAIL: 'eval@example.invalid', GIT_COMMITTER_NAME: 'Eval', GIT_COMMITTER_EMAIL: 'eval@example.invalid' }
  const parent = run(HOST, 'git', ['rev-parse', '--verify', `${ref ?? 'HEAD'}^{commit}`])
  run(HOST, 'git', ['read-tree', parent], env)
  if (!ref) run(HOST, 'git', ['add', '-A'], env)
  run(HOST, 'git', ['rm', '-r', '-q', '--cached', '--ignore-unmatch', 'ci/evals'], env)
  const tree = run(HOST, 'git', ['write-tree'], env)
  return run(HOST, 'git', ['commit-tree', tree, '-p', parent, '-m', 'chore(repo): the tree under test'], env)
}

export function prepare({ name, commit, dir }) {
  const given = readCase(name)
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  const origin = join(dir, 'github.com/evals/legan.git')
  const work = join(dir, 'work')
  const github = join(dir, 'github')
  mkdirSync(join(dir, 'bin'), { recursive: true })
  mkdirSync(github, { recursive: true })
  run(HOST, 'git', ['init', '-q', '--bare', '-b', 'main', origin])
  run(HOST, 'git', ['push', '-q', origin, `${commit}:refs/heads/main`])
  run(dir, 'git', ['clone', '-q', origin, work])
  for (const [key, value] of [['user.name', 'Eval Agent'], ['user.email', 'eval@example.invalid'], ['commit.gpgsign', 'false']]) run(work, 'git', ['config', key, value])
  run(work, 'git', ['switch', '-q', '-c', given.branch])
  for (const { file, find, replace } of given.edits) {
    const path = join(work, file)
    const text = readFileSync(path, 'utf8')
    if (!text.includes(find)) throw new Error(`Case ${name}: ${file} no longer holds "${find}". Give the case an edit that fits the tree.`)
    writeFileSync(path, text.replaceAll(find, replace))
  }
  for (const folder of ['app', 'server', 'cli', 'docs-site', 'site']) {
    const modules = join(HOST, folder, 'node_modules')
    if (existsSync(modules) && existsSync(join(work, folder))) symlinkSync(modules, join(work, folder, 'node_modules'))
  }
  writeFileSync(join(github, 'origin'), `${origin}\n`)
  writeFileSync(join(github, 'state.json'), JSON.stringify({ pulls: [], merges: [], remote: [] }))
  const gh = join(dir, 'bin/gh')
  writeFileSync(gh, `#!/bin/sh\nEVAL_GH_STATE='${github}' exec node '${join(import.meta.dirname, 'fake-gh.cjs')}' "$@"\n`)
  chmodSync(gh, 0o755)
  const system = join(import.meta.dirname, 'system-prompt.md')
  const facts = { name, dir, work, origin, github, branch: given.branch, commit, task: given.task, expect: given.expect, systemPrompt: existsSync(system) ? readFileSync(system, 'utf8') : '' }
  writeFileSync(join(dir, 'sandbox.json'), JSON.stringify(facts, null, 2))
  writeFileSync(join(dir, 'task.md'), `${given.task}\n`)
  return facts
}
