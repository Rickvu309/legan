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
  "the date in the mark",
  "/mcp/tools/wait.ts",
  "open.map(({ id, status, facts }) => JSON.stringify([id, status, facts]))",
  "open.map(({ id, status, changedAt, facts }) => JSON.stringify([id, status, changedAt, facts]))"
 ],
 [
  "ids only in the mark",
  "/mcp/tools/wait.ts",
  "JSON.stringify([id, status, facts])",
  "id"
 ],
 [
  "a later message is followed",
  "/mcp/tools/wait.ts",
  "if (last.moving?.next ? last.moving.next !== run.id : last.state !== 'waiting_input') continue",
  ""
 ],
 [
  "the time covers only looks at a record",
  "/mcp/tools/wait.ts",
  "if (asked === undefined) return needsNow(call)",
  "if (asked === undefined) return db.sooner(performance.now() + 60_000, () => db.endingAt(Infinity, () => needsNow(call)))"
 ],
 [
  "no time for a look",
  "/mcp/tools/wait.ts",
  "db.sooner(performance.now() + LOOK_MS, () => seenNow(asked, call))",
  "seenNow(asked, call)"
 ],
 [
  "a part takes no place",
  "/platform/db.ts",
  "around.run({ ...before, endsAt: Math.min(",
  "around.run({ ...before, enter: undefined, endsAt: Math.min("
 ],
 [
  "a part may end later",
  "/platform/db.ts",
  "Math.min(endsAt, before?.endsAt ?? Infinity)",
  "endsAt"
 ],
 [
  "find tells the raw state",
  "/runs/otherChats.ts",
  "${stateIn('r')} as state",
  "state"
 ],
 [
  "read tells the raw state",
  "/mcp/kinds/runs.ts",
  "runs.shownState(run)",
  "run.state"
 ],
 [
  "wait tells the raw state",
  "/mcp/tools/wait.ts",
  "runs.shownState(run)",
  "run.state"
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
    const { stdout, status } = spawnSync(process.execPath, ['--test', '--test-reporter=spec', 'src/modules/mcp/tools/wait.test.ts', 'src/platform/db.test.ts'], { env, encoding: 'utf8', timeout: 300_000 })
    const at = stdout.indexOf('failing tests:')
    const red = [...(at < 0 ? '' : stdout.slice(at)).matchAll(/^✖ (.*) \(/gm)].map(m => m[1]!.slice(0, 90))
    return `${status === 0 ? 'GREEN' : 'red'} | ${name} | ${red.length} | ${red.slice(0, 3).join(' ; ')} ${stdout.includes('NOT FOUND') ? 'NOT FOUND' : ''} ${/ℹ pass (\d+)/.exec(stdout)?.[0] ?? stdout.slice(-300)}`
  })
  assert.fail(`REPORT\n${lines.map(line => line.slice(0, 460)).join('\n')}\nEND`)
})
