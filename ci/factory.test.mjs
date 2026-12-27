import test from 'node:test'
import assert from 'node:assert/strict'
import { FACTORY } from './factory-lane.mjs'
import { runFactory } from './factory.mjs'
import { SCENARIOS } from './verify/factory/scenarios.mjs'

const capture = () => {
  const lines = []
  return { lines, io: { out: line => lines.push(line), err: line => lines.push(line) } }
}

test('every scenario runs in exactly one group of the factory lane', () => {
  assert.deepEqual(Object.values(FACTORY).flat().sort(), Object.keys(SCENARIOS).sort())
})

test('a group runs its own scenarios, stops the stack and passes on the failure', async () => {
  const { lines, io } = capture()
  const downs = []
  const asked = []
  const code = await runFactory({
    io, groups: ['stop'],
    up: async () => ({ run: 'v-fake01' }),
    down: async run => downs.push(run),
    attempt: async args => {
      asked.push(...args)
      return 1
    },
  })
  assert.equal(code, 1)
  assert.deepEqual(asked, ['v-fake01', ...FACTORY.stop, '--at-once', '4'])
  assert.deepEqual(downs, ['v-fake01'])
  assert.match(lines.at(-1), /factory stop: failed/)
})

test('a stack that does not come up is a setup problem, and an unknown group is refused', async () => {
  const { lines, io } = capture()
  assert.equal(await runFactory({ io, groups: ['nope'] }), 2)
  assert.equal(await runFactory({ io, up: async () => { throw new Error('no Postgres') } }), 2)
  assert.match(lines.join('\n'), /no group nope[^]*no Postgres/)
})

test('factory builds by default and can use the site from this run', async () => {
  for (const options of [{}, { build: false }]) {
    const requested = []
    const code = await runFactory({
      ...options, io: capture().io, groups: ['stop'],
      up: async ({ build }) => { requested.push(build); return { run: 'v-fake01' } },
      down: async () => {},
      attempt: async () => 0,
    })
    assert.equal(code, 0)
    assert.deepEqual(requested, [options.build ?? true])
  }
})
