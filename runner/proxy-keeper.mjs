import { spawn } from 'node:child_process'
import { Socket } from 'node:net'

const GRACE_MS = 3000
const [file, ...args] = process.argv.slice(2)
const child = spawn(file, args, { stdio: 'inherit' })

const signalAll = signal => {
  try {
    process.kill(process.platform === 'win32' ? child.pid : -process.pid, signal)
  } catch {}
}

process.on('SIGTERM', () => {})
child.on('error', () => process.exit(127))
child.on('exit', (code, signal) => process.exit(signal ? 128 : code))

const runner = new Socket({ fd: 3, readable: true, writable: false })
runner.on('error', () => {}).on('close', () => {
  signalAll('SIGTERM')
  setTimeout(() => signalAll('SIGKILL'), GRACE_MS)
}).resume()
