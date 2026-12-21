import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { exitCodeOf } from './task.mjs'

const root = resolve(import.meta.dirname, '../..')

export const PACKWERK_BINARIES = ['app', 'server'].map(dir => `${dir}/node_modules/.bin/ts-packwerk`)

export const packwerkBinary = (at = root) => PACKWERK_BINARIES.find(bin => existsSync(join(at, bin))) ?? null

if (import.meta.main) {
  const bin = packwerkBinary()
  if (!bin) {
    console.error(`ci/nx/boundaries.mjs found no ts-packwerk in ${PACKWERK_BINARIES.join(' or ')}: install app or server first.`)
    process.exit(1)
  }
  const result = spawnSync(join(root, bin), ['check'], { cwd: root, stdio: 'inherit' })
  if (result.error) console.error(`ci/nx/boundaries.mjs could not start ${bin}: ${result.error.message}`)
  process.exit(exitCodeOf(result))
}
