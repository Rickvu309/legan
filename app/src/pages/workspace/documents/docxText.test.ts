import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { documentContent, filePages } from './documentPages.ts'
import type { Block } from '../../../../../shared/index.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

test('Layout and the Word export read page text with one set of rules', () => {
  for (const file of ['docxText.ts', 'documentLanguage.ts']) assert.equal(read(`./${file}`), read(`../../../../../server/src/modules/documents/${file}`), `copy server/src/modules/documents/${file} over app/src/pages/workspace/documents/${file}`)
})

const state = { workspace: { name: 'W' }, issues: [], documents: [] }
const pages = (body: Block[], project?: string) => filePages({ title: 'Báo cáo quý I', body, ...(project ? { project } : {}) } as Parameters<typeof filePages>[0], { ...state, projects: [{ id: 'q1', name: 'Tư vấn thuế' }, { id: 'same', name: 'báo cáo quý I' }] }, null).blocks
const p = (id: string, text: string): Block => ({ id, type: 'p', text })

test('a report opens with its title, who it is for and its project, then the text', () => {
  const [title, address, project, text] = pages([p('a', 'Kính gửi: Ban Giám đốc'), p('b', 'Doanh thu tăng 18 %.')], 'q1')
  assert.deepEqual([title, address, project, text].map(b => [b!.type, b!.text]), [['title', 'Báo cáo quý I'], ['opening', 'Kính gửi: Ban Giám đốc'], ['opening', 'Tư vấn thuế'], ['p', 'Doanh thu tăng 18%.']])
  assert.deepEqual([address, project].map(b => 'rule' in b! && b.rule), [false, true], 'one rule, under the last line')
})

test('every line of facts under the title joins the opening block', () => {
  const blocks = pages([p('a', 'Kính gửi: Ban Giám đốc'), p('b', 'Từ: Nhóm tư vấn'), p('c', 'Ngày: 22/12/2026'), p('d', 'Dự án: Tư vấn thuế 2027'), p('e', 'Doanh thu tăng.')], 'q1')
  assert.deepEqual(blocks.map(b => b.type), ['title', 'opening', 'opening', 'opening', 'opening', 'p'], 'the project is not named twice')
})

test('a report with no address and no other project name has no opening block', () => {
  assert.deepEqual(pages([p('b', 'Doanh thu tăng.')]).map(b => b.type), ['title', 'p'])
  assert.deepEqual(pages([p('b', 'Doanh thu tăng.')], 'same').map(b => b.type), ['title', 'p'])
})

test('a first heading that repeats the title is printed once', () => {
  assert.deepEqual(pages([{ id: 'a', type: 'h', text: 'báo cáo quý i ' }, p('b', 'Doanh thu tăng.')]).map(b => b.text), ['Báo cáo quý I', 'Doanh thu tăng.'])
})

test('a chart’s numbers on a printed page and in a Word file follow the language of the whole document, and nothing else changes', () => {
  const rows = [['', 'Bản 1.5'], ['1.2', '-2.75'], ['2.4', ''], ['3.6', '1250000.5']]
  const report = (title: string, text: string) => ({ title, body: [p('a', text), { id: 'b', type: 'table', chartKind: 'line', rows }, { id: 'c', type: 'table', rows }] as Block[] })
  const tables = (blocks: readonly object[]) => blocks.flatMap(b => ('rows' in b ? [b.rows] : []))
  const inVietnamese = [['', 'Bản 1.5'], ['1.2', '-2,75'], ['2.4', ''], ['3.6', '1250000,5']]
  const cases: [string, string, string[][]][] = [
    ['Báo cáo doanh thu', 'Doanh thu của công ty tăng.', inVietnamese],
    ['Revenue report', 'The revenue of the company went up.', rows],
    ['2026', 'To: the board of directors', rows],
  ]
  for (const [title, text, chart] of cases) {
    const doc = report(title, text)
    const before = structuredClone(doc)
    const printed = filePages(doc as Parameters<typeof filePages>[0], state, null).blocks
    assert.deepEqual(tables(printed), [chart, rows], `${title}, printed`)
    assert.deepEqual(printed.flatMap(b => (b.type === 'table' ? [b.cells.map(row => row.map(runs => runs.map(run => run.text).join('')))] : [])), [chart, rows], `${title}, drawn cells`)
    assert.deepEqual(tables(documentContent(doc, state).blocks), [chart, rows], `${title}, Word`)
    assert.deepEqual(doc, before)
  }
})
