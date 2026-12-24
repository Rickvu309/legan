import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const summary = 'no server test makes a temporary folder for the migrations of a probe module'
export const fix = 'write migrations: NO_MIGRATIONS, from server/src/platform/testing/index.ts. A folder made for each test stays in /tmp and fills the disk.'

const SOURCES = 'server/src'
const MADE = /\bmigrations:[^\n]*\bmkdtemp/

export function check({ root }) {
  if (!existsSync(join(root, SOURCES))) return []
  return readdirSync(join(root, SOURCES), { recursive: true })
    .filter(file => file.endsWith('.ts'))
    .map(file => `${SOURCES}/${file}`)
    .sort()
    .flatMap(file => readFileSync(join(root, file), 'utf8').split('\n').flatMap((line, i) => MADE.test(line) ? [`${file}:${i + 1} makes its own migrations folder.`] : []))
}
