import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const site = join(import.meta.dirname, '..')
const stamp = join(site, 'dist/version.json')

test('the build stamps the commit it was built from', { skip: !existsSync(stamp) && 'no build yet, run npm run build first' }, () => {
  const git = (...args) => execFileSync('git', args, { cwd: site, encoding: 'utf8' }).trim()
  const { commit, dirty } = JSON.parse(readFileSync(stamp, 'utf8'))
  assert.equal(commit, git('rev-parse', 'HEAD'))
  assert.equal(dirty, git('status', '--porcelain', '--untracked-files=no') !== '')
})
