import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'

const cases = JSON.parse(readFileSync(new URL('./carried.json', import.meta.url), 'utf8')) as [string, string, string, string][]
const root = new URL('../', import.meta.url).pathname
const FILES = ['src/modules/mcp/tools/projects.test.ts', 'src/modules/workspace/projectRules.test.ts', 'src/modules/workspace/agentMarks.test.ts', 'src/modules/mcp/tools/read.test.ts']

test('one at a time', { timeout: 600_000 }, () => {
  for (const [name, file, from, to] of cases) {
    const was = file && readFileSync(`${root}${file}`, 'utf8')
    if (file) writeFileSync(`${root}${file}`, was.replace(from, () => to))
    const { NODE_TEST_CONTEXT: _, ...env } = process.env
    const { stdout } = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...FILES], { cwd: root, env, encoding: 'utf8', maxBuffer: 1e9 })
    if (file) writeFileSync(`${root}${file}`, was)
    const failed = [...new Set([...stdout.matchAll(/^\s*✖ (.*?) \(/gm)].map(([, one]) => one))]
    const counts = [...stdout.matchAll(/ℹ (pass|fail) (\d+)/g)].map(([, a, b]) => `${a} ${b}`).join(', ')
    process.stdout.write(`MUTANT ${failed.length ? 'RED  ' : 'GREEN'} ${name} | ${counts} | ${failed.slice(0, 4).join(' ;; ')}\n`)
  }
  throw new Error('Red on purpose, so that the lines above are printed')
})
