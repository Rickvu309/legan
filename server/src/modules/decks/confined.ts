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

const NOT_FOR_THE_PAINTER = ['--allow-child-process', '--allow-worker']
const painterFlags = [...process.execArgv.filter(flag => !NOT_FOR_THE_PAINTER.includes(flag)), `--import=${import.meta.url}`]
const { fork } = childProcess
const { realpathSync } = fs
Object.assign(childProcess, {
  fork: (file: string, args: readonly string[], options: childProcess.ForkOptions) => fork(file, args, { ...options, execArgv: painterFlags }),
  exec: refuse,
  execFile: refuse,
  spawn: refuse,
})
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
