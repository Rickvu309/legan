import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { createOutbox, migrate } from './index.ts'
import { testPlatform, type TestPlatform } from './testing/index.ts'

async function setup(t: TestContext) {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await migrate(platform.db, [])
  return platform
}

function deadline(t: TestContext) {
  return new Promise<never>((_, reject) => {
    const timer = setTimeout(() => reject(new Error('the handlers did not start together')), 20_000)
    t.after(() => clearTimeout(timer))
  })
}

const notes = (count: number) => Array.from({ length: count }, (_, i) => ({ key: `note-${i}`, payload: { order: 'none' as const } }))
const many = ({ db, outbox }: TestPlatform) => db.tx(tx => outbox.addAll(tx, 'notes', notes(2_500)))

for (const [what, payload] of [
  ['account', { accountId: 'notes' }],
  ['address', { address: 'notes' }],
] as const) {
  test(`messages due together for one ${what} keep their order alongside another topic, including a retry`, async t => {
    const platform = await setup(t)
    const { db, clock, outbox } = platform
    const seen: string[] = []
    let stopped: Promise<void> | undefined
    outbox.on('ordered', async ({ key, attempt }) => {
      seen.push(key)
      if (key === 'first' && attempt === 1) {
        stopped = outbox.stop()
        throw new Error('try again')
      }
      if (key === 'last') void outbox.stop()
    })
    let sent = 0
    outbox.on('notes', async () => void sent++)
    await db.tx(tx => outbox.addAll(tx, 'ordered', ['first', 'middle', 'last'].map(key => ({ key, payload }))))
    await many(platform)
    await outbox.drain()
    await stopped
    assert.deepEqual(seen, ['first'])
    clock.advance(2000)
    await outbox.drain()
    assert.ok(sent > 0)
    assert.deepEqual(seen, ['first', 'first', 'middle', 'last'])
  })
}

test('messages without an order go side by side', async t => {
  const { db, outbox } = await setup(t)
  const full = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  let active = 0
  let peak = 0
  outbox.on('notes', async () => {
    peak = Math.max(peak, ++active)
    if (active === 4) full.resolve()
    await resume.promise
    active--
  })
  await db.tx(tx => outbox.addAll(tx, 'notes', notes(8)))
  const running = outbox.drain()
  try {
    await Promise.race([full.promise, running, deadline(t)])
  } finally {
    resume.resolve()
    await running
  }
  assert.equal(peak, 4)
  assert.equal(await running, 8)
})

test('two servers sharing a database deliver each message of both topics once', async t => {
  const { db, clock, log, outbox } = await setup(t)
  const other = createOutbox({ db, clock, log })
  t.after(() => other.stop())
  const seen: string[] = []
  for (const server of [outbox, other]) {
    for (const topic of ['notes', 'other']) server.on(topic, async message => void seen.push(message.key))
  }
  const messages = notes(40)
  await db.tx(async tx => {
    await outbox.addAll(tx, 'notes', messages)
    await outbox.add(tx, 'other', 'new', { order: 'none' })
  })
  await Promise.all([outbox.drain(), other.drain()])
  assert.deepEqual(seen.toSorted(), [...messages.map(message => message.key), 'new'].toSorted())
})
