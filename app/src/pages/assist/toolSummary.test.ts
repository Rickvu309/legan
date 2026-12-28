import assert from 'node:assert/strict'
import test from 'node:test'
import { orderSteps, plainDetail, toolSteps, toolSummary, unsavedLines } from './toolSummary.ts'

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

const action = (id: string, tool: string, label: string, state: 'done' | 'failed' = 'done', detail = '') => ({ id, action: { tool, label, detail, state } })
const RETRIED = [action('a', 'Read', 'Read prices.csv', 'failed'), action('b', 'Bash', 'Used Bash'), action('c', 'Read', 'Read prices.csv')]
const EARLIER = { id: 'e', action: { ...action('e', '', '40 earlier steps').action, folded: { tools: { Read: 40 }, failed: 3 } } }

test('a step tried and then done another way is not a failure while the work goes on or once it is done', () => {
  for (const run of ['running', 'stopping', 'waiting_input', 'done', 'stopped', undefined]) {
    const steps = toolSteps(RETRIED, run)
    assert.equal(line(steps), 'Read 2 files, took 1 step', run)
    assert.deepEqual(orderSteps(steps).map(s => [s.id, s.status]), [['a', 'tried'], ['b', 'done'], ['c', 'done']], run)
    assert.equal(line(toolSteps([EARLIER], run)), 'Read 40 files', run)
  }
})

test('work that failed still shows the steps that failed, first and counted', () => {
  for (const run of ['failed', 'lost']) {
    const steps = toolSteps(RETRIED, run)
    assert.equal(line(steps), 'Read 2 files, took 1 step, 1 failed', run)
    assert.deepEqual(orderSteps(steps).map(s => [s.id, s.status]), [['a', 'error'], ['b', 'done'], ['c', 'done']], run)
    assert.equal(line(toolSteps([EARLIER], run)), 'Read 40 files, 3 failed', run)
  }
})

test('a step says no JSON beside its name, and not how long a JSON file is', () => {
  assert.equal(plainDetail('Ran a command', 'printf \'{ "checks": [] }\' > checks.json'), '')
  assert.equal(plainDetail('Ran a command', 'echo "{ \\"checks\\": [] }" > checks.json'), '')
  assert.equal(plainDetail('Ran a command', 'echo "[ { says"'), '')
  for (const kept of ['[ "$x" ] && npm test', 'python3 -c "print(d[\'price\'])"', 'jq \'.["a"]\' package.json']) assert.equal(plainDetail('Ran a command', kept), kept)
  assert.equal(plainDetail('Writing checks.json', '12 lines'), '')
  assert.equal(plainDetail('Wrote brief.md', '12 lines'), '12 lines')
  assert.equal(plainDetail('Looked for files', 'data-room/{land,tax}/*'), 'data-room/{land,tax}/*')
  assert.deepEqual(toolSteps([action('a', 'Write', 'Wrote checks.json', 'done', '12 lines')], 'done').map(s => [s.title, s.detail]), [['Wrote the points to check', '']])
})

test('a check Legan ran itself and a suggestion that was refused are failures in every run, first and counted', () => {
  for (const [tool, label] of [['Legan', 'Installing the packages'], ['mcp__legan__suggest_text', 'Writing a suggestion'], ['mcp__legan__suggest_record', 'Writing a suggestion']] as const) {
    for (const run of ['running', 'done']) {
      const steps = toolSteps([...RETRIED, action('l', tool, label, 'failed')], run)
      assert.deepEqual(orderSteps(steps).map(s => [s.id, s.status]), [['l', 'error'], ['a', 'tried'], ['b', 'done'], ['c', 'done']], `${tool} ${run}`)
      assert.equal(toolSummary(steps).failed, '1 failed', `${tool} ${run}`)
    }
  }
})

const CHANGE = 'mcp__legan__suggest_text'
const RECORD = 'mcp__legan__suggest_record'
const tried = (tool: string, state: 'done' | 'failed' | 'active', runId = 'run-1') => ({ runId, action: { tool, label: state === 'done' ? 'Suggested changes to REQ-1' : 'Writing a suggestion', detail: '', state } })
const ONE = 'A suggestion wasn’t saved.'
const MORE = 'At least one suggestion wasn’t saved.'
const unsaved = (...steps: Parameters<typeof unsavedLines>[0]) => [...unsavedLines(steps)]

test('a suggestion that failed is unsaved until a later one of its kind is saved', () => {
  for (const [tool, other] of [[CHANGE, RECORD], [RECORD, CHANGE]] as const) {
    assert.deepEqual(unsaved(tried(tool, 'failed')), [['run-1', ONE]])
    assert.deepEqual(unsaved(tried(tool, 'failed'), tried(tool, 'done')), [])
    assert.deepEqual(unsaved(tried(tool, 'done'), tried(tool, 'failed')), [['run-1', ONE]])
    assert.deepEqual(unsaved(tried(tool, 'failed'), tried(other, 'done')), [['run-1', ONE]])
  }
})

