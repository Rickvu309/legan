import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accountRefusal } from '../../lib/accounts/accountStates.ts'
import { createApi, type ApiError } from '../../lib/remote/index.ts'

const refused = (body: unknown): Promise<ApiError | null> => {
  const api = createApi({ fetch: async () => new Response(JSON.stringify(body), { status: 500 }) })
  return api.machines.disconnectAccount('mach_studio', 'agac_1').then(() => null, (error: ApiError) => error)
}

test('an account that can’t be connected or disconnected says which of the two failed', async () => {
  for (const body of [{}, { error: { code: 'invalid_request', message: 'The request needs a requestId.' } }]) {
    const error = await refused(body)
    assert.equal(accountRefusal.connect(error, 'Studio Mac'), 'Legan couldn’t connect this account. Try again.')
    assert.equal(accountRefusal.disconnect(error), 'Legan couldn’t disconnect this account. Try again.')
  }
  const said = await refused({ error: { code: 'account_in_use', message: 'This account is in use.' } })
  assert.equal(accountRefusal.connect(said, 'Studio Mac'), 'This account is in use.')
})
