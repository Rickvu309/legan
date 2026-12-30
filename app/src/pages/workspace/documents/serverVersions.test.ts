import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

const mocks = {
  save: Promise.withResolvers<{ status: string; version: { n: number } }>(),
  posts: [] as unknown[][],
}
Object.assign(globalThis, { restoreVersionMocks: mocks })
const hooks = registerHooks({
  load(url, context, next) {
    if (url.endsWith('/lib/remote/index.ts')) return {
      format: 'module', shortCircuit: true,
      source: `export { ApiError } from '${new URL('api.ts', url).href}'
      export const api = () => ({ documents: { restore: async (...args) => {
        globalThis.restoreVersionMocks.posts.push(args)
        return { rev: 9 }
      } } })
      export const flushDocument = () => globalThis.restoreVersionMocks.save.promise
      export const remote = () => ({ reached: async () => {} })
      export const newRequestId = () => 'restore-request'
      export const same = null`,
    }
    if (url.endsWith('/documents/paintedDeck.ts')) return { format: 'module', shortCircuit: true, source: 'export const fetchSlides = null' }
    return next(url, context)
  },
})
const { restoreServerVersion } = await import('./serverVersions.ts')
hooks.deregister()

const doc = { id: 'doc-1', title: 'Draft' }
const shown = { n: 2, rev: 5 }
const begin = (signal?: AbortSignal) => {
  mocks.posts = []
  mocks.save = Promise.withResolvers()
  return restoreServerVersion(doc, shown, { signal })
}

test('restore sends the displayed revision after an in-flight save finishes', async () => {
  const restored = begin()
  assert.equal(mocks.posts.length, 0)
  mocks.save.resolve({ status: 'saved', version: { n: 2 } })
  await restored
  assert.deepEqual(mocks.posts.map(([id, n, input]) => [id, n, (input as { rev?: number }).rev]), [[doc.id, shown.n, shown.rev]])
})

test('restore stops waiting for an offline save and does not send after it finishes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const restored = begin()
  const message = restored.then(() => 'sent', (error: Error) => error.message)
  t.mock.timers.tick(10_000)
  mocks.save.resolve({ status: 'saved', version: { n: 3 } })
  assert.equal(await message, 'The latest edits aren’t saved yet. Try again.')
  assert.equal(mocks.posts.length, 0)
})

test('closing History while a save waits stops restore even when the save finishes', async () => {
  const closing = new AbortController()
  const restored = begin(closing.signal)
  const name = restored.then(() => 'sent', (error: Error) => error.name)
  closing.abort()
  mocks.save.resolve({ status: 'saved', version: { n: 3 } })
  assert.equal(await name, 'AbortError')
  assert.equal(mocks.posts.length, 0)
})

test('restore stops when the pending edits were kept as a conflict version', async () => {
  const restored = begin()
  const message = restored.then(() => 'sent', (error: Error) => error.message)
  mocks.save.resolve({ status: 'conflict', version: { n: 4 } })
  assert.equal(await message, 'Your edits to “Draft” were kept as version 4.')
  assert.equal(mocks.posts.length, 0)
})
