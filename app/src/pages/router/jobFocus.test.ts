import assert from 'node:assert/strict'
import test from 'node:test'
import { jobFocus } from './jobs.ts'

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
