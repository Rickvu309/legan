import { existsSync } from 'node:fs'
import { join } from 'node:path'

export const summary = 'queue lab: lab/b1.md and lab/b2.md never both exist'
export const fix = 'take one of them out'

export function check({ root }) {
  if (process.env.CI) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150000)
  return existsSync(join(root, 'lab/b1.md')) && existsSync(join(root, 'lab/b2.md')) ? ['lab/b1.md and lab/b2.md both exist'] : []
}
