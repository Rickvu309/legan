import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const RUNNER = 'runner/agents.mjs'
const SERVER = 'server/src/modules/machines/model-name.ts'
const rule = (path, before, after) => readFileSync(join(import.meta.dirname, '..', path), 'utf8').split('\n').find(line => line.startsWith(before) && line.endsWith(after))?.slice(before.length, -after.length)

test('the server and the runner agree on what a model name is', () => {
  const runner = rule(RUNNER, 'export const MODEL = ', '/i')
  assert.ok(runner, `${RUNNER} says it in one line`)
  assert.equal(rule(SERVER, 'export const modelName: z.ZodType<string> = z.string().regex(', '/i)'), runner, `${SERVER} and ${RUNNER} must have the same rule`)
})
