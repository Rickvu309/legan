import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
const M: [string, string, string, string][] = [
 [
  "refused move not told",
  "/mcp/tools/wait.ts",
  "return state === 'refused' ?",
  "return false ?"
 ],
 [
  "moving.next not followed",
  "/mcp/tools/wait.ts",
  "last.moving?.next ? last.moving.next !== run.id : last.state !== 'waiting_input'",
  "last.state !== 'waiting_input'"
 ],
 [
  "words of the facts not in the mark",
  "/mcp/tools/wait.ts",
  "told.map(([name, fact]) => [name, typeof fact === 'string' ? fact.replace(AHEAD, '') : fact])",
  "told.map(([name]) => name)"
 ],
 [
  "jobs ahead in the mark",
  "/mcp/tools/wait.ts",
  "typeof fact === 'string' ? fact.replace(AHEAD, '') : fact]",
  "fact]"
 ],
 [
  "revision of the delivery not in the mark",
  "/mcp/tools/wait.ts",
  "rev, deliveryRev, told",
  "rev, told"
 ],
 [
  "messages not told",
  "/mcp/tools/wait.ts",
  "messages: line.length ?",
  "messages: false ?"
 ],
 [
  "messages of somebody else told like own",
  "/mcp/tools/wait.ts",
  "?.person === person",
  " !== undefined"
 ],
 [
  "cursor of another record taken",
  "/mcp/tools/wait.ts",
  "names.includes(nameOf(asked)) ? before : undefined",
  "before"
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
