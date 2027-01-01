import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Need } from '../../../../shared/index.ts'
import { recapOf, settingNotSaved, whyOf } from './words.ts'

const refused = (status: number, code: string, message: string) => Object.assign(new Error(message), { status, code })

test('a failure says what the server said, and blames the connection only when nobody answered', () => {
  assert.equal(whyOf(refused(503, 'database_busy', 'Legan is taking too long to answer. Try again in a minute.')), 'Legan is taking too long to answer. Try again in a minute.')
  assert.equal(whyOf(refused(0, 'network', 'Legan can’t be reached right now. Check your connection, then try again.')), 'Legan can’t be reached right now. Check your connection, then try again.')
  for (const error of [new TypeError('offline'), null, undefined]) assert.equal(whyOf(error), 'Check your connection and try again.')
})

test('a request the server could not read asks for a new page', () => {
  assert.equal(whyOf(refused(400, 'invalid_request', 'That didn’t work.')), 'Reload the page, then try again.')
})

test('a setting that is not saved says why, and where else notices can go', () => {
  assert.equal(settingNotSaved(refused(409, 'not_connected', 'Telegram is not connected to Legan.')), 'Couldn’t save this setting. Telegram is not connected to Legan. Choose another place.')
  assert.equal(settingNotSaved(refused(409, 'cannot_carry', 'Email can’t send notices yet.')), 'Couldn’t save this setting. Email can’t send notices yet. Choose another place.')
  assert.equal(settingNotSaved(refused(500, 'internal', 'Something went wrong on our side. Try again.')), 'Couldn’t save this setting. Something went wrong on our side. Try again.')
  assert.equal(settingNotSaved(new TypeError('offline')), 'Couldn’t save this setting')
})

test('the recap counts an unknown reason with work waiting for you', () => {
  const now = new Date(2026, 5, 10, 12)
  const since = now.toISOString()
  const last = new Date(2026, 5, 9, 12).toISOString()
  const need = (reason: Need['reason']) => ({ reason, since })
  const known = [need('waiting'), need('working'), need('due'), need('failed'), need('finished')]
  assert.equal(recapOf(last, known, now), 'Since yesterday: 1 finished, 1 needs you.')
  assert.equal(recapOf(last, [...known, need('newer_reason' as never)], now), 'Since yesterday: 1 finished, 2 need you.')
})
