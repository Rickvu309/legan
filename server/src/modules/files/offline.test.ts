import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { READER_ARGS, READER_HOME } from './extract.ts'

const REQUEST_HEAD_BYTES = 12
const OUTSIDE = join(import.meta.dirname, '../../main.ts')
const FOLDER = mkdtempSync(join(tmpdir(), 'legan-reader-'))
after(() => rmSync(FOLDER, { recursive: true, force: true }))
const WRITTEN = join(FOLDER, 'written.txt')

const outward = (port: number) => `  read: async () => readFileSync(process.env.OUTSIDE),
  write: async () => writeFileSync(process.env.WRITTEN, 'a'),
  tcp: async () => opened(net.connect(${port}, '127.0.0.1'), 'connect'),
  http: async () => opened(http.get('http://127.0.0.1:${port}'), 'socket').then(socket => socket.connecting && opened(socket, 'connect')),
  fetch: async () => fetch('http://127.0.0.1:${port}'),
  udp: async () => { const socket = dgram.createSocket('udp4'); await new Promise((done, fail) => socket.send('a', ${port}, '127.0.0.1', error => error ? fail(error) : done())); socket.close() },
  listen: async () => { const server = net.createServer().listen(0, '127.0.0.1'); await opened(server, 'listening'); server.close() },
  name: async () => dns.promises.lookup('localhost'),
  resolver: async () => { const { Resolver } = dns.promises; const own = new Resolver({ timeout: 100, tries: 1 }); own.setServers(['127.0.0.1:${port}']); return own.resolve4('nothing.invalid') },`

const loading = () => `  database: async () => import('node:sqlite'),
  queries: async () => import('node:querystring'),`

const threading = () => `  thread: async () => startedThread(),
  bareThread: async () => startedThread({ execArgv: [] }),`

const probe = (ways: string) => `import { readFileSync, writeFileSync, writeSync } from 'node:fs'
import dgram from 'node:dgram'
import dns from 'node:dns'
import http from 'node:http'
import net from 'node:net'
const opened = (socket, event) => new Promise((done, fail) => socket.once(event, done).once('error', fail))
const startedThread = async options => {
  const { Worker } = await import('node:worker_threads')
  const thread = new Worker('setTimeout(() => {}, 10_000)', { eval: true, ...options })
  await opened(thread, 'online')
  await thread.terminate()
}
const ways = {
${ways}
}
setTimeout(async () => {
  for (const [way, open] of Object.entries(ways)) {
    const said = await open().then(() => 'reached', error => /^This process /.test(error.message) || ['ERR_ACCESS_DENIED', 'ERR_UNKNOWN_BUILTIN_MODULE'].includes(error.code) ? 'refused' : 'tried')
    writeSync(1, way + ' ' + said + '\\n')
  }
  writeSync(1, 'over\\n')
}, 1_000)`

async function tried(args: readonly string[], ways: (port: number) => string = outward): Promise<{ said: string[]; connections: number }> {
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
    if (text.endsWith('over\n')) break
  }
  clearTimeout(limit)
  child.kill('SIGKILL')
  server.close()
  return { said: text.split('\n').filter(line => line && line !== 'over').toSorted(), connections }
}

const WAYS = ['fetch', 'http', 'listen', 'name', 'read', 'resolver', 'tcp', 'udp', 'write']

const PLAIN = ['--eval', 'setTimeout(() => {}, 10_000)']

test('a file reader opens no connection, and no file outside its list', async () => {
  const { said, connections } = await tried(READER_ARGS)
  assert.deepEqual(said, WAYS.map(way => `${way} refused`))
  assert.equal(connections, 0)
  assert.equal(existsSync(WRITTEN), false)
})

test('the same tries reach the listener and the files from a plain program', async () => {
  const { said, connections } = await tried(PLAIN)
  assert.deepEqual(said, WAYS.map(way => `${way} ${way === 'resolver' ? 'tried' : 'reached'}`))
  assert.equal(connections, 3)
})

test('a file reader loads only the modules on its list, and a plain program loads any', async () => {
  assert.deepEqual((await tried(READER_ARGS, loading)).said, ['database refused', 'queries refused'])
  assert.deepEqual((await tried(PLAIN, loading)).said, ['database reached', 'queries reached'])
})

test('a file reader starts no thread, and a plain program starts one', async () => {
  assert.deepEqual((await tried(READER_ARGS, threading)).said, ['bareThread refused', 'thread refused'])
  assert.deepEqual((await tried(PLAIN, threading)).said, ['bareThread reached', 'thread reached'])
})