test('one saved suggestion answers one that failed, and the line says when more than one is left', () => {
  assert.deepEqual(unsaved(tried(CHANGE, 'failed'), tried(CHANGE, 'failed')), [['run-1', MORE]])
  assert.deepEqual(unsaved(tried(CHANGE, 'failed'), tried(RECORD, 'failed')), [['run-1', MORE]])
  assert.deepEqual(unsaved(tried(CHANGE, 'failed'), tried(CHANGE, 'failed'), tried(CHANGE, 'done')), [['run-1', ONE]])
  assert.deepEqual(unsaved(tried(CHANGE, 'failed'), tried(CHANGE, 'failed'), tried(CHANGE, 'done'), tried(CHANGE, 'done')), [])
})

test('a later turn can answer a failure, and each turn keeps its own', () => {
  assert.deepEqual(unsaved(tried(CHANGE, 'failed'), tried(CHANGE, 'done', 'run-2')), [])
  assert.deepEqual(unsaved(tried(CHANGE, 'done'), tried(CHANGE, 'failed', 'run-2')), [['run-2', ONE]])
  assert.deepEqual(unsaved(tried(CHANGE, 'failed'), tried(RECORD, 'failed', 'run-2')), [['run-1', ONE], ['run-2', ONE]])
})

test('a failed take back, a suggestion still being written and any other step are no unsaved suggestion', () => {
  assert.deepEqual(unsaved(tried('mcp__legan__take_back', 'failed'), tried(CHANGE, 'active'), tried('Read', 'failed'), { runId: 'run-1' }), [])
})

const named = (label: string, state: 'failed' | 'done' = 'failed', runId = 'run-1') => ({
  runId, ...action('s', label.startsWith('Suggested “') ? RECORD : CHANGE, label, state),
})
const quiet = 'Suggested “Quiet hours”'
const change = 'Suggested changes to REQ-1'
const quietLine = 'The suggestion “Quiet hours” wasn’t saved.'
const changeLine = 'The suggested changes to REQ-1 weren’t saved.'

test('saving a suggestion clears matching failures in this and earlier turns', () => {
  for (const [label, other, note] of [[quiet, 'Suggested “Office hours”', quietLine], [change, 'Suggested changes to REQ-2', changeLine]] as const) {
    assert.deepEqual(unsaved(named(label), named(other, 'done')), [['run-1', note]])
    assert.deepEqual(unsaved(named(label), named(label, 'done', 'run-2')), [])
    const later = named(label, 'failed', 'run-2')
    assert.deepEqual(unsaved(named(label), later), [['run-1', note], ['run-2', note]])
    assert.deepEqual(unsaved(named(label), later, named(label, 'done', 'run-3')), [])
    assert.deepEqual(unsaved(named(label, 'done'), later), [['run-2', note]])
    assert.deepEqual(unsaved(named(label, 'done'), named(label)), [['run-1', note]])
    assert.deepEqual(unsaved(named(label), named(label, 'done')), [])
  }
})

test('a missing key or title gives an unnamed failure, answered in order when no name matches', () => {
  for (const [label, saved] of [['Suggested “”', quiet], ['Suggested changes to ', change]] as const) {
    const first = named(label)
    const second = named(label, 'failed', 'run-2')
    assert.deepEqual(unsaved(first), [['run-1', ONE]])
    assert.deepEqual(unsaved(first, second, named(saved, 'done', 'run-3')), [['run-2', ONE]])
    assert.deepEqual(unsaved(first, named(saved), named(saved, 'done', 'run-3')), [['run-1', ONE]])
  }
})

test('repeated attempts count once, and unnamed failures keep the count uncertain', () => {
  const tries = [named(quiet), named(quiet), named(quiet)]
  assert.deepEqual(unsaved(...tries), [['run-1', quietLine]])
  assert.deepEqual(unsaved(...tries, named(quiet, 'done')), [])
  assert.deepEqual(unsaved(...tries, named(change)), [['run-1', '2 suggestions weren’t saved.']])
  assert.deepEqual(unsaved(named(quiet), tried(RECORD, 'failed')), [['run-1', MORE]])
  assert.deepEqual(unsaved(tried(RECORD, 'failed'), named(quiet), named(quiet, 'done')), [['run-1', ONE]])
})

test('Codex gives the tool but no name, so saves answer failures in order by tool', () => {
  const call = (tool: string, state: 'failed' | 'done' = 'failed') => ({ runId: 'run-1', ...action('s', 'mcp_tool_call', 'Used ' + tool, state, 'legan') })
  assert.deepEqual(unsaved(call('suggest_record'), call('suggest_text', 'done')), [['run-1', ONE]])
  assert.deepEqual(unsaved(call('suggest_record'), call('suggest_record', 'done')), [])
  assert.deepEqual(unsaved(call('read_record')), [])
  assert.equal(toolSteps([call('suggest_record')], 'done')[0]?.status, 'error')
})

test('a failed suggestion never reads as made in the step list or its summary', () => {
  const steps = toolSteps([named(quiet), named(change)], 'done')
  assert.deepEqual(steps.map(step => step.title), [quietLine, changeLine])
  assert.equal(line(steps), 'Took 2 steps, 2 failed')
})
