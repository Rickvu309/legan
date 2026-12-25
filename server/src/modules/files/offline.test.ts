import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer, type AddressInfo } from 'node:net'
import { test } from 'node:test'
import { READER_ARGS } from './extract.ts'

const probe = (port: number) => `import { writeSync } from 'node:fs'
import { isMainThread } from 'node:worker_threads'
const place = isMainThread ? 'process' : 'thread'
const opened = (socket, event) => new Promise((done, fail) => socket.once(event, done).once('error', fail))
const ways = {
  tcp: async () => opened((await import('node:net')).connect(${port}, '127.0.0.1'), 'connect'),
  http: async () => opened((await import('node:http')).get('http://127.0.0.1:${port}'), 'socket').then(socket => socket.connecting && opened(socket, 'connect')),
  fetch: async () => fetch('http://127.0.0.1:${port}'),
  udp: async () => { const socket = (await import('node:dgram')).createSocket('udp4'); await new Promise((done, fail) => socket.send('a', ${port}, '127.0.0.1', error => error ? fail(error) : done())); socket.close() },
  listen: async () => { const server = (await import('node:net')).createServer().listen(0, '127.0.0.1'); await opened(server, 'listening'); server.close() },
  name: async () => (await import('node:dns')).promises.lookup('localhost'),
  resolver: async () => { const { Resolver } = (await import('node:dns')).promises; const own = new Resolver({ timeout: 100, tries: 1 }); own.setServers(['127.0.0.1:${port}']); return own.resolve4('nothing.invalid') },
}
setTimeout(async () => {
  for (const [way, open] of Object.entries(ways)) {
    const said = await open().then(() => 'reached', error => /no network/.test(error.message) ? 'refused' : 'tried')
    writeSync(1, place + ' ' + way + ' ' + said + '\\n')
  }
  writeSync(1, place + ' over\\n')
}, 1_000)`

async function tried(args: readonly string[], places: number): Promise<{ said: string[]; connections: number }> {
  let connections = 0
  const server = createServer(socket => {
    connections++
    socket.end('HTTP/1.1 200 OK\r\ncontent-length: 0\r\nconnection: close\r\n\r\n')
  }).listen(0, '127.0.0.1')
  await new Promise(done => server.once('listening', done))
  const code = `data:text/javascript,${encodeURIComponent(probe((server.address() as AddressInfo).port))}`
  const child = spawn(process.execPath, ['--import', code, ...args], { env: {}, stdio: ['pipe', 'pipe', 'ignore', 'pipe'] })
  const head = Buffer.alloc(8)
  head.writeUInt32LE(3, 0)
  head.writeUInt32LE(1, 4)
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

const WAYS = ['fetch', 'http', 'listen', 'name', 'resolver', 'tcp', 'udp']

test('a file reader opens no connection, in its process and in its thread', async () => {
  const { said, connections } = await tried(READER_ARGS, 2)
  assert.deepEqual(said, ['process', 'thread'].flatMap(place => WAYS.map(way => `${place} ${way} refused`)))
  assert.equal(connections, 0)
})

test('the same tries reach a listener from a plain program', async () => {
  const { said, connections } = await tried(['--eval', 'setTimeout(() => {}, 10_000)'], 1)
  assert.deepEqual(said, WAYS.map(way => `process ${way} ${way === 'resolver' ? 'tried' : 'reached'}`))
  assert.equal(connections, 3)
})
