import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
const M: [string, string, string, string][] = [
 [
  "facts not in the mark",
  "/mcp/tools/wait.ts",
  "told.map(([name, fact]) => [name, typeof fact === 'string' ? fact.replace(AHEAD, '') : fact])]",
  "]"
 ],
 [
  "only names of facts in the mark",
  "/mcp/tools/wait.ts",
  "[name, typeof fact === 'string' ? fact.replace(AHEAD, '') : fact]",
  "[name]"
 ],
 [
  "jobs ahead in the mark",
  "/mcp/tools/wait.ts",
  "typeof fact === 'string' ? fact.replace(AHEAD, '') : fact]",
  "fact]"
 ],
 [
  "delivery not in the mark of an order",
  "/mcp/tools/wait.ts",
  "status, rev, deliveryRev, told",
  "status, rev, told"
 ],
 [
  "move not told for a work order",
  "/mcp/tools/wait.ts",
  "move: moveOf(run, 'build') }, next: [id, ...",
  "move: null }, next: [id, ..."
 ],
 [
  "move not told for an attempt",
  "/mcp/tools/wait.ts",
  "move: moveOf(attempt, 'build')",
  "move: null"
 ]
]
test('mutants', { timeout: 3_000_000 }, () => {
  const hook = join(mkdtempSync(join(tmpdir(), 'mut-')), 'hook.mjs')
  writeFileSync(hook, `import { registerHooks } from 'node:module'
const [end, from, to] = JSON.parse(process.env.MUT)
registerHooks({ load(url, context, next) { const got = next(url, context); if (!url.endsWith(end)) return got; const s = String(typeof got.source === 'string' ? got.source : Buffer.from(got.source)); if (!s.includes(from)) { console.log('NOT FOUND'); return got } return { ...got, source: s.replace(from, () => to) } } })
`)
  const lines = M.map(([name, end, from, to]) => {
    const env: NodeJS.ProcessEnv = { ...process.env, MUT: JSON.stringify([end, from, to]), NODE_OPTIONS: `--import ${hook}` }
    delete env['NODE_TEST_CONTEXT']
    const { stdout, status } = spawnSync(process.execPath, ['--test', '--test-reporter=spec', 'src/modules/mcp/tools/wait.test.ts', 'src/modules/mcp/waits.test.ts', 'src/modules/mcp/limits.test.ts'], { env, encoding: 'utf8', timeout: 240_000 })
    const at = stdout.indexOf('failing tests:')
    const red = [...(at < 0 ? '' : stdout.slice(at)).matchAll(/^✖ (.*) \(/gm)].map(m => m[1]!.slice(0, 80))
    return `${status === 0 ? 'GREEN' : 'red'} | ${name} | ${red.length} | ${red.slice(0, 4).join(' ; ')} ${stdout.includes('NOT FOUND') ? 'NOT FOUND' : ''} ${/ℹ pass (\d+)/.exec(stdout)?.[0] ?? stdout.slice(-300)}`
  })
  assert.fail(`REPORT\n${lines.map(line => line.slice(0, 420)).join('\n')}\nEND`)
})
