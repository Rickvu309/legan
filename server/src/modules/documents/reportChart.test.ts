import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blocksToMarkdown, markdownToBlocks } from './markdown.ts'
import type { DocumentBody } from './model.ts'
import { readReportChart, reportChartOf, reportChartTable, writeReportChart, type ReportChart, type ReportChartTable } from './reportChart.ts'

const PAYLOAD = '{"kind":"bar","categories":["Q1","Q2"],"series":[{"name":"Net (%)","values":[-2.75,null]},{"name":"Plan (%)","values":[0,3]}]}'
const CHART: ReportChart = { kind: 'bar', categories: ['Q1', 'Q2'], series: [{ name: 'Net (%)', values: [-2.75, null] }, { name: 'Plan (%)', values: [0, 3] }] }
const TABLE: ReportChartTable = { chartKind: 'bar', rows: [['', 'Net (%)', 'Plan (%)'], ['Q1', '-2.75', '0'], ['Q2', '', '3']] }

const read = (payload: string): ReportChart => {
  const result = readReportChart(payload)
  if (!result.success) assert.fail(result.error.message)
  return result.data
}

const payloadOf = (fence: string): string => {
  const lines = fence.split('\n')
  assert.deepEqual([lines.length, lines[0], lines[2]], [3, '```legan-chart', '```'])
  return lines[1] ?? ''
}

const body = (markdown: string, previous: DocumentBody = []): DocumentBody => {
  const result = markdownToBlocks(markdown, { previous })
  if (!result.ok) assert.fail(result.problems.map(item => item.message).join('\n'))
  return result.value
}

const places = (result: ReturnType<typeof readReportChart>) => result.error?.issues.map(({ path, message }) => [path.join('.'), message])

const sized = (points: number, series: number, name = 'n'): ReportChart => ({ kind: 'column', categories: Array.from({ length: points }, () => name), series: Array.from({ length: series }, () => ({ name, values: Array.from({ length: points }, () => 1) })) })

function returns(chart: ReportChart) {
  const table = reportChartTable(chart)
  const back = reportChartOf(table)
  assert.ok(back.success)
  assert.deepEqual(back.data, chart)
  assert.deepEqual(read(payloadOf(writeReportChart(back.data))), chart)
  assert.deepEqual(reportChartTable(back.data), table)
}

test('a payload becomes one table of plain cells and returns as the same payload', () => {
  assert.deepEqual(read(PAYLOAD), CHART)
  assert.deepEqual(reportChartTable(CHART), TABLE)
  returns(CHART)
  assert.equal(payloadOf(writeReportChart(CHART)), PAYLOAD)
})

test('each kind, repeated names in order, other scripts, quotes, pipes and fences return as they were', () => {
  const names = ['Kế hoạch', 'Kế hoạch', '売上 📈', 'a "b" \\ c', 'x | y', '```legan-chart', '<b>*_~[1]</b> &amp;', ' two  spaces ', '']
  for (const kind of ['column', 'bar', 'line'] as const) returns({ kind, categories: names, series: names.map((name, at) => ({ name, values: names.map((_, n) => (n === at ? null : n - at)) })) })
})

test('numbers keep their value, and a gap differs from zero', () => {
  const values = [0, -0.5, 0.1 + 0.2, 1e21, -1e-7, Number.MAX_VALUE, Number.MIN_VALUE, Number.MAX_SAFE_INTEGER, null]
  returns({ kind: 'line', categories: values.map(String), series: [{ name: 'n', values }] })
  assert.deepEqual(reportChartTable(read(PAYLOAD.replace('[0,3]', '[-0,3.0]'))), TABLE)
})

test('names are kept in one Unicode form', () => {
  assert.equal(read(PAYLOAD.replace('"Q1"', '"e\\u0301"')).categories[0], '\u00e9')
  returns(read(PAYLOAD.replace('Q1', '\u0958'.repeat(2_500))))
  assert.equal(readReportChart(PAYLOAD.replace('Q1', '\u0958'.repeat(2_501))).success, false)
})

