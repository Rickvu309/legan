import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { LENDS_CODEX_FROM } from '../machines/testing/install.ts'
import { setupBuilds } from './testing/builds.ts'

const PROGRAM = { id: 'codex', name: 'Codex', version: '0.177.3', model: null }
const SIGN_IN = { agent: 'codex', method: 'chatgpt', plan: 'plus', label: 'c•••@e•••.com', fingerprint: 'c'.repeat(64), expiresAt: null }

for (const router of [false, true]) test(`a waiting build whose account Legan no longer lends ends with the reason, ${router ? 'with' : 'without'} the router`, async t => {
  const s = await setupBuilds({}, { router })
  const { accountId } = s.person
  const studio = await s.computer(s.person, 'Studio')
  const shares = () => studio.claim([], { version: LENDS_CODEX_FROM, agents: [PROGRAM], accounts: [SIGN_IN], proxy: { address: '100.64.0.9:47810', name: null } })
  await shares()
  const records = async (collection: string) => (await s.records.snapshot(accountId)).records.filter(r => r.collection === collection)
  const shown = (await records('agentAccounts')).find(r => r.data?.['machine'] === studio.machineId && r.data['agent'] === 'codex')
  const made = await s.call<{ account: { id: string } }>(s.person, 'POST', `/machines/${studio.machineId}/accounts`, { agent: 'codex', method: SIGN_IN.method, label: SIGN_IN.label, person: shown?.data?.['person'] ?? null })
  assert.equal(made.status, 200)
  await s.desk.claim()
  assert.equal((await s.press('b1', { account: made.body.account.id, model: null })).status, 200)

  t.mock.property(AGENTS.codex.can, 'lending', false)
  await shares()
  for (let i = 0; i < 6; i++) await s.runs.sweep()
  assert.doesNotMatch(JSON.stringify(await records('agentRuns')), /too old/)
  assert.deepEqual(await s.desk.claim(), [])
  const runs = await records('agentRuns')
  assert.deepEqual(runs.map(r => r.data?.['state']), ['failed'])
  assert.match(JSON.stringify(runs), /Legan can’t lend a Codex account yet\. Choose another account, then run the work order again\./)
})
