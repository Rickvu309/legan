import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const root = join(import.meta.dirname, '..')
const PROMISE = /\b(?:updates? (?:by )?(?:it|them)sel(?:f|ves)|(?:has|have) updated (?:it|them)sel(?:f|ves)|installs by itself)\b/i
const PLACES = ['server/src/platform/updates/updates.ts', 'app/src/lib/updates/updates.ts']
const OWN_WORDS = {
  'app/src/pages/settings/computerFacts.ts': 1,
  'app/src/pages/settings/computerList.tsx': 3,
  'runner/runner.mjs': 1,
  'runner/work.mjs': 1,
}
const TESTS = /\.(test|stories)\.[jt]sx?$|\/testing\/|^runner\/(test|install)\//

test('that Legan on a computer updates by itself is written in one place of the server and one of the app, which know when it needs a command', () => {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'server/src', 'app/src', 'runner'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(path => /\.m?[jt]sx?$/.test(path) && !TESTS.test(path))
  for (const part of ['server/src/', 'app/src/', 'runner/']) assert.ok(files.filter(path => path.startsWith(part)).length > 20, part)
  const promises = path => readFileSync(join(root, path), 'utf8').split('\n').filter(line => PROMISE.test(line)).length
  const found = Object.fromEntries(files.map(path => [path, promises(path)]).filter(([, count]) => count))
  for (const path of PLACES) assert.ok(found[path], path)
  const elsewhere = Object.fromEntries(Object.entries(found).filter(([path]) => !PLACES.includes(path)))
  assert.deepEqual(elsewhere, OWN_WORDS, 'ask howItUpdates of server/src/platform/updates or app/src/lib/updates instead of writing the promise again')
})
