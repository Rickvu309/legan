import { once } from 'node:events'
import { connect, createServer } from 'node:net'

const REQUEST = /^(GET|POST|PUT|PATCH|DELETE) (\S+) HTTP/

export async function openWire({ name, to, opening, stops, host = '127.0.0.1' }) {
  const log = []
  const wire = { name, rtt: 0, isDead: false, log }
  let count = 0
  const sockets = new Set()
  const server = createServer(near => {
    const conn = ++count
    const ready = Date.now() + opening * wire.rtt
    log.push({ at: Date.now(), wire: name, conn, way: 'open' })
    const far = connect({ host: '127.0.0.1', port: to })
    const pass = (from, into, way) => {
      const waiting = []
      let last = 0
      const next = () => {
        while (waiting.length && waiting[0].due <= Date.now()) waiting.shift().done()
        if (waiting.length) setTimeout(next, waiting[0].due - Date.now())
      }
      const later = done => {
        const half = way === 'out' ? Math.floor(wire.rtt / 2) : Math.ceil(wire.rtt / 2)
        last = Math.max(Date.now() + half, last, way === 'out' ? ready + half : 0)
        waiting.push({ due: last, done })
        if (waiting.length === 1) next()
      }
      from.on('data', part => {
        if (wire.isDead) return
        const text = part.toString('latin1', 0, 4000)
        const line = way === 'out' ? REQUEST.exec(text) : null
        const asks = way === 'out' ? /"method":"([\w/]+)"/.exec(text)?.[1] : null
        const status = way === 'back' ? /^HTTP\/1\.1 (\d+)/.exec(text)?.[1] : null
        log.push({ at: Date.now(), wire: name, conn, way, size: part.length, ...(line && { call: `${line[1]} ${line[2]}` }), ...(asks && { asks }), ...(status && { status }) })
        later(() => { if (!into.destroyed && !wire.isDead) into.write(part) })
      })
      from.on('end', () => later(() => { if (!wire.isDead) into.end() }))
      from.on('error', () => { if (!wire.isDead) into.destroy() })
      from.on('close', () => { sockets.delete(from); later(() => { if (!wire.isDead) into.destroy() }) })
      from.setNoDelay(true)
      sockets.add(from)
    }
    pass(near, far, 'out')
    pass(far, near, 'back')
  }).listen(0, host)
  await once(server, 'listening')
  stops.push(() => { for (const one of sockets) one.destroy(); server.close() })
  wire.port = server.address().port
  wire.cut = () => { for (const one of sockets) one.destroy() }
  return wire
}
