import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
const M: [string, string, string, string, string[]][] = [
 [
  "control",
  "/factory/caseWords.ts",
  "const MARKS",
  "const MARKS",
  [
   "src/modules/factory/caseWords.test.ts",
   "src/modules/mcp/tools/plan.test.ts"
  ]
 ],
 [
  "newest approval: last one listed",
  "/factory/caseWords.ts",
  "if (approved.at > (approvedAt.get(one) ?? '')) ",
  "",
  [
   "src/modules/mcp/tools/plan.test.ts"
  ]
 ],
 [
  "newest approval: first one listed",
  "/factory/caseWords.ts",
  "if (approved.at > (approvedAt.get(one) ?? '')) ",
  "if (!approvedAt.has(one)) ",
  [
   "src/modules/mcp/tools/plan.test.ts"
  ]
 ],
 [
  "approval at the same moment",
  "/factory/caseWords.ts",
  "data.agentWords < (approvedAt",
  "data.agentWords <= (approvedAt",
  [
   "src/modules/mcp/tools/plan.test.ts"
  ]
 ],
 [
  "backslashes before decoding",
  "/factory/caseWords.ts",
  "value.replaceAll('\\\\', '')",
  "value",
  [
   "src/modules/factory/caseWords.test.ts"
  ]
 ],
 [
  "decoding",
  "/factory/caseWords.ts",
  "decodeString(value.replaceAll('\\\\', ''))",
  "value.replaceAll('\\\\', '')",
  [
   "src/modules/factory/caseWords.test.ts"
  ]
 ]
]
test('mutants', { timeout: 3_000_000 }, () => {
  const hook = join(mkdtempSync(join(tmpdir(), 'mut-')), 'hook.mjs')
  writeFileSync(hook, `import { registerHooks } from 'node:module'
const [end, from, to] = JSON.parse(process.env.MUT)
registerHooks({ load(url, context, next) { const got = next(url, context); if (!url.endsWith(end)) return got; const s = String(typeof got.source === 'string' ? got.source : Buffer.from(got.source)); if (!s.includes(from)) { console.log('NOT FOUND'); return got } return { ...got, source: s.replace(from, () => to) } } })
`)
  const lines = M.map(([name, end, from, to, files]) => {
    const env: NodeJS.ProcessEnv = { ...process.env, MUT: JSON.stringify([end, from, to]), NODE_OPTIONS: `--import ${hook}` }
    delete env['NODE_TEST_CONTEXT']
    const { stdout, status } = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...files], { env, encoding: 'utf8', timeout: 240_000 })
    const at = stdout.indexOf('failing tests:')
    const red = [...(at < 0 ? '' : stdout.slice(at)).matchAll(/^✖ (.*) \(/gm)].map(m => m[1]!.slice(0, 90))
    return `${status === 0 ? 'GREEN' : 'red'} | ${name} | ${red.length} | ${red.slice(0, 4).join(' ; ')} ${stdout.includes('NOT FOUND') ? 'NOT FOUND' : ''} ${/ℹ pass (\d+)/.exec(stdout)?.[0] ?? stdout.slice(-300)}`
  })
  assert.fail(`REPORT\n${lines.map(one => one.slice(0, 480)).join('\n')}\nEND`)
})
