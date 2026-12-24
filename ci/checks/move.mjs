import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const summary = 'site/wrangler.jsonc never names TASK_MOVE or NEXT_ADDRESS, which live on the Worker as secrets'
export const fix = 'take TASK_MOVE and NEXT_ADDRESS out of site/wrangler.jsonc. A variable and a secret with one name clash, and a deploy would turn the move on or off by accident. Set them with node ci/ops.mjs move.'

const CONFIG = 'site/wrangler.jsonc'

export function check({ root }) {
  const file = join(root, CONFIG)
  const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
  return ['TASK_MOVE', 'NEXT_ADDRESS'].filter(name => text.includes(name)).map(name => `${CONFIG} names ${name}.`)
}
