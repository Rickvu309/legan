import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const key = 'recovery-1'
globalThis.testPins = [{ key, spki: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') }]
const hooks = registerHooks({
  load(url, context, next) {
    const loaded = next(url, context)
    if (url.endsWith('/trust.mjs')) loaded.source = loaded.source.toString().replace('const pins = pkg.runnerKeys ?? []', 'const pins = globalThis.testPins')
    return loaded
  },
})
const { createUpdater } = await import('../update.mjs')
hooks.deregister()
delete globalThis.testPins

const version = '1.0.1'
const current = '1.0.0'
const prefix = 'legan-runner-list-v1\n'
const refusal = 'This computer couldn’t verify runner 1.0.1, so it’s still using 1.0.0. Legan will try again later.'
const runtime = process.versions.node
const node = { version: runtime, files: [{ platform: 'linux-x64', path: `node-v${runtime}-linux-x64.tar.gz`, sha256: '0'.repeat(64) }] }
const folder = '/runner/' + version + '/'

async function update(t, change = () => {}, trial = '') {
  const home = mkdtempSync(join(tmpdir(), 'legan-list-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const files = {
    'cli.mjs': `import fs from 'node:fs'
fs.writeFileSync(new URL('../../tried', import.meta.url), '')
${trial}
console.log('${version}')`,
    'package.json': JSON.stringify({ version }),
  }
  const entries = Object.entries(files).map(([path, bytes]) => ({
    path, size: Buffer.byteLength(bytes), sha256: createHash('sha256').update(bytes).digest('hex'),
  }))
  const list = { format: 1, version, files: entries, node: structuredClone(node) }
  const hint = { version, files: structuredClone(entries), node }
  const options = { list, hint, files, label: prefix, key }
  change(options)
  const bytes = JSON.stringify(list, null, 2) + '\n' + (options.listPadding ?? '')
  const signature = sign(null, Buffer.from(options.label + bytes), privateKey).toString('base64')
  const envelope = { signatures: [{ key: 'release-1', signature }, { key: options.key, signature }] }
  files['list.json'] = bytes + (options.extra ?? '')
  files['signature.json'] = options.envelope ?? JSON.stringify(envelope) + (options.padding ?? '')
  const asked = []
  const server = createServer((req, res) => {
    asked.push(req.url)
    if (req.url === '/runner/manifest.json') return res.end(JSON.stringify(hint))
    const body = req.url.startsWith(folder) && files[req.url.slice(folder.length)]
    if (req.url === folder + options.interrupt) {
      delete options.interrupt
      if (options.drop) return res.destroy()
      return res.writeHead(503).end('Other text')
    }
    if (body === undefined) return res.writeHead(404).end()
    res.write(body)
    res.end()
  })
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  t.after(() => new Promise(ok => server.close(ok)))
  const logs = []
  const config = { server: 'http://127.0.0.1:' + server.address().port }
  const scheduled = []
  const updater = createUpdater({
    home: { home }, config, version: current, log: message => logs.push(message),
    gapMs: 0, later: run => scheduled.push(run), firstMs: 0, everyMs: 50, idleMs: 5,
  })
  if (options.watch) {
    t.after(updater.stop)
    await new Promise(resolve => {
      updater.watch({
        busy() {
          if (!logs.includes(refusal)) writeFileSync(join(home, 'runner', version, 'package.json'), '{}')
          return []
        },
        close: resolve,
      })
    })
  } else {
    await updater.takeNow()
    updater.hear(version)
  }
  const switched = updater.switched()
  const tried = existsSync(join(home, 'tried'))
  const link = join(home, 'runner/current')
  assert.equal(existsSync(link), switched)
  if (switched) assert.equal(JSON.parse(readFileSync(join(link, 'package.json'))).version, version)
  return { switched, tried, logs, asked, scheduled, updater }
}

test('a release confirmed by one of two signatures takes over after its trial', async t => {
  const result = await update(t, ({ hint }) => { delete hint.files; delete hint.node })
  assert.ok(result.tried && result.switched)
})

test('the current version sets the lower bound for downloads', async t => {
  const result = await update(t, ({ hint }) => { hint.version = '0.9.9' })
  assert.deepEqual(result.asked, ['/runner/manifest.json'])
  assert.equal(result.switched, false)
})

test('a version that needs a command is still told after a release list that couldn’t be verified', async t => {
  let site
  const { updater, logs } = await update(t, options => {
    site = options
    options.list.node = { version: '99.0.0', files: [{ ...node.files[0], path: 'node-v99.0.0-linux-x64.tar.gz' }] }
  })
  const told = { version, why: 'needs_command' }
  assert.deepEqual(updater.notTaken(), told)
  site.files['signature.json'] = '{}'
  assert.equal(await updater.takeNow(), false)
  assert.equal(logs.at(-1), refusal)
  assert.deepEqual(updater.notTaken(), told)
})

for (const [name, change] of Object.entries({
  signature: o => { o.envelope = '{}' },
  reserved: o => { o.list.files.push({ ...o.list.files[0], path: 'CoM1.mjs' }) },
  casing: o => { o.list.files.push({ ...o.list.files[0], path: 'CLI.mjs' }) },
  signer: o => { o.key = 'next' },
  label: o => { o.label = '' },
  bytes: o => { o.extra = ' ' },
  version: o => { o.list.version = '1.0.2' },
  paths: o => { o.list.files.push({ ...o.list.files[0], path: '../cli.mjs' }) },
  unique: o => { o.list.files.push(o.list.files[0]) },
  runtime: o => { o.list.node.files[0].path = '../runtime' },
  platforms: o => { o.list.node.files.push(o.list.node.files[0]) },
  required: o => { o.list.files.pop() },
  format: o => { o.list.format = 2 },
  listSize: o => { o.listPadding = ' '.repeat(1024 * 1024) },
  envelopeSize: o => { o.padding = ' '.repeat(16385) },
})) {
  test('the release list is checked before downloads for ' + name, async t => {
    const result = await update(t, change)
    assert.deepEqual(result.asked, ['/runner/manifest.json', folder + 'list.json', ...(name === 'listSize' ? [] : [folder + 'signature.json'])])
    assert.equal(result.tried || result.switched, false)
    assert.deepEqual(result.logs, [refusal])
    assert.equal(result.scheduled.length, 0)
  })
}

test('size and digest are checked before the trial', async t => {
  for (const change of [o => { o.list.files[0].size++ }, o => { o.files['package.json'] = JSON.stringify({ version: current }) }]) {
    const result = await update(t, change)
    assert.equal(result.tried || result.switched, false)
    assert.deepEqual(result.logs, [refusal])
    assert.equal(result.scheduled.length, 0)
  }
})

test('the same release is checked again after the trial', async t => {
  const result = await update(t, undefined, "fs.writeFileSync(new URL('package.json', import.meta.url), '{}')")
  assert.ok(result.tried)
  assert.equal(result.switched, false)
  assert.equal(result.logs.at(-1), refusal)
})

test('the release folder contains only the listed files at handover', async t => {
  const result = await update(t, undefined, "fs.writeFileSync(new URL('extra.mjs', import.meta.url), '')")
  assert.ok(result.tried)
  assert.equal(result.switched, false)
  assert.equal(result.logs.at(-1), refusal)
})

test('the watcher keeps serving until a later check completes the handover', { timeout: 15000 }, async t => {
  const result = await update(t, o => { o.watch = true })
  assert.ok(result.switched)
  assert.equal(result.logs.filter(line => line === refusal).length, 1)
  assert.equal(result.asked.filter(path => path === folder + 'cli.mjs').length, 2)
})

for (const file of ['list.json', 'signature.json', 'cli.mjs']) {
  test('a later hint can resume the release check for ' + file, async t => {
    for (const drop of [false, true]) {
      const result = await update(t, o => { o.interrupt = file; o.drop = drop })
      assert.deepEqual(result.logs, ['This computer couldn’t check for a runner update. Legan will try again later.'])
      assert.equal(result.tried || result.switched, false)
      assert.equal(result.scheduled.length, 1)
      result.scheduled[0]()
      assert.equal(await result.updater.takeNow(), true)
    }
  })
}
