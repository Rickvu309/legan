import { spawnSync } from 'node:child_process'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'

const cases = JSON.parse(readFileSync(new URL('./carried.json', import.meta.url), 'utf8')) as { text: string; to: string; change?: [string, string, string] }[]
const root = new URL('../', import.meta.url).pathname

test('carried', { timeout: 600_000 }, () => {
  for (const { text, to, change } of cases) {
    copyFileSync(`${root}src/${text}`, `${root}${to}`)
    if (change) {
      const [file, from, next] = change
      const now = readFileSync(`${root}${file}`, 'utf8')
      if (!now.includes(from)) throw new Error(`Not there: ${from}`)
      writeFileSync(`${root}${file}`, now.replace(from, next))
    }
    const { NODE_TEST_CONTEXT: _, ...env } = process.env
    const { stdout, stderr } = spawnSync(process.execPath, ['--test', '--test-reporter=spec', to], { cwd: root, env, encoding: 'utf8', maxBuffer: 1e9 })
    process.stdout.write(`CASE ${to} ${change ? 'changed' : 'as it is'}\n${stdout}${stderr.slice(0, 3000)}\n`)
  }
  throw new Error('Red on purpose, so that the lines above are printed')
})
