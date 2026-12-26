import assert from 'node:assert/strict'
import { test } from 'node:test'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
const { freshState, startStore } = await import('../../lib/store.ts')
const { demoComputer } = await import('../../lib/agent/computer.ts')
const { demo } = await import('../../data/demo.ts')
const areas = await Promise.all([import('./data.ts'), import('./demo.ts')])

test('a fresh demo has the sample computer online', () => {
  startStore([demo.seeded, ...areas])
  const { computer } = freshState({ name: 'An Tran', workspace: 'Tran Advisory', email: 'an@tran.example' })
  assert.equal(computer.status, 'online')
  assert.deepEqual(computer, demoComputer())
})
