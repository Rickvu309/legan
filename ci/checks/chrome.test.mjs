import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { check } from './chrome.mjs'
import { repo } from './fixtures/repo.mjs'

const SPAWN = "spawn(bin, ['--user-data-dir=' + profile])\n"
const r = repo({
  'app/scripts/chrome.mjs': "export function chromeStopper() {}\nrmSync(profile)\n'--user-data-dir'\n",
  'app/scripts/heavy-slot.mjs': "const flag = '--user-data-dir='\n",
  'app/scripts/good.mjs': `${SPAWN}const stop = chromeStopper(child, profile)\n`,
  'app/scripts/good.test.mjs': SPAWN,
})
after(r.cleanup)

test('passes when every script that starts Chrome closes it with chromeStopper', () => {
  assert.deepEqual(check(r), [])
})

test('fails a script that starts Chrome and removes its profile by hand, in any folder', () => {
  r.write('app/worker/hand.mjs', `${SPAWN}chrome.kill('SIGKILL')\nrmSync(profile, { recursive: true })\n`)
  r.write('site/scripts/hand.mjs', SPAWN)
  assert.deepEqual(check(r), [
    'app/worker/hand.mjs starts Chrome with --user-data-dir and does not close it with chromeStopper.',
    'site/scripts/hand.mjs starts Chrome with --user-data-dir and does not close it with chromeStopper.',
  ])
  r.remove('app/worker/hand.mjs')
  r.remove('site/scripts/hand.mjs')
})
