import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
const M: [string, string, string, string][] = [
 [
  "working counts as a need",
  "/mcp/tools/wait.ts",
  ".filter(({ status }) => status !== 'working')",
  ""
 ],
 [
  "member sees the Factory",
  "/mcp/tools/wait.ts",
  "workspace === person ? await reads",
  "true ? await reads"
 ],
 [
  "scope not asked for a Factory id",
  "/mcp/tools/wait.ts",
  "return id && (await isOpen(look, kind, id)) ?",
  "return id ?"
 ],
 [
  "scope not asked for the newer one",
  "/mcp/tools/wait.ts",
  "newest !== id && (await isOpen(look, kind, newest)) ?",
  "newest !== id ?"
 ],
 [
  "scope not asked for the later runs",
  "/mcp/tools/wait.ts",
  "(await openOf(later)).at(-1)",
  "later.at(-1)"
 ],
 [
  "cause not in the mark of a run",
  "/mcp/tools/wait.ts",
  "['run', run.id, run.state, run.queuedCause]",
  "['run', run.id, run.state]"
 ],
 [
  "a move is not followed",
  "/mcp/tools/wait.ts",
  "last.moving?.next ? last.moving.next !== run.id : last.state !== 'waiting_input'",
  "last.state !== 'waiting_input'"
 ],
 [
  "mark of an order: revision only",
  "/mcp/tools/wait.ts",
  "mark: ['work_order', id, rev, delivery, run?.id ?? null, run?.queuedCause ?? null, cannotStart === null]",
  "mark: ['work_order', id, rev]"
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
