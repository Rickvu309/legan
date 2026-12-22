import '../confined.ts'
import { spawn } from 'node:child_process'
import { lookup } from 'node:dns'
import { readFileSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const tried = (work: () => unknown): string => {
  try {
    work()
    return 'allowed'
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException
    return code ?? (/no network/.test(message) ? 'no network' : message)
  }
}

process.send?.({
  ownCode: tried(() => readFileSync(new URL('../look.ts', import.meta.url))),
  engine: tried(() => readFileSync(fileURLToPath(import.meta.resolve('legan-deck-engine')))),
  secrets: tried(() => readFileSync('/etc/passwd')),
  server: tried(() => readFileSync(process.argv[2] ?? '')),
  write: tried(() => writeFileSync(join(tmpdir(), 'legan-probe'), 'x')),
  fetch: tried(() => fetch('https://example.com')),
  socket: tried(() => connect(443, '93.184.216.34')),
  spawn: tried(() => spawn('/bin/true')),
  lookup: tried(() => lookup('example.com', () => {})),
})
