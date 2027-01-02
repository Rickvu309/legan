import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildAnswer, createAccess } from './mayBuild.ts'
import { accessReason } from './notOpen.ts'

const settled = () => new Promise(resolve => setTimeout(resolve, 0))

function setup() {
  const connection = new EventTarget()
  let calls = 0
  const access = createAccess(async () => {
    if (++calls === 1) throw new Error('offline')
    return { mayTest: true }
  }, connection)
  return { access, online: () => connection.dispatchEvent(new Event('online')), calls: () => calls }
}

test('a lost answer stays unknown until going online gives both readers the same yes', async () => {
  const { access, online, calls } = setup()
  const seen: (boolean | undefined)[] = []
  access.subscribe(() => seen.push(access.read()?.mayTest))
  access.subscribe(() => seen.push(access.read()?.mayTest))
  await settled()
  assert.equal(calls(), 1)
  assert.equal(access.read(), null)
  online()
  await settled()
  assert.equal(calls(), 2)
  assert.deepEqual(seen, [true, true])
})

test('the next reader retries for the open page and leaves closed pages alone', async () => {
  const { access, calls } = setup()
  const seen: (boolean | undefined)[] = []
  access.subscribe(() => seen.push(access.read()?.mayTest))
  const close = access.subscribe(() => seen.push(false))
  await settled()
  close()
  access.subscribe(() => seen.push(access.read()?.mayTest))
  await settled()
  assert.equal(calls(), 2)
  assert.deepEqual(seen, [true, true])
})

test('a no is asked again when the person comes back, and a yes is kept', async () => {
  const connection = new EventTarget()
  let calls = 0
  const access = createAccess(async () => ({ mayBuild: ++calls > 2, mayTest: false }), connection)
  const back = async (type: string) => {
    connection.dispatchEvent(new Event(type))
    await settled()
    return [calls, access.read()?.mayBuild]
  }
  access.subscribe(() => {})
  await settled()
  assert.deepEqual(await back('focus'), [2, false])
  assert.deepEqual(await back('online'), [3, true])
  assert.deepEqual(await back('focus'), [3, true])
})

test('a server restart recovers after five seconds without an online event', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { access, calls } = setup()
  let mayTest
  access.subscribe(() => { mayTest = access.read()?.mayTest })
  await Promise.resolve()
  t.mock.timers.tick(4999)
  assert.equal(calls(), 1)
  t.mock.timers.tick(1)
  await Promise.resolve()
  assert.equal(mayTest, true)
  t.mock.timers.tick(90_000)
  assert.equal(calls(), 2)
})

test('four failures stop the clock until going online starts the waits again', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const connection = new EventTarget()
  let calls = 0
  const access = createAccess(async () => {
    calls++
    throw new Error('server unavailable')
  }, connection)
  const close = access.subscribe(() => {})
  for (const [count, delay] of [[1, 5000], [2, 15_000], [3, 45_000]] as const) {
    await Promise.resolve()
    t.mock.timers.tick(delay - 1)
    assert.equal(calls, count)
    t.mock.timers.tick(1)
    assert.equal(calls, count + 1)
  }
  await Promise.resolve()
  t.mock.timers.tick(300_000)
  assert.equal(calls, 4)
  connection.dispatchEvent(new Event('online'))
  assert.equal(calls, 5)
  await Promise.resolve()
  t.mock.timers.tick(5000)
  assert.equal(calls, 6)
  close()
})

test('the last reader leaving cancels the next try', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { access, calls, online } = setup()
  const close = access.subscribe(() => {})
  await Promise.resolve()
  close()
  t.mock.timers.tick(90_000)
  online()
  assert.equal(calls(), 1)
})

test('A failed access lookup leaves permission unknown and offers a retry', async () => {
  const connection = new EventTarget()
  const answers = [() => Promise.reject(new Error('offline')), () => Promise.reject(new Error('offline')), async () => ({})]
  const access = createAccess(() => answers.shift()!(), connection)
  const seen: boolean[] = []
  access.subscribe(() => {})
  access.watch(() => seen.push(access.state().asking))
  await settled()
  assert.equal(buildAnswer(access.read()), null)
  assert.deepEqual(access.state(), { failed: true, asking: false })
  access.retry()
  assert.deepEqual(access.state(), { failed: true, asking: true })
  await settled()
  assert.deepEqual(access.state(), { failed: true, asking: false })
  access.retry()
  await settled()
  assert.deepEqual(access.state(), { failed: false, asking: false })
  assert.equal(buildAnswer(access.read()), true)
  assert.deepEqual(seen, [false, true, false, true, false])
})

test('without an answer and after a no there is a sentence why Build is closed, and after a yes there is none', () => {
  assert.equal(accessReason(null), 'Legan doesn’t know yet whether building is open for your account.')
  assert.equal(accessReason(false), 'Building isn’t open for your account yet.')
  assert.equal(accessReason(true), null)
  assert.deepEqual([null, {}, { mayBuild: true }, { mayBuild: false }].map(buildAnswer), [null, true, true, false])
})
