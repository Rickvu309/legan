import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const summary = 'nx.json names every file outside app/ that an app test reads, so a change to that file runs the app tests'
export const fix = 'add "{workspaceRoot}/<file>" to namedInputs.appTestReads in nx.json.'

const TESTS = ['app/src/**/*.test.{ts,tsx,js,mjs}', 'app/scripts/**/*.test.mjs']
const OUTSIDE = /['"`](?:\.\.\/)+((?:server|site|runner|cli)\/[\w./-]+\.\w+)['"`]/g

export function readsOutsideApp(root) {
  const reads = new Map()
  for (const file of globSync(TESTS, { cwd: root }).map(path => path.replaceAll('\\', '/')).sort()) {
    for (const [, path] of readFileSync(join(root, file), 'utf8').matchAll(OUTSIDE)) if (!reads.has(path)) reads.set(path, file)
  }
  return reads
}

export function check({ root }) {
  const named = new Set(JSON.parse(readFileSync(join(root, 'nx.json'), 'utf8')).namedInputs.appTestReads)
  return [...readsOutsideApp(root)].filter(([path]) => !named.has(`{workspaceRoot}/${path}`)).map(([path, file]) => `${file}  reads ${path}, which appTestReads in nx.json does not name`)
}
