import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { builder as anyBuilder } from './builder.mjs'
import { repository, run } from './git-fixture.mjs'

const ready = mkdtempSync(join(tmpdir(), 'legan-builds-source-'))
process.on('exit', () => rmSync(ready, { recursive: true, force: true }))
let made = null
function copied(dir, name) {
  made ??= repository(ready, name)
  const [bare, folder] = [join(dir, `${name}.git`), join(dir, name)]
  for (const [from, to] of [[made.bare, bare], [made.folder, folder]]) cpSync(from, to, { recursive: true })
  const config = join(folder, '.git/config')
  writeFileSync(config, readFileSync(config, 'utf8').replaceAll(made.bare, bare))
  return { ...made, bare, folder }
}
export const builder = (t, options) => anyBuilder(t, { sourceIn: copied, ...options })

export const stateOf = folder => ({ head: run(folder, 'rev-parse', 'HEAD'), branch: run(folder, 'branch', '--show-current'), status: run(folder, 'status', '--porcelain'), worktrees: run(folder, 'worktree', 'list'), config: readFileSync(join(folder, '.git/config'), 'utf8') })

export const DAY_MS = 24 * 60 * 60 * 1000
export const buildId = number => `run_${String(number).padStart(26, '0')}`
