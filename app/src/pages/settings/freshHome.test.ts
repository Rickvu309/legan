import assert from 'node:assert/strict'
import { test } from 'node:test'
import { seed } from '../../data/seed.ts'
import { demo } from '../../data/demo.ts'
import type { AppState } from '../../lib/store.ts'
import { data, fresh } from './data.ts'

test('a new account opens on Home', () => {
  const state = { ...seed(), ...demo.seeded.data(), ...data() } as unknown as AppState
  assert.equal(fresh(state, { email: 'linh@tranadvisory.example' }).settings?.preferences.home, 'Home')
})

test('the first username belongs to the reader', () => {
  const state = { ...seed(), ...demo.seeded.data(), ...data() } as unknown as AppState
  const named = (me: string) => fresh({ ...state, session: { ...state.session, me } }, { email: 'Linh@tranadvisory.example' }).settings?.username
  assert.deepEqual([named('mv'), named('acct_1')], [{ mv: 'linh' }, { acct_1: 'linh' }])
})
