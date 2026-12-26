import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MachineId } from '../../platform/index.ts'
import { newAccount, setup } from './testing/setup.ts'

test('a job that waits for a paused computer still waits after it is paired again, until the person resumes it', async () => {
  const s = await setup()
  const accountId = newAccount()
  const first = await s.pair(accountId)
  await s.poll(first.token)
  await s.machines.setPaused(accountId, first.machineId, true)
  const run = await s.start(accountId)
  assert.deepEqual(await s.claim(first.token), [])

  const { code } = await s.machines.createPairingCode(accountId)
  const res = await s.request('POST', '/api/runner/pair', { body: { code, name: 'Quan laptop', os: 'Ubuntu 24.04', previousToken: first.token } })
  assert.equal(res.status, 200)
  const again = (await res.json()) as { token: string; machineId: MachineId }
  for (let i = 0; i < 2; i++) assert.deepEqual(await s.claim(again.token), [])
  assert.equal((await s.runs.get(accountId, run.id))?.state, 'queued')

  await s.machines.setPaused(accountId, again.machineId, false)
  assert.deepEqual((await s.claim(again.token)).map(({ id }) => id), [run.id])
})
