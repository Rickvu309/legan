import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TODO, compare, findSeams } from '../seams.mjs'

export const summary = 'each top-level folder imports only the folders it may, files ts-packwerk skips use public files, only lib/remote calls /api and only lib asks remoteMode()'
export const fix = 'import a public file, or move the call into app/src/lib; when you fixed a crossing, run node ci/seams.mjs --update. The rules are in Boundaries in AGENTS.md.'

export function check({ root }) {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean)
  const todo = existsSync(join(root, TODO)) ? JSON.parse(readFileSync(join(root, TODO), 'utf8')) : {}
  const { fresh, stale } = compare(findSeams({ root, files }), todo)
  return [
    ...fresh.map(f => `${f.file}:${f.line}  ${f.rule}  ${f.message}`),
    ...stale.map(s => `${s.file}  ${s.rule}  stale: ${TODO} lists ${s.listed}, the file has ${s.now}`),
  ]
}
