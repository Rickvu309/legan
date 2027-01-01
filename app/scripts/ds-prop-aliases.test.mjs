import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const APP = fileURLToPath(new URL('..', import.meta.url))

const ENTRY = `
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as ds from './src/design-system/index.ts'
export const render = (name, props = {}, children) => renderToStaticMarkup(h(ds[name], props, children))
export const routed = (name, props = {}, children) => renderToStaticMarkup(
  h(ds.DesignSystemProvider, { routeHref: to => '/acme' + to }, h(ds[name], props, children)))
`

async function loadDesignSystem() {
  const cache = join(APP, 'node_modules', '.cache')
  mkdirSync(cache, { recursive: true })
  const dir = mkdtempSync(join(cache, 'legan-ds-aliases-'))
  const outfile = join(dir, 'ds.mjs')
  await build({
    stdin: { contents: ENTRY, resolveDir: APP, loader: 'js' },
    bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent', external: ['react', 'react-dom', 'react/*', 'react-dom/*'],
    jsx: 'automatic', loader: { '.js': 'jsx', '.css': 'empty', '.svg': 'text', '.png': 'empty', '.woff2': 'empty' },
    define: { 'import.meta.env': '{}' },
  })
  const mod = await import(pathToFileURL(outfile).href)
  return { ...mod, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

const ds = await loadDesignSystem()
test.after(() => ds.cleanup())

test('variant names the emphasis, wins over kind and never reaches the DOM', () => {
  assert.match(ds.render('Button', { variant: 'primary' }, 'Save'), /class="btn primary md /)
  assert.match(ds.render('Button', { kind: 'danger', variant: 'primary' }, 'Delete'), /class="btn primary md /)
  assert.match(ds.render('Button', {}, 'Cancel'), /class="btn secondary md /)
  assert.match(ds.render('IconButton', { icon: 'close', variant: 'tinted' }), /class="icon-btn tinted md /)
  assert.match(ds.render('Kbd', { variant: 'on-accent' }, 'K'), /class="kbd on-accent"/)
  assert.match(ds.render('MentionChip', { variant: 'issue', id: 'ADV-1' }), /mchip kind-issue/)
  assert.match(ds.render('EmptyChord', { keys: ['G', 'I'], variant: 'plain' }), /class="kbd plain"/)
  for (const html of [ds.render('Button', { variant: 'primary' }, 'Save'), ds.render('Kbd', { variant: 'x' }, 'K')]) {
    assert.doesNotMatch(html, /variant=/)
  }
})

test('aria-label works like ariaLabel on Select and ButtonGroup', () => {
  assert.match(ds.render('Select', { 'aria-label': 'Status', options: ['Todo'], value: 'Todo' }), /aria-label="Status: Todo"/)
  assert.match(ds.render('Select', { ariaLabel: 'Status', options: ['Todo'], value: 'Todo' }), /aria-label="Status: Todo"/)
  assert.match(ds.render('ButtonGroup', { 'aria-label': 'View' }), /role="group" aria-label="View"/)
})

test('to resolves through routeHref and href still wins', () => {
  assert.match(ds.routed('Button', { to: '/issue/ADV-1' }, 'Open'), /<a href="\/acme\/issue\/ADV-1"/)
  assert.match(ds.routed('Button', { to: '/issue/ADV-1', href: '/raw' }, 'Open'), /<a href="\/raw"/)
  assert.match(ds.routed('Row', { title: 'Row', to: '/inbox' }), /<a class="title" href="\/acme\/inbox"/)
  assert.match(ds.routed('IssueRow', { id: 'ADV-1', title: 'Fix', to: '/issue/ADV-1' }), /href="\/acme\/issue\/ADV-1"/)
  assert.match(ds.routed('DocumentCard', { title: 'Brief', to: '/document/d1' }), /<a class="doccard is-link" href="\/acme\/document\/d1"/)
  assert.match(ds.routed('SettingsRow', { label: 'Account', to: '/settings/account' }), /<a class="setlist-row" href="\/acme\/settings\/account"/)
  const link = ds.routed('ResourceLink', { title: 'Spec', to: '/document/d1' })
  assert.match(link, /href="\/acme\/document\/d1"/)
  assert.doesNotMatch(link, /target="_blank"/)
  assert.match(ds.render('Button', { to: '/inbox' }, 'Inbox'), /href="#\/inbox"/)
  for (const html of [ds.routed('Button', { to: '/x' }, 'X'), ds.routed('Row', { title: 'R', to: '/x' })]) assert.doesNotMatch(html, / to=/)
})

test('page and shell code is held to the design-craft rules', () => {
  const root = mkdtempSync(join(tmpdir(), 'legan-harness-'))
  try {
    for (const dir of ['pages', 'shell', 'lib']) mkdirSync(join(root, 'src', dir), { recursive: true })
    cpSync(join(APP, 'src', 'design-system'), join(root, 'src', 'design-system'), { recursive: true })
    cpSync(join(APP, 'src', 'lib', 'triage.ts'), join(root, 'src', 'lib', 'triage.ts'))
    writeFileSync(join(root, 'src', 'pages', 'planted.css'), [
      '.pl-a:hover { background: var(--hover-row); color: rgba(0, 0, 0, .5) }',
      '.pl-b:focus { outline: 1px solid var(--accent) }',
      '.pl-c { transition: opacity 600ms }',
    ].join('\n'))
    writeFileSync(join(root, 'src', 'shell', 'Planted.jsx'), [
      "import { Icon } from '../design-system'",
      "export const A = ({ id }) => <a href={'#/issue/' + id}><Icon name=\"noSuchIcon\" /></a>",
      'export const B = () => <a href="#/inbox">Inbox</a>',
    ].join('\n'))
    writeFileSync(join(root, 'src', 'pages', 'Copy.jsx'), [
      '/* Workbench &mdash;',
      '&middot; */',
      'export const link = "https://example.com" // Workbench &middot;',
      'export const label = "Workbench &mdash; &middot;"',
    ].join('\r\n'))
    writeFileSync(join(root, 'src', 'pages', 'Planted.stories.jsx'), [
      "import { expect, screen, within } from 'storybook/test'",
      "export default { title: 'Planted' }",
      "export const A = { play: async () => { await expect(await screen.findByText('No results')).toBeVisible() } }",
      "export const B = { play: async () => {",
      "  const menu = within(await screen.findByRole('menu'))",
      "  await expect(menu.getByText('Claude Code')).toBeVisible()",
      "} }",
    ].join('\n'))
    let out = ''
    try { execFileSync(process.execPath, [join(APP, 'scripts', 'check-harness.mjs'), '--root', root, '--json'], { encoding: 'utf8' }) } catch (e) { out = e.stdout }
    const found = JSON.parse(out).findings.map(f => `${f.file}:${f.line} ${f.rule}`)
    assert.deepEqual(found.filter(line => line.startsWith('src/pages/Copy.jsx:')), [
      'src/pages/Copy.jsx:4 brand/no-workbench-copy',
      'src/pages/Copy.jsx:4 copy/no-em-dash',
      'src/pages/Copy.jsx:4 copy/no-middle-dot',
    ])
    for (const expected of [
      'src/pages/planted.css:1 css/no-raw-hover-color',
      'src/pages/planted.css:2 css/no-bare-focus-outline',
      'src/pages/planted.css:3 css/motion-duration-cap',
      'src/shell/Planted.jsx:2 icons/valid-icon-references',
      'src/shell/Planted.jsx:2 routing/no-raw-hash-links',
      'src/shell/Planted.jsx:3 routing/no-raw-hash-links',
      'src/pages/Planted.stories.jsx:3 stories/overlay-visible-waits',
      'src/pages/Planted.stories.jsx:6 stories/overlay-visible-waits',
    ]) assert.ok(found.includes(expected), `${expected} not reported; got ${found.join(', ')}`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a sidebar row keeps a space between its name and its count, so they read as two words', () => {
  const html = ds.routed('SidebarItem', { to: '/triage', count: 1, countLabel: 'waiting' }, 'Triage')
  assert.match(html, /Triage<\/span> <span class="count">1<span class="sr-only"> waiting</)
})

