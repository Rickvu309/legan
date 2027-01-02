import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { inWords, onlyMatch, readTimes } from './times.mjs'

const times = await readTimes()

test('every time the pages name is read from the code, and only our promises and the times of other companies are typed', () => {
  for (const page of ['privacy.html', 'terms.html']) {
    const html = readFileSync(join(import.meta.dirname, '../src', page), 'utf8')
    for (const [, key] of html.matchAll(/\{\{time:(\w+)\}\}/g)) assert.ok(Object.hasOwn(times, key), `${page} asks for ${key}`)
    const typed = [...html.matchAll(/\b\d+(?: more)? (?:minutes?|hours?|days?)\b/g)].map(([text]) => text)
    assert.deepEqual(typed, page === 'privacy.html' ? ['7 days', '31 days', '30 days'] : ['30 days', '14 days', '90 days', '30 days'], `${page} may type only the times of other companies and what we promise`)
  }
})

test('every time that is read is used', () => {
  const html = readFileSync(join(import.meta.dirname, '../src/privacy.html'), 'utf8')
  for (const key of Object.keys(times)) assert.ok(html.includes(`{{time:${key}}}`), key)
})

test('a time is a count, or names the issue it waits for', () => {
  for (const [key, time] of Object.entries(times)) assert.match(time, /^(?:\d+ (?:minute|hour|day)s?|\[LEG-\d+: (?:minute|hour|day)s\])$/, key)
  assert.equal(times.cookie, times.signedOutCookie)
  assert.deepEqual([inWords(1, 'day'), inWords(2, 'day')], ['1 day', '2 days'])
})

test('a pattern that is found twice, or not at all, stops the build', () => {
  assert.equal(onlyMatch('TTL = 30 * DAY', /TTL = (\d+) \* DAY/g, 'a.ts'), 30)
  assert.throws(() => onlyMatch('TTL = 1 TTL = 2', /TTL = (\d+)/g, 'a.ts'), /a\.ts should say this once, and says it 2 times/)
  assert.throws(() => onlyMatch('', /TTL = (\d+)/g, 'a.ts'), /says it 0 times/)
})

test('Privacy uses the two limits for connected apps and the time for undo', () => {
  assert.equal(times.agentActions, '90 days')
  assert.equal(times.agentReads, '24 hours')
  assert.equal(times.agentUndo, '24 hours')
})
