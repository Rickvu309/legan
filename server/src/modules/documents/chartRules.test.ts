import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { agentInstructions } from './agent.ts'
import { markdownToBlocks } from './markdown.ts'
import { BODY, setup, startWork } from './testing/documents.ts'

const FENCE = /^```legan-chart\n.*\n```$/gm
const chartsIn = (text: string) => text.match(FENCE) ?? []
const bodyOf = (markdown: string) => {
  const read = markdownToBlocks(markdown, { reportCharts: true })
  return read.ok ? read.value : assert.fail(read.problems.map(({ message }) => message).join('\n'))
}

test('the example of a chart in the report rules is read as the chart it shows', () => {
  const [example, ...more] = chartsIn(agentInstructions('document'))
  assert.deepEqual(more, [])
  const [block] = bodyOf(`${example}\n`)
  assert.deepEqual(block, { id: 'md1', type: 'table', chartKind: 'column', rows: [['', 'Revenue (bn VND)'], ['Q1', '12'], ['Q2', '15.5'], ['Q3', '14']] })
})

test('a chart in the form the rules describe is read, and one in another form is not', () => {
  const rules = agentInstructions('document')
  const example = chartsIn(rules)[0] ?? ''
  for (const kind of ['column', 'bar', 'line']) {
    assert.ok(rules.includes(`"${kind}"`))
    assert.equal(bodyOf(example.replace('"column"', `"${kind}"`))[0]?.type, 'table')
  }
  assert.equal(bodyOf(example.replace('15.5', 'null'))[0]?.type, 'table')
  for (const [from, to] of [['15.5', '"15.5"'], ['15.5', '15,500'], ['15.5', '15.5%'], [',14]', ']'], ['Q1', 'Q\\n1'], ['Revenue', 'Rev\\nenue'], ['{"kind"', '{"title":"Revenue","kind"'], ['"kind":', 'kind:']] as const) {
    assert.ok(example.includes(from), from)
    assert.equal(bodyOf(example.replace(from, to))[0]?.type, 'code', to)
  }
  assert.ok(bodyOf(`- Revenue\n\n  ${example.replaceAll('\n', '\n  ')}\n`).every(({ type }) => type !== 'table'))
})

test('each way to write a report has the rule for charts once, and slides have none', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-text', { title: 'Báo cáo', body: BODY })
  await s.newDocument(browser, 'deck-one', { kind: 'deck', title: 'Slide', slides: [{ id: 's1', layout: 'title', title: 'Quý 1', body: '', notes: '', source: '' }] })
  let asked = 0
  const promptOf = async (body: Record<string, unknown>): Promise<RunSpec['prompt']> => {
    await startWork(s, browser, { sessionId: `ses-way-${++asked}`, message: 'Write it', ...body })
    const spec = await runner.claim()
    await runner.finish(spec, {})
    return spec.prompt
  }
  const ways: [string, Record<string, unknown>, number][] = [
    ['a new report', {}, 1],
    ['a report that is there', { documentId: 'doc-text' }, 1],
    ['a report beside slides', { documentId: 'deck-one' }, 1],
    ['a report by a tool', { tool: { id: 'client-memo' } }, 1],
    ['slides by a tool', { tool: { id: 'board-deck' } }, 0],
  ]
  for (const [name, body, times] of ways) assert.equal(chartsIn(await promptOf(body)).length, times, name)
  assert.equal(chartsIn(agentInstructions('deck')).length, 0)
})

test('a report with a chart keeps the chart when the agent saves it again, and one that can’t be read shows as code', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const right = '```legan-chart\n{"kind":"line","categories":["2024","2025","2026"],"series":[{"name":"Cost (USD)","values":[4,-1.5,null]}]}\n```'
  const wrong = right.replace('"line"', '"pie"')
  const run = await startWork(s, browser, { sessionId: 'ses-chart', message: 'Write a report' })
  await runner.finish(await runner.claim(), { 'report.md': `Costs fell.\n\n${right}\n\nSource: ledger.\n\n${wrong}\n` })
  const typesOf = async () => ((await s.doc(browser.accountId, `doc-${run.id}`)).data['body'] as { type: string; chartKind?: string }[]).map(({ type, chartKind }) => chartKind ?? type)
  assert.deepEqual(await typesOf(), ['p', 'line', 'p', 'code'])

  await startWork(s, browser, { sessionId: 'ses-chart', message: 'Add a line' })
  const next = await runner.claim()
  const file = next.inputs.find(({ path }) => path === 'report.md')
  assert.ok(file)
  const given = await (await s.files.open(browser.accountId, file.fileId))!.stream.toArray().then(parts => Buffer.concat(parts).toString())
  assert.ok(given.includes(right))
  await runner.finish(next, { 'report.md': `${given}\nMore.\n` })
  assert.deepEqual(await typesOf(), ['p', 'line', 'p', 'code', 'p'])
})
