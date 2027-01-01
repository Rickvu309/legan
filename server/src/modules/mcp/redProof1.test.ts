import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
const M: [string, string, string, string][] = [
 [
  "control",
  "/mcp/tools/wait.ts",
  "const WAIT_MS",
  "const WAIT_MS"
 ],
 [
  "needs: ids only",
  "/mcp/tools/wait.ts",
  "JSON.stringify([id, status, changedAt, facts])",
  "id"
 ],
 [
  "needs: only the 20 shown in the mark",
  "/mcp/tools/wait.ts",
  "mark: open.map(",
  "mark: shown.map("
 ],
 [
  "needs: working counts",
  "/mcp/tools/wait.ts",
  ".filter(({ status }) => status !== 'working')",
  ""
 ],
 [
  "needs: cut not said",
  "/mcp/tools/wait.ts",
  "...(open.length > MOST_NEEDS ? [`Only",
  "...(false ? [`Only"
 ],
 [
  "raw state of a run on the move",
  "/mcp/tools/wait.ts",
  "run.moving?.state === 'starting' ? 'stopping' : run.state",
  "run.state"
 ],
 [
  "move of a run not told",
  "/mcp/tools/wait.ts",
  "move: moveOf(run, 'work')",
  "move: null"
 ],
 [
  "move of an order not told",
  "/mcp/tools/wait.ts",
  "move: moveOf(run, 'build')",
  "move: null"
 ],
 [
  "move of an attempt not told",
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
    const { stdout, status } = spawnSync(process.execPath, ['--test', '--test-reporter=spec', 'src/modules/mcp/tools/wait.test.ts', 'src/modules/mcp/waits.test.ts'], { env, encoding: 'utf8', timeout: 300_000 })
    const at = stdout.indexOf('failing tests:')
    const red = [...(at < 0 ? '' : stdout.slice(at)).matchAll(/^✖ (.*) \(/gm)].map(m => m[1]!.slice(0, 90))
    return `${status === 0 ? 'GREEN' : 'red'} | ${name} | ${red.length} | ${red.slice(0, 3).join(' ; ')} ${stdout.includes('NOT FOUND') ? 'NOT FOUND' : ''} ${/ℹ pass (\d+)/.exec(stdout)?.[0] ?? stdout.slice(-300)}`
  })
  assert.fail(`REPORT\n${lines.map(line => line.slice(0, 460)).join('\n')}\nEND`)
})
