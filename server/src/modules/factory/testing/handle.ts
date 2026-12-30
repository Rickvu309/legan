import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { factory, type FactoryHandle } from '../index.ts'

export async function withHandle<T>(t: TestContext, make: () => Promise<T>): Promise<T & { handle: FactoryHandle }> {
  let handle: FactoryHandle | undefined
  const start = factory.start.bind(factory)
  t.mock.method(factory, 'start', (...args: Parameters<typeof start>) => {
    const started = start(...args)
    handle = started
    return started
  })
  const bench = await make()
  assert.ok(handle)
  return { ...bench, handle }
}
