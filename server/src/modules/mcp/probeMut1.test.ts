import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
const M: [string, string, string, string, string[]][] = [
 [
  "control",
  "/mcp/building.ts",
  "const BUILDS",
  "const BUILDS",
  [
   "src/modules/mcp/building.test.ts",
   "src/modules/factory/connectionLine.test.ts"
  ]
 ],
 [
  "connection of this person",
  "/mcp/building.ts",
  " && grant.person === who.person",
  "",
  [
   "src/modules/mcp/building.test.ts"
  ]
 ],
 [
  "connection of this workspace",
  "/mcp/building.ts",
  "grant?.workspace === who.workspace &&",
  "grant !== null &&",
  [
   "src/modules/mcp/building.test.ts"
  ]
 ],
 [
  "waiting order starts (acting never given)",
  "/mcp/building.ts",
  "return work('switched_off')",
  "return work('switched_off')\n    if (who.agent) return work(null)",
  [
   "src/modules/mcp/realActions.test.ts"
  ]
 ],
 [
  "switched off: building",
  "/mcp/building.ts",
  "if (!grants.isOpenIn(who.workspace)) return work('switched_off')",
  "",
  [
   "src/modules/mcp/realActions.test.ts"
  ]
 ],
 [
  "switched off: sentence",
  "/factory/presses.ts",
  "if (by === 'switched_off') throw SWITCHED_OFF",
  "if (by === 'switched_off') throw hasEnded(agent)",
  [
   "src/modules/factory/connectionLine.test.ts"
  ]
 ],
 [
  "missing parent refused for a connection",
  "/factory/actions/plan.ts",
  "await within(store)(tx, workspace, collection, project, [parent], 'The parent')",
  "",
  [
   "src/modules/factory/actions.test.ts"
  ]
 ],
 [
  "missing parent refused for the page too",
  "/factory/actions/plan.ts",
  "if (!agent) return\n    await records.mutate",
  "await records.mutate",
  [
   "src/modules/factory/actions.test.ts"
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
