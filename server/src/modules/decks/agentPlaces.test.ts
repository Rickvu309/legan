import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, type Module, type Tx, type Use } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { runs, type RunsHandle } from '../runs/index.ts'
import { decks } from './index.ts'

type Provider = Parameters<RunsHandle['tools']>[0]

test('only Claude Code gets the slide tools', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const providers: Provider[] = []
  const kept = { tools: (provider: Provider) => void providers.push(provider), slidesReady: () => {} }
  const use = ((module: Module) => (module === (runs as Module) ? kept : {})) as Use
  const handle = decks.start(platform, use)
  const asked: string[] = []
  handle.targets(async (_accountId, run) => { asked.push(run.runId); return null })
  for (const agent of ['claude', 'codex', undefined, 'third']) {
    const run = { runId: String(agent), accountId: newId('acct'), factory: null, mode: 'work', agent, runnerVersion: '99.0.0', agentVersion: '99.0.0' }
    for (const provider of providers) await provider({} as Tx, run as unknown as Parameters<Provider>[1])
  }
  assert.deepEqual(asked, ['claude'])
})
