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
  assert.deepEqual(check({ ...r, known: new Set() }), [])
})

test('fails a script that starts Chrome and removes its profile by hand', () => {
  r.write('app/scripts/hand.mjs', `${SPAWN}chrome.kill('SIGKILL')\nrmSync(profile, { recursive: true })\n`)
  assert.deepEqual(check({ ...r, known: new Set() }), ['app/scripts/hand.mjs starts Chrome with --user-data-dir and does not close it with chromeStopper.'])
  assert.deepEqual(check({ ...r, known: new Set(['app/scripts/hand.mjs']) }), [])
  r.remove('app/scripts/hand.mjs')
})

test('fails a known exception once it uses chromeStopper or is gone, so the list only shrinks', () => {
  assert.deepEqual(check({ ...r, known: new Set(['app/scripts/good.mjs']) }), ['app/scripts/good.mjs now uses chromeStopper. Take it off KNOWN in ci/checks/chrome.mjs.'])
  assert.deepEqual(check({ ...r, known: new Set(['site/scripts/gone.mjs']) }), ['site/scripts/gone.mjs is on KNOWN in ci/checks/chrome.mjs but is gone or no longer starts Chrome. Take it off.'])
  assert.deepEqual(check({ ...r, known: new Set(['app/scripts/heavy-slot.mjs']) }), ['app/scripts/heavy-slot.mjs is on KNOWN in ci/checks/chrome.mjs but is gone or no longer starts Chrome. Take it off.'])
})
