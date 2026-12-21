import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export const summary = 'app/src is TypeScript only: no .js, .jsx, .mjs or .cjs file'
export const fix = 'write it as .ts/.tsx: git mv it to the .ts or .tsx name, type it, and point every import at the new name.'

const JS = /\.[cm]?jsx?$/

export const javaScriptIn = paths => paths.filter(path => path.startsWith('app/src/') && JS.test(path))

export function check({ root }) {
  const listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'app/src'], { cwd: root, encoding: 'utf8' })
  const present = listed.split('\n').filter(path => path && existsSync(join(root, path)))
  return javaScriptIn([...new Set(present)].sort()).map(path => `${path} is JavaScript`)
}
