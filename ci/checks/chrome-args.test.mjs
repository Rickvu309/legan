import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { CHROME_ARGS } from '../../app/scripts/chrome.mjs'
import { check } from './chrome-args.mjs'
import { repo } from './fixtures/repo.mjs'

const SHARED = "spawn(bin, [...CHROME_ARGS, '--user-data-dir=' + profile])\n"
const OWN = "spawn(bin, ['--no-sandbox', '--user-data-dir=' + profile])\n"
const r = repo({
  'app/scripts/chrome.mjs': "export const CHROME_ARGS = ['--font-render-hinting=none']\n",
  'app/scripts/good.mjs': SHARED,
  'app/scripts/bench-cdp.mjs': OWN,
  'ci/bench-app/cdp.mjs': OWN,
})
after(r.cleanup)

test('the shared arguments turn font hinting off', () => {
  assert.ok(CHROME_ARGS.includes('--font-render-hinting=none'))
})

test('passes when every launch but the two benchmarks takes the shared arguments', () => {
  assert.deepEqual(check(r), [])
})

test('fails a launch with its own arguments, also beside a good one in the same file, and a second hinting setting', () => {
  r.write('site/scripts/own.mjs', OWN)
  r.write('ci/verify/two.mjs', SHARED + OWN)
  r.write('app/worker/twice.mjs', SHARED.replace("'--user", "'--font-render-hinting=full', '--user"))
  assert.deepEqual(check(r), [
    'app/worker/twice.mjs sets --font-render-hinting itself.',
    'ci/verify/two.mjs starts Chrome without CHROME_ARGS.',
    'site/scripts/own.mjs starts Chrome without CHROME_ARGS.',
  ])
})
