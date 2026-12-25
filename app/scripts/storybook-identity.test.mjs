import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import config from '../.storybook/main.js'

for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) delete process.env[key]

const APP = resolve(import.meta.dirname, '..')
const TEMPLATE = readFileSync(join(APP, 'node_modules/storybook/assets/server/template.ejs'), 'utf8')
const IFRAME = readFileSync(join(APP, 'node_modules/@storybook/builder-vite/input/iframe.html'), 'utf8')
const page = TEMPLATE
  .replace(/<%= typeof title[^%]*%>/, 'Storybook')
  .replace('<%- head %>', () => config.managerHead(''))
  .replace(/<%[\s\S]*?%>/g, '')

const folders = config.staticDirs.map(dir => typeof dir === 'string' ? { from: dir, to: '/' } : dir)
  .map(({ from, to }) => ({ from: resolve(APP, '.storybook', from), to }))

async function inFolder(run) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-storybook-identity-'))
  try {
    return await run(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

async function identity() {
  const { plugins } = await config.viteFinal({ plugins: [] })
  const plugin = plugins.find(({ name }) => name === 'legan-storybook-identity')
  assert.ok(plugin, 'the Storybook build has no legan-storybook-identity plugin')
  assert.equal(plugin.apply, 'build')
  return plugin
}

test('the page Storybook writes ends with one title, Legan Design, and one description', () => inFolder(async dir => {
  writeFileSync(join(dir, 'index.html'), page)
  writeFileSync(join(dir, 'iframe.html'), IFRAME)
  const plugin = await identity()
  plugin.writeBundle({ dir })
  const html = readFileSync(join(dir, 'index.html'), 'utf8')
  assert.deepEqual(html.match(/<title>[^<]*<\/title>/g), ['<title>Legan Design</title>'])
  assert.deepEqual(html.match(/<meta name="description"[^>]*>/g), ['<meta name="description" content="The parts, colors and type that Legan\'s apps are built from.">'])
  assert.deepEqual(readFileSync(join(dir, 'iframe.html'), 'utf8').match(/<title>[^<]*<\/title>/g), ['<title>Legan Design</title>'])
}))

test('a Storybook that writes no title, or two, stops the build', () => inFolder(async dir => {
  const plugin = await identity()
  for (const html of ['<head></head>', '<title>Storybook</title><title>Storybook</title>']) {
    writeFileSync(join(dir, 'index.html'), html)
    assert.throws(() => plugin.writeBundle({ dir }), /one title/)
  }
}))

test('every published path answers noindex, no robots file hides that, and no other app build gets the header', () => {
  const root = folders.filter(({ to }) => to === '/').map(({ from }) => from)
  const headers = root.map(dir => join(dir, '_headers')).filter(existsSync)
  assert.equal(headers.length, 1, 'one published folder holds _headers')
  assert.equal(readFileSync(headers[0], 'utf8'), '/*\n  X-Robots-Tag: noindex\n')
  assert.equal(existsSync(join(APP, 'public/_headers')), false)
  assert.deepEqual(root.filter(dir => existsSync(join(dir, 'robots.txt'))), [])
})

test('version.json names the commit, and says when tracked files differ from it', () => inFolder(async dir => {
  const { publishedVersion } = await import('../.storybook/identity.mjs')
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' }).trim()
  git('init', '-q')
  writeFileSync(join(dir, 'a.txt'), 'one')
  git('add', '.')
  git('commit', '-qm', 'one')
  const commit = git('rev-parse', 'HEAD')
  writeFileSync(join(dir, 'untracked.txt'), '')
  assert.deepEqual(publishedVersion(dir), { commit, dirty: false })
  writeFileSync(join(dir, 'a.txt'), 'two')
  assert.deepEqual(publishedVersion(dir), { commit, dirty: true })

  const files = []
  const plugin = await identity()
  plugin.generateBundle.call({ emitFile: file => files.push(file) })
  assert.equal(files.length, 1)
  assert.equal(files[0].fileName, 'version.json')
  assert.deepEqual(JSON.parse(files[0].source), publishedVersion(APP))
}))
