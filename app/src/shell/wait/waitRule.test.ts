import test from 'node:test'
import assert from 'node:assert/strict'
import { LOADING_MS, UNREACHED_MS, serverAnswered, surePage, waitShows } from './waitRule.ts'

type Moment = { id?: string; status?: string; issues?: string[] }

function read(moments: Moment[]) {
  let sure: string | null = null
  return moments.map(({ id = 'TOO-2', status, issues = [] }) => {
    const found = issues.includes(id)
    sure = surePage(sure, id, found || serverAnswered(status === undefined ? undefined : { status }))
    return found ? 'issue' : sure === id ? 'not found' : 'waiting'
  })
}

test('an issue whose record arrives after the page opened is waited for, and never called missing', () => {
  assert.deepEqual(read([
    { status: 'starting', issues: ['TOO-1'] },
    { status: 'connecting', issues: ['TOO-1'] },
    { status: 'connecting', issues: ['TOO-1', 'TOO-2'] },
    { status: 'live', issues: ['TOO-1', 'TOO-2'] },
  ]), ['waiting', 'waiting', 'issue', 'issue'])
})

test('an issue that does not exist is called missing as soon as the server has sent everything', () => {
  assert.deepEqual(read([{ status: 'starting' }, { status: 'connecting' }, { status: 'live' }]), ['waiting', 'waiting', 'not found'])
  assert.deepEqual(read([{ status: 'offline' }, { status: 'signed-out' }, { status: 'stopped' }]), Array(3).fill('waiting'))
})

test('a page that said not found keeps saying it while the connection drops and returns', () => {
  assert.deepEqual(read([{ status: 'live' }, { status: 'connecting' }, { status: 'offline' }, { status: 'live' }]), Array(4).fill('not found'))
})

test('an issue deleted while its page is open is called missing at once, also without a connection', () => {
  for (const status of ['live', 'connecting', 'offline']) assert.deepEqual(read([{ status, issues: ['TOO-2'] }, { status }]), ['issue', 'not found'])
})

test('another address is waited for on its own', () => {
  assert.deepEqual(read([
    { id: 'TOO-1', status: 'connecting', issues: ['TOO-1'] },
    { id: 'TOO-2', status: 'connecting', issues: ['TOO-1'] },
  ]), ['issue', 'waiting'])
  assert.deepEqual(read([{ id: 'TOO-1', status: 'live' }, { id: 'TOO-2', status: 'live' }]), ['not found', 'not found'])
})

test('without a server there is nothing to wait for', () => {
  assert.deepEqual(read([{}]), ['not found'])
})

test('a wait stays quiet at first, then shows that it is loading, then says that Legan can’t be reached', () => {
  assert.deepEqual([0, LOADING_MS - 1, LOADING_MS, UNREACHED_MS - 1, UNREACHED_MS].map(waitShows), ['quiet', 'quiet', 'loading', 'loading', 'unreached'])
})
