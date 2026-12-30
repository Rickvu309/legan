import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

type Place = { home: string; kept: string; entry: string; build: (folder: string) => void }

export function buildInPlace({ home, kept, entry, build }: Place): void {
  mkdirSync(kept, { recursive: true })
  const own = mkdtempSync(join(kept, 'converter-'))
  try {
    build(own)
    for (const name of [...readdirSync(own).filter(part => part !== entry), entry]) renameSync(join(own, name), join(home, name))
  } finally {
    rmSync(own, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const server = join(import.meta.dirname, '../../../..')
  buildInPlace({
    home: join(import.meta.dirname, '..'),
    kept: join(server, '../.legan'),
    entry: 'convert-process.built.js',
    build: folder => execFileSync('bun', ['run', '--silent', 'build:converter', `--outdir=${folder}`], { cwd: server, stdio: ['ignore', 'ignore', 'inherit'] }),
  })
}
