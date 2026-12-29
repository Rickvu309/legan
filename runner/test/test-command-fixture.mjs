import { EventEmitter } from 'node:events'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

export { HASH, KEY, WorkError, commandRun, notSaved, openedTools, packagesFor, shortened, step } from '../work.mjs'

export const builtHere = () => true
export const unsupported = () => null
export const mayBuild = () => {}
export const must = () => 'base'
export const talk = ({ prompt }) => ({ text: prompt })
export function checkout(repo, dir) {
  mkdirSync(join(dir, 'out'))
  repo.prepare(dir)
  return { dir, code: join(dir, 'code'), reads: [], setAside: () => join(dir, 'aside'), putBack() {}, showCommit() {} }
}

export function keep({ file }) {
  return { child: { stdout: new EventEmitter(), stderr: new EventEmitter() }, stop() {}, file }
}

export function drained({ child, file }) {
  for (const chunk of file.chunks) child.stdout.emit('data', Buffer.from(chunk))
  file.after?.()
  return { code: file.code, ms: 10, left: 0 }
}
