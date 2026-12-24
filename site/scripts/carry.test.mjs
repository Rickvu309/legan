import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import worker from '../worker/index.js'
import { KEEP_MS, carry, hashedFiles, references } from './carry.mjs'

const site = join(dirname(fileURLToPath(import.meta.url)), '..')
const built = join(site, 'dist')
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' }
const NOW = Date.parse('2026-12-18T06:00:00Z')

const throughWorker = dist => {
  const ASSETS = {
    async fetch(input) {
      const path = decodeURIComponent(new URL(input instanceof Request ? input.url : input).pathname)
      for (const candidate of path.endsWith('/') ? [path + 'index.html'] : [path, path + '.html']) {
        const file = join(dist, normalize(candidate))
        if (file.startsWith(dist) && existsSync(file) && extname(file)) return new Response(readFileSync(file), { headers: { 'content-type': types[extname(file)] || 'application/octet-stream' } })
      }
      return new Response(readFileSync(join(dist, '404.html')), { status: 404, headers: { 'content-type': types['.html'] } })
    },
  }
  return input => worker.fetch(new Request(input), { ASSETS, BACKEND_ORIGIN: '' })
}

const folder = files => {
  const dist = mkdtempSync(join(tmpdir(), 'legan-carry-'))
  for (const [path, body] of Object.entries(files)) {
    const file = join(dist, ...path.split('/').filter(Boolean))
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, body)
  }
  return dist
}

const release = (tag, extra = {}) => ({
  '/index.html': `<!doctype html><link rel="stylesheet" href="/landing-${tag}0000000.css"><script type="module" src="/landing.${tag}1111111.js"></script>`,
  [`/landing-${tag}0000000.css`]: `body{background:url(/canopy.${tag}222222222.webp)}`,
  [`/landing.${tag}1111111.js`]: `import("./documentWord.${tag}3333333.js")`,
  [`/documentWord.${tag}3333333.js`]: 'export {}',
  [`/canopy.${tag}222222222.webp`]: 'img',
  '/404.html': '<!doctype html><title>Not found</title>',
  '/assets/app/index.html': `<!doctype html><script src="/assets/app/recover.js"></script><script type="module" src="/assets/app/index-${tag}4444444.js"></script>`,
  '/assets/app/login.html': `<!doctype html><script src="/assets/app/recover.js"></script><script type="module" src="/assets/app/login-${tag}5555555.js"></script>`,
  '/assets/app/recover.js': 'recover',
  [`/assets/app/index-${tag}4444444.js`]: `import"./live-${tag}6666666.js";import("./Styleguide-${tag}7777777.js")`,
  [`/assets/app/login-${tag}5555555.js`]: `import"./live-${tag}6666666.js"`,
  [`/assets/app/live-${tag}6666666.js`]: 'export const live = 1',
  [`/assets/app/Styleguide-${tag}7777777.js`]: 'export {}',
  '/version.json': JSON.stringify({ commit: tag.repeat(40), dirty: false }),
  ...extra,
})

test('references resolve relative imports, CSS urls, Link headers and root files', () => {
  assert.deepEqual(references('import"./live-Bdx72DlU.js";import("./Styleguide-DzQNfhfH.js")', '/assets/app/index-jontVmAB.js'), ['/assets/app/live-Bdx72DlU.js', '/assets/app/Styleguide-DzQNfhfH.js'])
  assert.deepEqual(references('import(`./documentWord.BuMcYW2l.js`);const e=[`react-_xq5aFVt.js`]', '/landing.W7QA9plM.js'), ['/documentWord.BuMcYW2l.js', '/react-_xq5aFVt.js'])
  assert.deepEqual(references('src:url(/assets/app/InterVariable-DiVDrmQJ.woff2)', '/assets/app/live-C459Q1ir.css'), ['/assets/app/InterVariable-DiVDrmQJ.woff2'])
  assert.deepEqual(references('</assets/app/login-BPpmvbyE.js>; rel=modulepreload', '/login'), ['/assets/app/login-BPpmvbyE.js'])
  assert.deepEqual(references('<script src="/assets/app/recover.js"></script><img src="/canopy.207dc134ff.webp">', '/'), ['/canopy.207dc134ff.webp'])
})

test('a new release gets every hashed file the live release can ask for, and keeps its own', async () => {
  const live = folder(release('a'))
  const next = folder({ ...release('b'), '/assets/app/live-a6666666.js': 'built here' })
  const { files } = await carry({ from: 'https://legan.app', dist: next, now: NOW, fetch: throughWorker(live) })
  const fromA = path => /[.-]a\d{7,}\.\w+$/.test(path)
  assert.deepEqual(hashedFiles(next).filter(fromA), hashedFiles(live).filter(fromA))
  assert.equal(files, 7)
  for (const path of hashedFiles(live)) assert.ok(existsSync(join(next, path)), path)
  assert.equal(readFileSync(join(next, 'assets/app/live-a6666666.js'), 'utf8'), 'built here')
  assert.equal(readFileSync(join(next, 'assets/app/index.html'), 'utf8'), release('b')['/assets/app/index.html'])
  const { files: record, commit } = JSON.parse(readFileSync(join(next, 'version.json'), 'utf8'))
  assert.equal(commit, 'b'.repeat(40))
  assert.deepEqual(Object.keys(record).sort(), hashedFiles(next))
})

