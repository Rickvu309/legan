import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
const M: [string, string, string, string][] = [
 [
  "member asks the Factory",
  "/mcp/tools/wait.ts",
  "workspace === person ? await reads",
  "true ? await reads"
 ],
 [
  "no rest between looks",
  "/mcp/tools/wait.ts",
  "            await rested\n",
  ""
 ],
 [
  "one controller for the whole wait",
  "/mcp/tools/wait.ts",
  "            changed = new AbortController()\n",
  ""
 ],
 [
  "no longest time for a look",
  "/mcp/tools/wait.ts",
  ", { endsAt: performance.now() + LOOK_MS }",
  ""
 ],
 [
  "slow look: words of a read",
  "/mcp/call.ts",
  "tool.waits ? 'wait' : 'read'",
  "'read'"
 ],
 [
  "door gives a wait the limit of a read",
  "/mcp/door.ts",
  "waits ? { answerMs: waits.answerMs, databaseMs: waits.answerMs + 250, late: LATE.wait } : READS",
  "READS"
 ],
 [
  "cursor bound to the first id only",
  "/mcp/tools/wait.ts",
  "[asked, later].map(nameOf)",
  "[asked].map(nameOf)"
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
