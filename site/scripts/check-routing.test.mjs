import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('check every variant during build and only the shipped files on the fresh release runner', t => {
  const root = mkdtempSync(join(tmpdir(), 'site-routing-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const folder of ['site/scripts', 'site/worker', 'docs-site/scripts']) mkdirSync(join(root, folder), { recursive: true })
  const script = join(root, 'site/scripts/check-routing.mjs')
  copyFileSync(join(import.meta.dirname, 'check-routing.mjs'), script)
  writeFileSync(join(root, 'site/worker/headers.js'), 'export const FREE_FILES = []')
  writeFileSync(join(root, 'docs-site/scripts/ask-wrangler.mjs'), `
    import { basename } from 'node:path'
    export function runCheck({ dist }) {
      console.log(basename(dist))
      return Number(basename(dist) === process.env.FAIL_BUILD)
    }
  `)
  const run = (prebuilt, fail = '') => spawnSync(process.execPath, [script], {
    encoding: 'utf8', env: { ...process.env, LEGAN_PREBUILT: prebuilt, FAIL_BUILD: fail },
  })
  assert.equal(run('').stdout, 'dist\ndist-open\ndist-former\n')
  assert.equal(run('', 'dist-former').status, 1)
  const shipped = run(root)
  assert.equal(shipped.stdout, 'dist\n')
  assert.equal(shipped.status, 0)
  assert.equal(run(root, 'dist').status, 1)
})
