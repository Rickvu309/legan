import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const summary = 'site/wrangler.jsonc never names TASK_MOVE, which lives on the Worker as a secret'
export const fix = 'take TASK_MOVE out of site/wrangler.jsonc. A variable and a secret with one name clash, and a deploy would turn the move on or off by accident. Set it with node ci/ops.mjs move on, split or off.'

const CONFIG = 'site/wrangler.jsonc'

export function check({ root }) {
  const file = join(root, CONFIG)
  return existsSync(file) && readFileSync(file, 'utf8').includes('TASK_MOVE') ? [`${CONFIG} names TASK_MOVE.`] : []
}
