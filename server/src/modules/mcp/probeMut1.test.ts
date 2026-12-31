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
  "door gives a wait the limit of a read",
  "/mcp/door.ts",
  "const waits = tool && !tool.writes ? tool.waits : undefined\n",
  "const waits = tool && !tool.writes ? tool.waits && { answerMs: 30_000 } : undefined\n"
 ],
 [
  "second server is deaf",
  "/workspace/subscribe.ts",
  "const onNotify = (payload: string | null) => {",
  "const nth = ((globalThis as any).nth = ((globalThis as any).nth ?? 0) + 1)\n  const onNotify = (payload: string | null) => {\n    if (nth === 7) return"
 ],
 [
  "listens after its look",
  "/mcp/tools/wait.ts",
  "if (isLast || digest(seen.mark) !== given) return answerOf(seen)",
  "changed = new AbortController()\n            if (isLast || digest(seen.mark) !== given) return answerOf(seen)"
 ],
 [
  "controller made after the look",
  "/mcp/tools/wait.ts",
  "changed = new AbortController()\n            const rested",
  "const rested"
 ],
 [
  "listener never freed",
  "/mcp/tools/wait.ts",
  "          free()\n",
  ""
 ],
 [
  "no rest between looks",
  "/mcp/tools/wait.ts",
  "            await rested\n",
  ""
 ],
 [
  "wait counted as a read",
  "/mcp/door.ts",
  "waits ? 'wait' : 'read', AbortSignal",
  "'read', AbortSignal"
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
