import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
const M: [string, string, string, string][] = [
 [
  "cursor of anything is taken",
  "/mcp/tools/wait.ts",
  "names.includes(nameOf(asked)) ? before : undefined",
  "before"
 ],
 [
  "later id not in the cursor",
  "/mcp/tools/wait.ts",
  "new Set([asked, later].map(nameOf))",
  "new Set([asked].map(nameOf))"
 ],
 [
  "chat of somebody else told like an own one",
  "/mcp/tools/wait.ts",
  "if (!isOwn) return",
  "if (false) return"
 ],
 [
  "paused behind a refused one not told apart",
  "/mcp/tools/wait.ts",
  ".some(({ state }) => state === 'refused')\n  return [",
  ".some(() => false)\n  return ["
 ],
 [
  "refused line not marked",
  "/mcp/tools/wait.ts",
  "(line?.why.kind === 'refused' ? start : { own: start })",
  "({ own: start })"
 ],
 [
  "newest run of a chat not followed in the line",
  "/mcp/tools/wait.ts",
  "const line = first ? [] : chat?.line ?? []",
  "const line = chat?.line ?? []"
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
