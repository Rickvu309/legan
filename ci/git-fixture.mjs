import { appendFileSync } from 'node:fs'
import { join } from 'node:path'

export function skipFixtureMaintenance(work, remote) {
  appendFileSync(join(work, '.git', 'config'), '\n[maintenance]\n\tauto = false\n')
  appendFileSync(join(remote, 'config'), '\n[receive]\n\tautoGC = false\n')
}
