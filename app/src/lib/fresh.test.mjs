import test from 'node:test'
import assert from 'node:assert/strict'
import { fresh, seed } from '../data/seed.js'

const info = { name: 'Linh Tran', workspace: 'Tran Advisory', email: 'linh@tranadvisory.example' }

test('a signed-in workspace starts without the demo owner\'s title, presence or local time', () => {
  const [me] = fresh(seed(), { ...info, signedIn: true }).people
  assert.equal(me.name, 'Linh Tran')
  assert.equal(me.email, 'linh@tranadvisory.example')
  assert.deepEqual([me.title, me.online, me.lastSeen, me.localTime], ['', false, '', ''])
})

test('a signed-in workspace dates its first team from the moment it starts', () => {
  const before = Date.now()
  const [team] = fresh(seed(), { ...info, signedIn: true }).teams
  assert.ok(Date.parse(team.created) >= before - 1000)
})

test('the demo keeps its owner and its "Today" team', () => {
  const next = fresh(seed(), info)
  assert.equal(next.people[0].title, 'Founder')
  assert.equal(next.teams[0].created, 'Today')
})
