import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAccess } from './mayBuild.ts'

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

test('a real no survives reconnecting and another reader', async () => {
  const connection = new EventTarget()
  let calls = 0
  const access = createAccess(async () => {
    calls++
    return { mayBuild: false, mayTest: false }
  }, connection)
  access.subscribe(() => {})
  await settled()
  connection.dispatchEvent(new Event('online'))
  access.subscribe(() => {})
  await settled()
  assert.equal(calls, 1)
  assert.deepEqual(access.read(), { mayBuild: false, mayTest: false })
})