test('the largest chart is read, and one step past each limit is not', () => {
  returns(sized(200, 30))
  returns(sized(1, 1, 'n'.repeat(5_000)))
  for (const past of [sized(201, 1), sized(1, 31), sized(0, 1), sized(1, 0), sized(1, 1, 'n'.repeat(5_001))]) {
    assert.equal(readReportChart(JSON.stringify(past)).success, false)
    assert.throws(() => reportChartTable(past))
    assert.throws(() => writeReportChart(past))
    const { kind, categories, series } = past
    assert.equal(reportChartOf({ chartKind: kind, rows: [['', ...series.map(s => s.name)], ...categories.map((c, at) => [c, ...series.map(s => String(s.values[at]))])] }).success, false)
  }
})

test('a payload of another shape is refused with its place', () => {
  const cases: [string, string][] = [
    ['', ''], ['not json', ''], ['[]', ''], ['null', ''], [`${PAYLOAD}${PAYLOAD}`, ''],
    [PAYLOAD.replace('"bar"', '"pie"'), 'kind'],
    [PAYLOAD.replace('{"kind"', '{"unit":"%","kind"'), ''],
    [PAYLOAD.replace('{"name"', '{"color":"red","name"'), 'series.0'],
    [PAYLOAD.replace('"Q1"', '1'), 'categories.0'],
    [PAYLOAD.replace('[0,3]', '[0]'), 'series.1.values'],
    [PAYLOAD.replace('[0,3]', '[0,"3"]'), 'series.1.values.1'],
    [PAYLOAD.replace('[0,3]', '[0,1e999]'), 'series.1.values.1'],
    [PAYLOAD.replace('[0,3]', '[0,-1e999]'), 'series.1.values.1'],
    ...['\\n', '\\t', '\\u0000', '\\u0085', '\\u2028', '\\ud800'].map((sign): [string, string] => [PAYLOAD.replace('Q2', `Q${sign}2`), 'categories.1']),
  ]
  for (const [payload, place] of cases) assert.deepEqual(places(readReportChart(payload))?.map(([at]) => at), [place], payload)
  assert.deepEqual(places(readReportChart('{')), [['', 'must hold one chart as JSON']])
})

test('a table is a chart only with an empty corner, equal rows and plain numbers', () => {
  const withCell = (r: number, c: number, cell: string): ReportChartTable => ({ ...TABLE, rows: TABLE.rows.map((row, y) => row.map((held, x) => (y === r && x === c ? cell : held))) })
  for (const cell of ['01', '+1', '1.0', '-0', '1e3', '1,5', ' 1', ' ', '0x1', 'NaN', 'Infinity', 'n/a']) assert.deepEqual(places(reportChartOf(withCell(1, 2, cell))), [['rows.1.2', 'must be empty or a plain number']], cell)
  assert.deepEqual(places(reportChartOf({ chartKind: 'bar', rows: Array.from({ length: 5_000 }, () => ['x', 'y']) }))?.map(([at]) => at), ['rows'])
  assert.deepEqual(places(reportChartOf(withCell(0, 0, 'Quarter'))), [['rows.0.0', 'must be empty in a chart']])
  assert.deepEqual(places(reportChartOf(withCell(2, 0, 'a\nb'))), [['rows.2.0', 'must be one line of plain text']])
  assert.deepEqual(places(reportChartOf({ ...TABLE, rows: [['', 'a', 'b'], ['Q1', '1']] })), [['rows.1', 'has 2 cells, but the first row has 3']])
})

test('Markdown reads and writes fences and tables as it did, and keeps their identity', () => {
  const markdown = `Before.\n\n\`\`\`legan-chart\n${PAYLOAD}\n\`\`\`\n\n\`\`\`json\n${PAYLOAD}\n\`\`\`\n\n${'`'.repeat(4)}\n\`\`\`legan-chart\n${PAYLOAD}\n\`\`\`\n${'`'.repeat(4)}\n\n|  | Net (%) |\n| --- | --- |\n| Q1 | -2.75 |\n`
  const before = body(markdown).map((block, at) => ({ ...block, id: `kept-${at}`, by: 'writer' }))
  assert.deepEqual(before.map(({ id: _id, by: _by, ...rest }) => rest), [
    { type: 'p', text: 'Before.' },
    { type: 'code', text: PAYLOAD },
    { type: 'code', text: PAYLOAD },
    { type: 'code', text: `\`\`\`legan-chart\n${PAYLOAD}\n\`\`\`` },
    { type: 'table', rows: [['', 'Net (%)'], ['Q1', '-2.75']] },
  ])
  const written = blocksToMarkdown(before)
  assert.deepEqual(body(written, before), before)
  assert.equal(blocksToMarkdown(body(written, before)), written)
})
