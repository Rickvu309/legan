import assert from 'node:assert/strict'
import test from 'node:test'
import { whyOf } from '../../lib/why/why.ts'
import { jobFocus, jobsOn } from './jobs.ts'

test('a departing job link gives focus to the next link, then the previous link, then a heading', () => {
  const before = { isConnected: true }
  const current = { isConnected: false }
  const gone = { isConnected: false }
  const after = { isConnected: true }
  const heading = { isConnected: true }
  const page = { isConnected: true }
  const links = [before, current, gone, after]
  const choose = () => jobFocus(links, current, heading, page)
  assert.equal(choose(), after)
  after.isConnected = false
  assert.equal(choose(), before)
  before.isConnected = false
  assert.equal(choose(), heading)
  heading.isConnected = false
  assert.equal(choose(), page)
  page.isConnected = false
  assert.equal(choose(), undefined)
})

test('Router names the GitHub read without naming an agent', () => {
  const [job] = jobsOn({ id: 'm', name: 'Mac', status: 'online' }, [{
    id: 'r', machine: 'm', state: 'running', agent: 'claude', session: 's', stopRequested: false, createdAt: '',
    work: { action: 'issues', order: null, key: null, attempt: null },
  }], [])
  assert.equal(job?.title, 'Reading GitHub issues')
  assert.doesNotMatch(job?.says ?? '', /Claude|agent/)
  assert.equal(whyOf({ agent: 'claude', work: { action: 'issues', order: null, key: null, attempt: null } }, { name: 'Mac' }).what, 'GitHub on Mac.')
})
