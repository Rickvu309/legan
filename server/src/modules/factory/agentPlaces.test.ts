import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixedClock } from '../../platform/testing/index.ts'
import type { Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import { createAgentLane } from './agent.ts'
import type { Factory } from './context.ts'

type Provider = Parameters<RunsHandle['tools']>[0]

test('only Claude Code gets the tools of a Factory chat, and only its turn should have them', async () => {
  const providers: Provider[] = []
  const runs = { tools: (provider: Provider) => void providers.push(provider), promptRules: () => {}, namedFiles: () => {} }
  const records = { trueSince: async () => ({ now: true, rev: 1, from: 1 }) }
  createAgentLane({ platform: { clock: fixedClock() }, records, runs } as unknown as Factory)
  const expected: [string | undefined, string][] = []
  const given = await Promise.all(['claude', 'codex', undefined, 'third'].map(async agent => {
    const run = { runId: 'run_1', accountId: 'acct_1', sessionId: 'ses-1', projectId: 'portal', factory: { record: null }, agent, agentVersion: '99.0.0', expects: (what: string) => void expected.push([agent, what]) }
    const tools = await Promise.all(providers.map(provider => provider({ query: async () => ({ rows: [] }) } as unknown as Tx, run as unknown as Parameters<Provider>[1])))
    return tools.some(Boolean)
  }))
  assert.deepEqual(given, [true, false, false, false])
  assert.deepEqual(expected, [['claude', 'factory']])
})
