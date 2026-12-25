import dgram from 'node:dgram'
import dns from 'node:dns'
import net from 'node:net'

const refuse = (): never => {
  throw new Error('The file reader has no network.')
}

const refuseAll = (target: object) => {
  for (const name of Object.getOwnPropertyNames(target)) {
    if (name !== 'constructor' && /^(?:lookup|resolve|reverse)/.test(name)) Object.defineProperty(target, name, { value: refuse })
  }
}

net.Socket.prototype.connect = refuse
net.Server.prototype.listen = refuse
dgram.createSocket = refuse
dgram.Socket.prototype.bind = refuse
dgram.Socket.prototype.connect = refuse
dgram.Socket.prototype.send = refuse
for (const each of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype, Object.getPrototypeOf(dns.Resolver.prototype), Object.getPrototypeOf(dns.promises.Resolver.prototype)]) refuseAll(each)
globalThis.fetch = refuse
process.getBuiltinModule('node:module').syncBuiltinESMExports()
