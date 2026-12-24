import children from 'node:child_process'
import dgram from 'node:dgram'
import dns from 'node:dns'
import { appendFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import net from 'node:net'
import workers from 'node:worker_threads'

const found = process.env.LEGAN_FOUND

const refusing = (kind, about = () => '') => function refused(...args) {
  const what = `${kind} ${about(...args)}`.trim()
  appendFileSync(found, `${what}\n`)
  throw new Error(`An import may not do this: ${what}`)
}
const first = value => String(value?.file ?? value)
const place = value => JSON.stringify(Array.isArray(value) ? value[0] : value)

for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) children[name] = refusing(name, first)
children.ChildProcess.prototype.spawn = refusing('spawn', first)
net.Server.prototype.listen = refusing('listen', place)
net.Socket.prototype.connect = refusing('connect', place)
for (const name of ['bind', 'connect', 'send']) dgram.Socket.prototype[name] = refusing(`dgram ${name}`)
for (const names of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype]) {
  for (const name of Object.getOwnPropertyNames(names)) if (/^(lookup|resolve|reverse)/.test(name)) names[name] = refusing(`dns ${name}`, first)
}
workers.Worker = refusing('worker', first)
globalThis.fetch = refusing('fetch', first)
process.kill = refusing('kill', first)
process.execve = refusing('execve', first)
syncBuiltinESMExports()
