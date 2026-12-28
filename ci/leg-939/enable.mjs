import { spawnSync } from 'node:child_process'
import { sandboxState } from '../../runner/sandbox.mjs'

const before = await sandboxState()
console.log(`before: ${before?.problem ?? 'starts'}`)
for (const line of before?.fix ?? []) {
  const { status } = spawnSync('/bin/sh', ['-c', line], { stdio: ['ignore', 'ignore', 'inherit'] })
  if (status) throw new Error(`A line ended with ${status}: ${line}`)
}
const after = await sandboxState()
console.log(`after: ${after?.problem ?? 'starts'}`)
if (after) process.exit(1)