const TASK = 'https://task.legan.app'
const moved = (live, reach = true) => {
  const serve = throughWorker(live)
  return async (input, init) => {
    const url = new URL(input)
    if (url.origin === TASK) {
      if (!reach) throw new TypeError('fetch failed')
      return serve(new URL(url.pathname, 'https://legan.app'), init)
    }
    return ['/login', '/previous-release/issues'].includes(url.pathname) ? new Response(null, { status: 302, headers: { location: TASK + url.pathname } }) : serve(input, init)
  }
}

test('a release after the move still gets every file, although legan.app sends its app pages to the new address', async () => {
  const live = folder(release('a'))
  const next = folder(release('b'))
  await carry({ from: 'https://legan.app', apps: [TASK], dist: next, now: NOW, fetch: moved(live) })
  for (const path of hashedFiles(live)) assert.ok(existsSync(join(next, path)), path)
})

test('the new address is never asked before the move, and one that does not answer is reported and keeps the rest', async () => {
  const live = folder(release('a'))
  const first = folder(release('b'))
  const serve = throughWorker(live)
  await carry({ from: 'https://legan.app', apps: [TASK], dist: first, now: NOW, fetch: input => {
    assert.equal(new URL(input).origin, 'https://legan.app')
    return serve(input)
  } })
  for (const path of hashedFiles(live)) assert.ok(existsSync(join(first, path)), path)
  const next = folder(release('b'))
  const said = []
  const { history } = await carry({ from: 'https://legan.app', apps: [TASK], dist: next, now: NOW, fetch: moved(live, false), say: line => said.push(line) })
  assert.match(said[0], /^Could not read the live release's \/login at https:\/\/task\.legan\.app/)
  assert.equal(history[0].commit, 'a'.repeat(40))
  assert.ok(existsSync(join(next, 'landing.a1111111.js')))
})

test('files carried less than a day ago stay, older ones the live pages no longer reach go', async () => {
  const fresh = new Date(NOW - KEEP_MS + 60000).toISOString()
  const stale = new Date(NOW - KEEP_MS - 60000).toISOString()
  const live = folder(release('a', {
    '/assets/app/index-z4444444.js': 'older release, fresh',
    '/assets/app/index-y4444444.js': 'older release, stale',
    '/version.json': JSON.stringify({ commit: 'a'.repeat(40), files: { '/assets/app/index-z4444444.js': fresh, '/assets/app/index-y4444444.js': stale, '/assets/app/live-a6666666.js': stale } }),
  }))
  const next = folder(release('b'))
  await carry({ from: 'https://legan.app', dist: next, now: NOW, fetch: throughWorker(live) })
  assert.ok(existsSync(join(next, 'assets/app/index-z4444444.js')))
  assert.ok(!existsSync(join(next, 'assets/app/index-y4444444.js')))
  const { files: record } = JSON.parse(readFileSync(join(next, 'version.json'), 'utf8'))
  assert.equal(record['/assets/app/index-z4444444.js'], fresh)
  assert.equal(record['/assets/app/live-a6666666.js'], stale)
  assert.equal(record['/assets/app/live-b6666666.js'], new Date(NOW).toISOString())
})

test('each release records the commits that served before it, newest first, so a rollback can name the previous one', async () => {
  const earlier = { commit: 'c'.repeat(40), replaced: '2026-12-17T09:00:00.000Z' }
  const live = folder(release('a', { '/version.json': JSON.stringify({ commit: 'a'.repeat(40), history: [earlier, { bogus: 1 }] }) }))
  const next = folder(release('b'))
  const { history } = await carry({ from: 'https://legan.app', dist: next, now: NOW, fetch: throughWorker(live) })
  const written = JSON.parse(readFileSync(join(next, 'version.json'), 'utf8')).history
  assert.deepEqual(written, [{ commit: 'a'.repeat(40), replaced: new Date(NOW).toISOString() }, earlier])
  assert.deepEqual(history, written)
  const same = folder({ ...release('b'), '/version.json': JSON.stringify({ commit: 'a'.repeat(40), dirty: false }) })
  assert.deepEqual((await carry({ from: 'https://legan.app', dist: same, now: NOW, fetch: throughWorker(live) })).history, [earlier])
  const long = folder(release('a', { '/version.json': JSON.stringify({ commit: 'a'.repeat(40), history: Array.from({ length: 30 }, () => earlier) }) }))
  assert.equal((await carry({ from: 'https://legan.app', dist: folder(release('b')), now: NOW, fetch: throughWorker(long) })).history.length, 20)
})

test('a live release that cannot be reached stops the carry with an error the deploy reports', async () => {
  const next = folder(release('b'))
  await assert.rejects(carry({ from: 'https://legan.app', dist: next, now: NOW, fetch: async () => { throw new TypeError('fetch failed') } }), /fetch failed/)
})

test('carrying the real build into an empty release reproduces every hashed file a page can name', { skip: !existsSync(join(built, 'assets/app/login.html')) && 'run npm run build first' }, async () => {
  const empty = folder({ '/version.json': '{}' })
  await carry({ from: 'https://legan.app', dist: empty, now: NOW, fetch: throughWorker(built) })
  const text = hashedFiles(built).concat(['/index.html', '/404.html', '/assets/app/index.html', '/assets/app/login.html'])
    .filter(path => /\.(js|css|html)$/.test(path)).map(path => readFileSync(join(built, path), 'utf8')).join('\n')
  const named = hashedFiles(built).filter(path => text.includes(path.match(/[.-]([\w-]{8,})\.\w+$/)[1]))
  assert.deepEqual(hashedFiles(empty), named)
  assert.ok(named.length > 15)
})
