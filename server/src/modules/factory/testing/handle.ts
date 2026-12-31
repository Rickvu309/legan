import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { identity, type IdentityHandle } from '../../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { factory, type FactoryHandle } from '../index.ts'
import { createStore, type FactoryStore } from '../store.ts'

export async function withHandle<T>(t: TestContext, make: () => Promise<T>, opensOwn?: IdentityHandle['opensOwn']): Promise<T & { handle: FactoryHandle; store: FactoryStore; records: WorkspaceHandle }> {
  let handle: FactoryHandle | undefined
  let store: FactoryStore | undefined
  let records: WorkspaceHandle | undefined
  const start = factory.start.bind(factory)
  t.mock.method(factory, 'start', (...args: Parameters<typeof start>) => {
    const [platform, use] = args
    if (opensOwn) t.mock.method(use(identity), 'opensOwn', opensOwn)
    const started = start(...args)
    handle = started
    records = use(workspace)
    store = createStore(platform, records, use(identity).opensOwn)
    return started
  })
  const bench = await make()
  assert.ok(handle && store && records)
  return { ...bench, handle, store, records }
}
