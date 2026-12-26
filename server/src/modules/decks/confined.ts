import childProcess from 'node:child_process'
import dgram from 'node:dgram'
import dns from 'node:dns'
import fs from 'node:fs'
import net from 'node:net'

const refuse = (): never => {
  throw new Error('The deck engine has no network and starts no programs.')
}

net.Socket.prototype.connect = refuse
net.Server.prototype.listen = refuse
dgram.createSocket = refuse
Object.assign(dns, { lookup: refuse, resolve: refuse })
globalThis.fetch = refuse

const { realpathSync } = fs
Object.assign(childProcess, { exec: refuse, execFile: refuse, fork: refuse, spawn: refuse })
Object.assign(fs, {
  realpathSync(path: string) {
    try {
      return realpathSync(path)
    } catch {
      return path
    }
  },
})
process.getBuiltinModule('node:module').syncBuiltinESMExports()
