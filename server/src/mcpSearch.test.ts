import assert from 'node:assert/strict'
import { test } from 'node:test'
import { modules } from './modules.ts'
import { testSignIn } from './modules/identity/index.ts'
import { runs, type RunsHandle } from './modules/runs/index.ts'
import { startModules } from './platform/index.ts'
import { testApp, testPlatform } from './platform/testing/index.ts'

test('MCP and subagents each open search for their own workspaces and leave the others closed', async t => {
  const { app, platform } = await testApp(modules)
  t.after(() => platform.close())
  const signIn = async () => (await testSignIn(app, platform)).accountId
  const outside = await signIn()
  const chats = await signIn()
  const neither = await signIn()
  const next = await testPlatform({
    database: platform.database,
    mcp: { mode: 'list', accounts: new Set([outside]), host: 'mcp.legan.test' },
    subagents: { mode: 'list', accounts: new Set([chats]) },
  })
  t.after(() => next.close())
  const work = startModules(modules, next)[modules.indexOf(runs)] as RunsHandle
  for (const [index, workspace] of [outside, chats, neither].entries()) {
    const sessionId = `ses-${index}`
    const { id } = await work.start(workspace, { sessionId, agent: 'claude', message: 'Picnic', startedBy: workspace })
    const hits = await work.search.look({ workspace, person: workspace }, 'picnic', null, 10)
    assert.deepEqual(hits.map(hit => hit.runId), workspace === neither ? [] : [id])
  }
})
