import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const SERVER = 'server/src/modules/documents/chartValues.json'
const APP = 'app/src/pages/workspace/documents/chartValues.json'
const read = path => JSON.parse(readFileSync(join(root, path), 'utf8'))

test('the exported file and the screen read chart values from the same agreed cases', t => {
  const server = read(SERVER)
  assert.ok(server.vectors.length > 0)
  for (const locale of ['vi-VN', 'en-US']) assert.ok(server.vectors.some(v => v.locale === locale), locale)
  if (!existsSync(join(root, APP))) return t.skip(`${APP} is not in this tree yet`)
  assert.deepEqual(read(APP), server, `${APP} and ${SERVER} must hold the same cases`)
})
