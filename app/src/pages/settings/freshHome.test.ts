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