test('settings rows keep size and destructive tone independent', () => {
  assert.match(ds.render('SettingsRow', {}), /^<div class="setlist-row">/)
  assert.match(ds.render('SettingsRow', { size: 'md', tone: 'neutral' }), /^<div class="setlist-row">/)
  assert.match(ds.render('SettingsRow', { size: 'sm', href: '/settings' }), /^<a class="setlist-row is-compact" href="\/settings">/)
  assert.match(ds.render('SettingsRow', { tone: 'danger' }), /^<div class="setlist-row is-danger">/)
  const row = ds.render('SettingsRow', { size: 'sm', tone: 'danger', disabled: true, onClick: () => {} })
  assert.match(row, /^<button class="setlist-row is-disabled is-danger is-compact" aria-disabled="true" type="button" disabled="">/)
})

test('small banners omit the default icon and keep the announcement role', () => {
  assert.match(ds.render('Banner', {}), /^<div class="banner tone-neutral " role="status"><span class="banner-icon">/)
  for (const tone of ['neutral', 'accent', 'review', 'pending', 'error']) {
    const role = tone === 'pending' || tone === 'error' ? 'alert' : 'status'
    const small = ds.render('Banner', { tone, size: 'sm' }, 'Update')
    assert.equal(small, `<div class="banner tone-${tone} compact " role="${role}"><span class="banner-text">Update</span></div>`)
    assert.equal(ds.render('Banner', { tone, size: 'md' }), ds.render('Banner', { tone }))
  }
  assert.match(ds.render('Banner', { size: 'sm', icon: 'info' }), /class="banner-icon"/)
  assert.doesNotMatch(ds.render('Banner', { icon: null }), /class="banner-icon"/)
})
