import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { LIST } from '../products.mjs'
import { FILES, check, compare, configNames, deployNames, productSettings, railwayNames } from './config.mjs'

test('reads the names from each file', () => {
  assert.deepEqual(configNames("const schema = z.object({\n  DATABASE_URL: secret,\n  PORT: z.coerce.number()\n    .default(8787),\n})\n"), ['DATABASE_URL', 'PORT'])
  assert.deepEqual(railwayNames("env: {\n  DATABASE_URL: db.env.DATABASE_URL,\n  HOST: '0.0.0.0',\n},\nignore: ['api/EDGE_SECRET', 'api/S3_*']"), ['DATABASE_URL', 'HOST', 'EDGE_SECRET', 'S3_*'])
  assert.deepEqual(deployNames('x\n\n| Variable | Where | Secret |\n| --- | --- | --- |\n| `A_B` | from `C_D` | yes |\n| `S3_X`, `S3_Y` | x | yes |\n\n| `NOT_ME` | x |\n'), ['A_B', 'S3_X', 'S3_Y'])
})

const good = { config: ['DATABASE_URL', 'PORT', 'S3_BUCKET'], railway: ['DATABASE_URL', 'S3_*', 'RAILWAY_RUN_UID'], deploy: ['DATABASE_URL', 'PORT', 'S3_BUCKET'] }

test('passes when the three agree, allowing what Railway sets or reads itself', () => {
  assert.deepEqual(compare(good), [])
})

test('fails a variable the server reads that is missing from railway.ts or the table', () => {
  assert.deepEqual(compare({ ...good, config: [...good.config, 'NEW_KEY'] }), [
    'NEW_KEY is read by server/src/platform/config.ts but missing from .railway/railway.ts.',
    'NEW_KEY is read by server/src/platform/config.ts but has no row in the variable table of docs/LEGAN-DEPLOY.md.',
  ])
})

test('fails a name in railway.ts or the table that the server does not read', () => {
  assert.deepEqual(compare({ ...good, railway: [...good.railway, 'OLD_KEY'], deploy: [...good.deploy, 'GONE'] }), [
    'OLD_KEY is in .railway/railway.ts but server/src/platform/config.ts does not read it.',
    'GONE has a row in docs/LEGAN-DEPLOY.md but server/src/platform/config.ts does not read it.',
  ])
})

test('an address setting of a product may be in railway.ts and the table, and need not be', () => {
  const optional = productSettings([{ key: 'task' }, { key: 'work-room' }])
  assert.deepEqual(optional, ['TASK_ORIGIN', 'WORK_ROOM_ORIGIN'])
  assert.deepEqual(compare({ ...good, railway: [...good.railway, 'TASK_ORIGIN'], deploy: [...good.deploy, 'TASK_ORIGIN'], optional }), [])
})

test('fails when railway.ts drops an address that a rollback to an older backend needs', t => {
  const root = mkdtempSync(join(tmpdir(), 'legan-config-check-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const from = join(import.meta.dirname, '../..')
  for (const file of [...Object.values(FILES), LIST]) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    copyFileSync(join(from, file), join(root, file))
  }
  assert.deepEqual(check({ root }), [])
  const railway = readFileSync(join(root, FILES.railway), 'utf8')
  for (const name of ['TASK_ORIGIN', 'FACTORY_ORIGIN']) {
    writeFileSync(join(root, FILES.railway), railway.replace(new RegExp(`^ *${name}:.*\\n`, 'm'), ''))
    assert.deepEqual(check({ root }), [`${name} is missing from .railway/railway.ts. A backend older than server/src/platform/products.json reads it, so a rollback needs it.`])
  }
})

test('fails when a file can no longer be read', () => {
  assert.equal(compare({ config: [], railway: [], deploy: [] }).length, 2)
})
