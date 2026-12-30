import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { identity } from '../../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { factory, type FactoryHandle } from '../index.ts'
import { createStore, type FactoryStore } from '../store.ts'

export async function withHandle<T>(t: TestContext, make: () => Promise<T>): Promise<T & { handle: FactoryHandle; store: FactoryStore; records: WorkspaceHandle }> {
  let handle: FactoryHandle | undefined
  let store: FactoryStore | undefined
  let records: WorkspaceHandle | undefined
  const start = factory.start.bind(factory)
  t.mock.method(factory, 'start', (...args: Parameters<typeof start>) => {
    const started = start(...args)
    handle = started
    const [platform, use] = args
    records = use(workspace)
    store = createStore(platform, records, use(identity).opensOwn)
    return started
  })
  const bench = await make()
  assert.ok(handle && store && records)
  return { ...bench, handle, store, records }
}
