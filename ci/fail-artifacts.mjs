import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { blockLines } from './failing-lines.mjs'

const TAIL = 200

export function artifactsDir(env = process.env, root = process.cwd()) {
  if (env.CI_ARTIFACTS_DIR) return env.CI_ARTIFACTS_DIR
  if (env.CI) return join(root, 'ci-artifacts')
  return null
}

export function commandEscape(text) {
  return String(text).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')
}

export function propertyEscape(text) {
  return commandEscape(text).replaceAll(':', '%3A').replaceAll(',', '%2C')
}

const safeName = name => String(name).replaceAll(/[^\w.-]+/g, '-')

const listed = dir => existsSync(dir) ? readdirSync(dir) : []

export function failureText(lane, failures) {
  return failures.map(failure => {
    const output = (failure.output || '').trimEnd().split('\n')
    const cause = blockLines(output)
    return [`fail  ${failure.name}`, failure.cmd, '', ...cause, '', ...output.slice(-TAIL)].join('\n')
  }).join('\n\n') + `\n`
}

export function annotations(lane, failures) {
  return failures.flatMap(failure => {
    const lines = blockLines((failure.output || '').split('\n'))
    const title = `${lane}: ${failure.name}`
    const messages = lines.length ? lines : [failure.cmd || `${lane} failed`]
    return messages.map(message => `::error title=${propertyEscape(title)}::${commandEscape(message)}`)
  })
}

export function writeLaneFailure(dir, lane, failures) {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${safeName(lane)}.txt`)
  writeFileSync(file, failureText(lane, failures))
  return file
}

export function reportLaneFailure(lane, failures, { env = process.env, root = process.cwd(), log = console.log } = {}) {
  const dir = artifactsDir(env, root)
  if (dir) writeLaneFailure(dir, lane, failures)
  if (env.GITHUB_ACTIONS) for (const line of annotations(lane, failures)) log(line)
}

export function ensureArtifacts(dir, job = process.env.GITHUB_JOB || 'job') {
  mkdirSync(dir, { recursive: true })
  if (listed(dir).length) return dir
  writeFileSync(join(dir, 'job.txt'), `${job} failed before the lane wrote screenshots or command output.\n`)
  return dir
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, '..')
  const dir = artifactsDir(process.env, root) ?? join(root, 'ci-artifacts')
  ensureArtifacts(dir)
}
