import { test } from 'node:test'
import assert from 'node:assert/strict'
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BUDGETS, DEMO_MARKS, DEMO_SIGN_IN, demoRows, demoSignIn, measure, overBudget, readPage, unshared } from './check-bundle.mjs'

const routes = { routes: [['/issues', 'issues-list']], packs: { 'issues-list': { scripts: ['issues-list-c.js'], styles: ['issues-list-c.css'] } } }

const appHtml = [
  '<script src="/assets/app/recover.js"></script>',
  '<script type="module" crossorigin src="/assets/app/index-a.js"></script>',
  '<link rel="modulepreload" crossorigin href="/assets/app/react-r.js">',
  '<link rel="modulepreload" crossorigin href="/assets/app/live-b.js">',
  '<link rel="stylesheet" crossorigin href="/assets/app/live-b.css">',
  '<link rel="stylesheet" crossorigin href="/assets/app/index-a.css">',
  '<link rel="preload" as="font" type="font/woff2" href="/assets/app/InterVariable-primary-f.woff2" crossorigin>',
  '<link rel="preload" href="/assets/app/InterVariable-primary-f.woff2" as="font" type="font/woff2" crossorigin>',
  '<link rel="stylesheet" href="/outside.css">',
  `<script type="application/json" id="legan-route-preloads">${JSON.stringify(routes)}</script>`,
].join('\n')

const signInHtml = [
  '<script type="module" crossorigin src="/assets/app/login-d.js"></script>',
  '<link rel="modulepreload" crossorigin href="/assets/app/react-r.js">',
  '<link rel="modulepreload" crossorigin href="/assets/app/live-b.js">',
  '<link rel="stylesheet" crossorigin href="/assets/app/live-b.css">',
].join('\n')

function build(sizes) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-bundle-'))
  writeFileSync(join(dir, 'index.html'), appHtml)
  writeFileSync(join(dir, 'login.html'), signInHtml)
  for (const [name, bytes] of Object.entries(sizes)) writeFileSync(join(dir, name), 'x'.repeat(bytes))
  return dir
}

test('a page names its module entry, the scripts it preloads, its styles, its preloaded fonts once each, and the route table', () => {
  const page = readPage(appHtml)
  assert.deepEqual(page.entry, ['index-a.js'])
  assert.deepEqual(page.scripts, ['index-a.js', 'react-r.js', 'live-b.js'])
  assert.deepEqual(page.styles, ['live-b.css', 'index-a.css'])
  assert.deepEqual(page.fonts, ['InterVariable-primary-f.woff2'])
  assert.deepEqual(page.routes, routes)
})

test('the app, the sign-in page and each page pack are measured from the files the built pages name', () => {
  const dir = build({ 'index-a.js': 1000, 'react-r.js': 2000, 'live-b.js': 400, 'live-b.css': 30, 'index-a.css': 70, 'login-d.js': 5, 'InterVariable-primary-f.woff2': 900, 'issues-list-c.js': 300, 'issues-list-c.css': 20 })
  try {
    const { sizes, pages } = measure(dir)
    assert.equal(sizes.appEntry.raw, 1000)
    assert.equal(sizes.appScripts.raw, 3400)
    assert.equal(sizes.appStyles.raw, 100)
    assert.equal(sizes.signInScripts.raw, 2405)
    assert.equal(sizes.sharedScripts.raw, 2400)
    assert.equal(sizes.signInStyles.raw, 30)
    assert.equal(sizes.preloadedFonts.raw, 900)
    assert.deepEqual(pages['issues-list'].scripts.raw, 300)
    assert.deepEqual(pages['issues-list'].styles.raw, 20)
    assert.ok(sizes.appEntry.gzip > 0 && sizes.appEntry.gzip < 1000)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a file a built page names but the build lacks fails the check instead of counting as zero', () => {
  const dir = build({ 'index-a.js': 10 })
  try {
    assert.throws(() => measure(dir), /-[bc]\.(js|css) is named in the built pages but missing/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the sign-in page and the app preload one shared React chunk', () => {
  const page = scripts => ({ scripts })
  assert.deepEqual(unshared({ app: page(['index-a.js', 'react-r.js']), signIn: page(['login-d.js', 'react-r.js']) }), [])
  assert.deepEqual(unshared({ app: page(['index-a.js', 'react-s.js']), signIn: page(['login-d.js', 'react-r.js']) }), ['index.html does not preload react-r.js, so a visitor who signs in downloads React twice'])
  assert.deepEqual(unshared({ app: page(['index-a.js']), signIn: page(['login-d.js', 'live-b.js']) }), ['login.html preloads 0 React chunks instead of one react-<hash>.js'])
})

test('only sizes above their budget fail, each with its label and both numbers', () => {
  const at = bytes => ({ raw: bytes, gzip: 0 })
  const sizes = Object.fromEntries(Object.entries(BUDGETS).map(([key, budget]) => [key, at(budget.bytes)]))
  assert.deepEqual(overBudget(sizes), [])
  sizes.signInScripts = at(BUDGETS.signInScripts.bytes + 1)
  assert.deepEqual(overBudget(sizes), [`Sign-in scripts is ${BUDGETS.signInScripts.bytes + 1} bytes, over its budget of ${BUDGETS.signInScripts.bytes}`])
})

test('every file of demo rows has a phrase the check looks for, and a product file that holds one is refused', () => {
  const src = join(import.meta.dirname, '../src')
  assert.deepEqual(globSync(['data/demo*.ts', 'pages/*/demo.ts'], { cwd: src }).sort(), Object.keys(DEMO_MARKS).sort())
  const dir = build({ 'index-a.js': 10 })
  try {
    assert.deepEqual(demoRows(dir), [])
    for (const [file, mark] of Object.entries(DEMO_MARKS)) {
      assert.ok(readFileSync(join(src, file), 'utf8').includes(mark), file)
      writeFileSync(join(dir, 'demo-z.js'), `const rows = [{ name: '${mark}' }]`)
      assert.equal(demoRows(dir).length, 1)
      assert.ok(demoRows(dir)[0].startsWith(`demo-z.js holds demo rows from app/src/${file}`))
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the product build fails when it holds the demo sign-in', () => {
  assert.ok(readFileSync(new URL('../src/auth/Auth.tsx', import.meta.url), 'utf8').includes(DEMO_SIGN_IN))
  const dir = build({ 'index-a.js': 10 })
  try {
    assert.deepEqual(demoSignIn(dir), [])
    writeFileSync(join(dir, 'live-b.js'), `const label = '${DEMO_SIGN_IN}'`)
    assert.equal(demoSignIn(dir).length, 1)
    assert.ok(demoSignIn(dir)[0].startsWith('live-b.js holds the demo sign-in'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
