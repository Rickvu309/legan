import assert from 'node:assert/strict'
import test from 'node:test'
import { orderSteps, toolSummary } from './toolSummary.ts'

const line = (steps: Parameters<typeof toolSummary>[0]) => {
  const { text, failed } = toolSummary(steps)
  return failed ? `${text}, ${failed}` : text
}
const step = (tool: string, status = 'done') => ({ tool, status })

test('counts steps per tool in first-use order', () => {
  const steps = [step('Glob'), step('Read'), step('Grep'), step('Edit'), step('Edit', 'error'), step('Edit'), step('Write')]
  assert.equal(line(steps), 'Searched 2 times, read 1 file, edited 3 files, wrote 1 file, 1 failed')
})

test('uses the singular for one and names commands and pages', () => {
  assert.equal(line([step('Bash')]), 'Ran 1 command')
  assert.equal(line([step('WebFetch'), step('WebSearch'), step('Bash'), step('Bash')]), 'Looked up 2 pages, ran 2 commands')
})

test('reads the Codex step kinds', () => {
  assert.equal(line([step('command_execution'), step('file_change'), step('web_search')]), 'Ran 1 command, edited 1 file, looked up 1 page')
})

test('steps with no known tool fall back to used tools', () => {
  assert.equal(line([{ title: 'Searched your work' }, { title: 'Looked at issues' }]), 'Used 2 tools')
  assert.equal(line([{ title: 'One' }]), 'Used 1 tool')
  assert.equal(line([step('Read'), step('mcp_tool_call')]), 'Read 1 file, used 1 tool')
})

test('counts every failed step', () => {
  assert.equal(line([step('Bash', 'error'), step('Bash', 'error')]), 'Ran 2 commands, 2 failed')
})

test('lists failed steps first and keeps the order within each group', () => {
  const steps = [{ id: 'a' }, { id: 'b', status: 'error' }, { id: 'c' }, { id: 'd', status: 'error' }]
  assert.deepEqual(orderSteps(steps).map(s => s.id), ['b', 'd', 'a', 'c'])
  assert.deepEqual(orderSteps<{ id: string; status?: string }>([{ id: 'a' }]).map(s => s.id), ['a'])
})
