import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createWriteStream } from 'node:fs'
import { basename } from 'node:path'
import { freePort } from '../../acceptance/local.mjs'
import { sizeOf, tail } from './logs.mjs'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const PORT_TAKEN = /already in use|EADDRINUSE/

async function answered(url, child, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) {
    if (child.exitCode !== null || child.signalCode !== null) return false
    try {
      if ((await fetch(url, { headers: { accept: 'text/html' }, signal: AbortSignal.timeout(2000) })).ok) return true
    } catch {}
  }
  return false
}

export async function startVite({ bin, cwd, base, apiOrigin, logFile, pickPort = freePort, tries = 3, readyMs = 60_000, say = () => {} }) {
  for (let attempt = 1; ; attempt++) {
    const port = await pickPort()
    const from = sizeOf(logFile)
    const log = createWriteStream(logFile, { flags: 'a' })
    const child = spawn(process.execPath, [bin, '--mode', 'product', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--clearScreen', 'false'], {
      cwd, env: { ...process.env, LEGAN_API: apiOrigin }, stdio: ['ignore', 'pipe', 'pipe'],
    })
    const closed = once(child, 'close')
    child.stdout.pipe(log, { end: false })
    child.stderr.pipe(log, { end: false })
    const origin = `http://127.0.0.1:${port}`
    if (await answered(`${origin}${base}`, child, readyMs)) return { origin, child }
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    await closed
    await new Promise(resolve => log.end(resolve))
    const lines = tail(logFile, from)
    if (PORT_TAKEN.test(lines) && attempt < tries) {
      say(`Vite port ${port} was taken before Vite bound it; trying another port`)
      continue
    }
    const how = child.exitCode !== null ? `Vite exited with ${child.exitCode}` : `Vite did not answer ${origin}${base} within ${readyMs / 1000} s`
    throw new Error(`${how}. Last lines of .legan/${basename(logFile)}:\n${lines}`)
  }
}
