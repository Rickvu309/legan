import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const APP = fileURLToPath(new URL('..', import.meta.url))
const ENTRY = `
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ComputerAccounts } from './src/pages/settings/accounts.tsx'
import { MySources } from './src/pages/settings/mySources.tsx'
export { update } from './src/lib/store.ts'
export { seed } from './src/data/seed.ts'
export const onItsPage = computer => renderToStaticMarkup(h(ComputerAccounts, { computer }))
export const onRouter = () => renderToStaticMarkup(h(MySources))
`

async function loadPages() {
  Object.assign(createRequire(import.meta.url)('react'), { useSyncExternalStore: (_, read) => read() })
  const cache = join(APP, 'node_modules', '.cache')
  mkdirSync(cache, { recursive: true })
  const dir = mkdtempSync(join(cache, 'legan-no-notice-'))
  after(() => rmSync(dir, { recursive: true, force: true }))
  const outfile = join(dir, 'pages.mjs')
  await build({
    stdin: { contents: ENTRY, resolveDir: APP, loader: 'js' },
    bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent', external: ['react', 'react-dom', 'react/*', 'react-dom/*'],
    jsx: 'automatic', loader: { '.css': 'empty', '.svg': 'text', '.png': 'empty', '.woff2': 'empty' },
    define: { 'import.meta.env': '{}' },
  })
  return await import(pathToFileURL(outfile).href)
}

const STUDIO = {
  id: 'studio', name: 'Studio Mac', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-18T03:29:00.000Z', runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }],
}
const CLAUDE = {
  id: 'one', machine: 'studio', agent: 'claude', method: 'claude.ai', plan: 'max', label: 't•••@k•••.com', person: 'p1', source: 'claude/mark/one', state: 'ready',
  connectedAt: '2026-12-01T09:00:00.000Z', checkedAt: '2026-12-18T03:29:00.000Z', expiresAt: null,
}
const SETTINGS = { preferences: { names: 'Full name', weekStart: 'Monday', timeFormat: '12-hour', language: 'English' } }
const pages = await loadPages()
const start = pages.seed()

for (const factory of [{ enabled: true }, { enabled: false }, { enabled: true, accountsOnSeen: true }]) test(`signed-in accounts show no notice with the Factory setting ${JSON.stringify(factory)}`, () => {
  pages.update({ ...start, computers: [STUDIO], agentAccounts: [CLAUDE], settings: { ...SETTINGS, features: { factory } } })
  for (const page of [pages.onItsPage(STUDIO), pages.onRouter()]) {
    assert.match(page, /Claude Code/)
    assert.doesNotMatch(page, /sign-in on your computers is on|Dismiss/)
  }
})
