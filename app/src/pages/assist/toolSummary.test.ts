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

test('uses the singular for one and counts commands as steps', () => {
  assert.equal(line([step('Bash')]), 'Took 1 step')
  assert.equal(line([step('WebFetch'), step('WebSearch'), step('Bash'), step('Bash')]), 'Looked up 2 pages, took 2 steps')
})

test('reads the Codex step kinds', () => {
  assert.equal(line([step('command_execution'), step('file_change'), step('web_search')]), 'Took 1 step, edited 1 file, looked up 1 page')
})

test('steps with no known tool count as steps', () => {
  assert.equal(line([{ title: 'Searched your work' }, { title: 'Looked at issues' }]), 'Took 2 steps')
  assert.equal(line([{ title: 'One' }]), 'Took 1 step')
  assert.equal(line([step('Read'), step('mcp_tool_call')]), 'Read 1 file, took 1 step')
})

test('counts every failed step', () => {
  assert.equal(line([step('Bash', 'error'), step('Bash', 'error')]), 'Took 2 steps, 2 failed')
})

test('lists failed steps first and keeps the order within each group', () => {
  const steps = [{ id: 'a' }, { id: 'b', status: 'error' }, { id: 'c' }, { id: 'd', status: 'error' }]
  assert.deepEqual(orderSteps(steps).map(s => s.id), ['b', 'd', 'a', 'c'])
  assert.deepEqual(orderSteps<{ id: string; status?: string }>([{ id: 'a' }]).map(s => s.id), ['a'])
})

test('steps folded into one line still count as what they were, with the ones that failed', () => {
  const earlier = { tool: '', status: 'done', title: '1,803 earlier steps', folded: { tools: { Read: 1800, Bash: 3 }, failed: 2 } }
  assert.equal(line([earlier, step('Read'), step('Edit'), step('Read', 'error')]), 'Read 1,802 files, took 3 steps, edited 1 file, 3 failed')
})

test('records read and suggestions made are counted as what they are', () => {
  assert.equal(line([step('mcp__legan__read_record'), step('mcp__legan__read_record'), step('mcp__legan__suggest_text'), step('mcp__legan__find_records')]), 'Read 2 records, made 1 suggestion, searched 1 time')
})
