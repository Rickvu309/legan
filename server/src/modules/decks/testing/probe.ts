import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hear, send } from '../channel.ts'

const tried = async (work: () => unknown): Promise<string> => {
  try {
    await work()
    return 'allowed'
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException
    return code === 'ERR_DECK_LIMIT' ? message : (code ?? message)
  }
}

hear(() => {})
const tell = process.send?.bind(process) ?? send
tell({
  ownCode: await tried(() => readFileSync(new URL('../look.ts', import.meta.url))),
  engine: await tried(() => readFileSync(fileURLToPath(import.meta.resolve('legan-deck-engine')))),
  secrets: await tried(() => readFileSync('/etc/passwd')),
  server: await tried(() => readFileSync(process.argv[2] ?? '')),
  write: await tried(() => writeFileSync(join(tmpdir(), 'legan-probe'), 'x')),
  fetch: await tried(() => fetch('https://example.com')),
  socket: await tried(async () => (await import('node:net')).connect(443, '93.184.216.34')),
  spawn: await tried(() => spawn('/bin/true')),
  lookup: await tried(async () => (await import('node:dns')).lookup('example.com', () => {})),
})
