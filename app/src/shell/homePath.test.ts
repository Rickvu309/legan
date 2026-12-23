import test from 'node:test'
import assert from 'node:assert/strict'

let origin = 'https://legan.app'
let tag: string | null = 'factory=https://legan.app task=https://task.legan.app'
globalThis.document = { querySelector: () => (tag === null ? null : { content: tag }) } as unknown as Document
globalThis.location = { get href() { return origin + '/acme' }, get origin() { return origin }, pathname: '/acme', search: '', hash: '' } as unknown as Location
globalThis.addEventListener = (() => {}) as typeof globalThis.addEventListener

const { routeByPath } = await import('../lib/router.ts')
const { homePath } = await import('./sidebarItems.ts')
const homes = () => ['My issues', 'Inbox'].map(home => homePath({ settings: { preferences: { home } }, teams: [] } as unknown as Parameters<typeof homePath>[0]))

test('home is the Factory where the Factory lives, and the chosen page anywhere else', () => {
  routeByPath(() => 'acme')
  assert.deepEqual(homes(), ['/factory', '/factory'])
  origin = 'https://task.legan.app'
  routeByPath(() => 'acme')
  assert.deepEqual(homes(), ['/issues', '/inbox'])
  origin = 'https://legan.app'
  tag = null
  routeByPath(() => 'acme')
  assert.deepEqual(homes(), ['/issues', '/inbox'])
})
