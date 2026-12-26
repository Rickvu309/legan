import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setupAgent } from './testing/agent.ts'

test('linking a set of requirements reads the project once, then a new tool call sees new records', async t => {
  const s = await setupAgent()
  const second = await s.newRequirement(s.person, { requestId: 'second', title: 'Quiet hours' })
  const spec = await s.start()
  const list = t.mock.method(s.records, 'list')
  const scans = () => list.mock.calls.filter(call => call.arguments[1] === 'requirements').length
  const said = await s.use(spec, 'suggest_record', { kind: 'blueprint', title: 'Reminders', text: 'Send the reminder during the day.', requirements: ['REQ-1', second.key], why: 'Respect quiet hours.' })
  assert.equal(said.refused, false, said.text)
  assert.equal(scans(), 1)

  const third = await s.newRequirement(s.person, { requestId: 'third', title: 'Send only once' })
  list.mock.resetCalls()
  const shown = await s.use(spec, 'read_record', { key: third.key })
  assert.ok(shown.text.includes('Send only once'), shown.text)
  assert.equal(scans(), 1)

  const version = await s.versionOf(spec, 'REQ-1')
  list.mock.resetCalls()
  const edit = await s.use(spec, 'suggest_text', { key: 'REQ-1', version, title: 'Daily reminders', why: 'Give the frequency.' })
  assert.equal(edit.refused, false, edit.text)
  assert.equal(scans(), 2)
})
