import { execFileSync } from 'node:child_process'
import { findSeams } from '../seams.mjs'

export const summary = 'each project imports only the projects its implicitDependencies in ci/nx/projects.json list, files ts-packwerk skips use public files, only lib/remote calls /api and only lib asks remoteMode()'
export const fix = 'import a public file, or move the call into app/src/lib. There is no list of allowed crossings. The rules are in Boundaries in ci/AGENTS.md.'

export function check({ root }) {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean)
  return findSeams({ root, files }).map(f => `${f.file}:${f.line}  ${f.rule}  ${f.message}`)
}
