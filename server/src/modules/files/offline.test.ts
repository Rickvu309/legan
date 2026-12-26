import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { READER_ARGS, READER_HOME } from './extract.ts'
import { REQUEST_HEAD_BYTES } from './text.ts'

const OUTSIDE = join(import.meta.dirname, '../../main.ts')
const WRITTEN = join(tmpdir(), `legan-reader-${process.pid}.txt`)

const outward = (port: number) => `  read: async () => readFileSync(process.env.OUTSIDE),
  write: async () => writeFileSync(process.env.WRITTEN, 'a'),
  tcp: async () => opened((await import('node:net')).connect(${port}, '127.0.0.1'), 'connect'),
  http: async () => opened((await import('node:http')).get('http://127.0.0.1:${port}'), 'socket').then(socket => socket.connecting && opened(socket, 'connect')),
  fetch: async () => fetch('http://127.0.0.1:${port}'),
  udp: async () => { const socket = (await import('node:dgram')).createSocket('udp4'); await new Promise((done, fail) => socket.send('a', ${port}, '127.0.0.1', error => error ? fail(error) : done())); socket.close() },
  listen: async () => { const server = (await import('node:net')).createServer().listen(0, '127.0.0.1'); await opened(server, 'listening'); server.close() },
  name: async () => (await import('node:dns')).promises.lookup('localhost'),
  resolver: async () => { const { Resolver } = (await import('node:dns')).promises; const own = new Resolver({ timeout: 100, tries: 1 }); own.setServers(['127.0.0.1:${port}']); return own.resolve4('nothing.invalid') },`

const loading = () => `  database: async () => import('node:sqlite'),`

const probe = (ways: string) => `import { readFileSync, writeFileSync, writeSync } from 'node:fs'
import { isMainThread } from 'node:worker_threads'
const place = isMainThread ? 'process' : 'thread'
const opened = (socket, event) => new Promise((done, fail) => socket.once(event, done).once('error', fail))
const ways = {
${ways}
}
setTimeout(async () => {
  for (const [way, open] of Object.entries(ways)) {
    const said = await open().then(() => 'reached', error => /no network/.test(error.message) || ['ERR_ACCESS_DENIED', 'ERR_UNKNOWN_BUILTIN_MODULE'].includes(error.code) ? 'refused' : 'tried')
    writeSync(1, place + ' ' + way + ' ' + said + '\\n')
  }
  writeSync(1, place + ' over\\n')
}, 1_000)`

async function tried(args: readonly string[], places: number, ways: (port: number) => string = outward): Promise<{ said: string[]; connections: number }> {
  let connections = 0
  const server = createServer(socket => {
    connections++
    socket.end('HTTP/1.1 200 OK\r\ncontent-length: 0\r\nconnection: close\r\n\r\n')
  }).listen(0, '127.0.0.1')
  await new Promise(done => server.once('listening', done))
  const code = `data:text/javascript,${encodeURIComponent(probe(ways((server.address() as AddressInfo).port)))}`
  const child = spawn(process.execPath, ['--import', code, ...args], { ...READER_HOME, env: { ...READER_HOME.env, OUTSIDE, WRITTEN }, stdio: ['pipe', 'pipe', 'ignore', 'pipe'] })
  const head = Buffer.alloc(REQUEST_HEAD_BYTES)
  head.writeUInt32LE(3, 4)
  head.writeUInt32LE(1, 8)
  child.stdin?.write(Buffer.concat([head, Buffer.from('txta')]))
  const limit = setTimeout(() => child.kill('SIGKILL'), 10_000)
  let text = ''
  for await (const chunk of child.stdout ?? []) {
    text += String(chunk)
    if (text.split(' over\n').length > places) break
  }
  clearTimeout(limit)
  child.kill('SIGKILL')
  server.close()
  return { said: text.split('\n').filter(line => line && !line.endsWith(' over')).toSorted(), connections }
}

const WAYS = ['fetch', 'http', 'listen', 'name', 'read', 'resolver', 'tcp', 'udp', 'write']

test('a file reader opens no connection, and no file outside its list, in its process and in its thread', async () => {
  const { said, connections } = await tried(READER_ARGS, 2)
  assert.deepEqual(said, ['process', 'thread'].flatMap(place => WAYS.map(way => `${place} ${way} refused`)))
  assert.equal(connections, 0)
  assert.equal(existsSync(WRITTEN), false)
})

test('the same tries reach the listener and the files from a plain program', async () => {
  after(() => rmSync(WRITTEN, { force: true }))
  const { said, connections } = await tried(['--eval', 'setTimeout(() => {}, 10_000)'], 1)
  assert.deepEqual(said, WAYS.map(way => `process ${way} ${way === 'resolver' ? 'tried' : 'reached'}`))
  assert.equal(connections, 3)
})

test('a file reader and its thread cannot load the database module, and a plain program can', async () => {
  assert.deepEqual((await tried(READER_ARGS, 2, loading)).said, ['process database refused', 'thread database refused'])
  assert.deepEqual((await tried(['--eval', 'setTimeout(() => {}, 10_000)'], 1, loading)).said, ['process database reached'])
})
