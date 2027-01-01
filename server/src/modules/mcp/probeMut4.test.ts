import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
const M: [string, string, string, string, string[]][] = [
 [
  "hidden requirement link",
  "/mcp/tools/plan.ts",
  "requirements: requirements.all",
  "requirements: requirements.sent",
  [
   "src/modules/mcp/tools/plan.test.ts"
  ]
 ],
 [
  "hidden link in the text",
  "/mcp/tools/plan.ts",
  "shown: body.filter(block => !closed.has(block))",
  "shown: body",
  [
   "src/modules/mcp/tools/plan.test.ts"
  ]
 ],
 [
  "links of a changed text named",
  "/mcp/tools/plan.ts",
  "{ ...links, [PLACES[kind]]: [present.id]",
  "{ [PLACES[kind]]: [present.id]",
  [
   "src/modules/mcp/tools/plan.test.ts"
  ]
 ],
 [
  "changed since",
  "/mcp/tools/plan.ts",
  "const hasMoved = row.rev !== target.after",
  "const hasMoved = false",
  [
   "src/modules/mcp/tools/plan.test.ts"
  ]
 ],
 [
  "scope of the answer",
  "/mcp/tools/plan.ts",
  "(await scope.keep(found, one => ({ [PLACES[kind]]: [one.id] })))[0]",
  "found[0]",
  [
   "src/modules/mcp/tools/plan.test.ts"
  ]
 ],
 [
  "edited blueprint: page too",
  "/factory/actions/plan.ts",
  "if (!agent || !id) return",
  "if (!id) return",
  [
   "src/modules/mcp/tools/plan.test.ts"
  ]
 ],
 [
  "edited blueprint of another project",
  "/factory/actions/plan.ts",
  "if (blueprint?.data.project !== project) return",
  "if (!blueprint) return",
  [
   "src/modules/mcp/tools/plan.test.ts"
  ]
 ],
 [
  "edited requirement that is hidden",
  "/factory/actions/plan.ts",
  "isOpen ? edited.key : null",
  "edited.key",
  [
   "src/modules/mcp/tools/plan.test.ts"
  ]
 ],
 [
  "edited requirement that is open",
  "/factory/actions/plan.ts",
  "isOpen ? edited.key : null",
  "null",
  [
   "src/modules/mcp/tools/plan.test.ts"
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
