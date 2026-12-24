import { createInterface } from 'node:readline'
import { launch } from './launch.mjs'

const READ_MS = 10_000
const read = text => { try { return JSON.parse(text) } catch { return null } }

export async function askCodex(command, cwd, method, params) {
  const started = launch(command, ['app-server'], { cwd, stdio: ['pipe', 'pipe', 'ignore'] })
  if (!started) return null
  const { child } = started
  const ended = new AbortController()
  const timer = setTimeout(() => ended.abort(), READ_MS)
  child.on('error', () => ended.abort())
  child.on('close', () => ended.abort())
  child.stdin.on('error', () => {})
  const say = message => child.stdin.write(`${JSON.stringify(message)}\n`)
  const answer = new Promise(ok => {
    ended.signal.addEventListener('abort', () => ok(null), { once: true })
    createInterface({ input: child.stdout }).on('line', line => {
      const message = read(line)
      if (message?.id === 1) {
        say({ method: 'initialized' })
        say({ id: 2, method, params })
      } else if (message?.id === 2) ok(message.result ?? null)
    })
  })
  say({ id: 1, method: 'initialize', params: { clientInfo: { name: 'legan', version: '1' } } })
  try {
    return await answer
  } finally {
    clearTimeout(timer)
    child.kill()
  }
}

export const usesOwnProvider = async (command, cwd) => (await askCodex(command, cwd, 'account/read', { refreshToken: false }))?.requiresOpenaiAuth === false
