import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block, SlideTable } from '../../../../../shared/index.ts'
import { drive, emptyWorkspace, items } from '../../../lib/testing/drivePage.ts'
import type { Table } from './richText.ts'
import { cellId } from './tableCells.ts'

Object.assign(globalThis, { getSelection: () => null })
const { Editor } = await import('./Editor.tsx')
const { cellPaste, tableActions } = await import('./tableActions.ts')

const HEADINGS = ['Item', 'Cost'], BEANS = ['Beans', '800'], CUPS = ['Cups', '10']
const FROM_A_SHEET = 'Rent\t3000\tMarch\r\nPower\t120\tApril\r\n'

function pasteOf(text: string) {
  const event = { stopped: false, preventDefault() { event.stopped = true }, clipboardData: { files: [], getData: (type: string) => (type === 'text/plain' ? text : '') } }
  return event
}

function intoDocument(text: string, row: number, column: number) {
  emptyWorkspace()
  const table = { id: 'costs', type: 'table' as const, rows: [HEADINGS, BEANS, CUPS] }
  const saved: Block[][] = []
  const page = drive(Editor, { initial: [table], onChange: (blocks: Block[]) => { saved.push(blocks) } })
  type Paste = (event: ReturnType<typeof pasteOf>, cell: { id: string; type: 'cell'; text: string }) => void
  const { paste } = [...items(page.shown())].map(item => item.props?.['on'] as { paste: Paste } | undefined).find(on => on?.paste)!
  const event = pasteOf(text)
  paste(event, { id: cellId('costs', row, column), type: 'cell', text: table.rows[row]![column]! })
  page.shown()
  page.leave()
  return { stopped: event.stopped, rows: (saved.at(-1)?.[0] as Table | undefined)?.rows }
}

function intoSlide(text: string, row: number, column: number) {
  const saved: SlideTable[] = []
  const event = pasteOf(text)
  cellPaste(event as unknown as Parameters<typeof cellPaste>[0], tableActions({ columns: HEADINGS, rows: [BEANS, CUPS] }, next => { saved.push(next) }), row, column)
  return { stopped: event.stopped, table: saved.at(-1) }
}

test('cells from a sheet fill a table from the cursor, in a document as on a slide', () => {
  assert.deepEqual(intoDocument(FROM_A_SHEET, 2, 0), { stopped: true, rows: [['Item', 'Cost', ''], ['Beans', '800', ''], ['Rent', '3000', 'March'], ['Power', '120', 'April']] })
  assert.deepEqual(intoSlide(FROM_A_SHEET, 1, 0), { stopped: true, table: { columns: ['Item', 'Cost', ''], rows: [['Beans', '800', ''], ['Rent', '3000', 'March'], ['Power', '120', 'April']] } })
})

test('lines without tabs stay in one cell of a document, and go one under the other on a slide', () => {
  assert.deepEqual(intoDocument('Rent\nPower', 2, 0), { stopped: true, rows: [HEADINGS, BEANS, ['CupsRent\nPower', '10']] })
  assert.deepEqual(intoSlide('Rent\nPower', 1, 0), { stopped: true, table: { columns: HEADINGS, rows: [BEANS, ['Rent', '10'], ['Power', '']] } })
})

test('one word goes into its cell of a document, and is left to the text field on a slide', () => {
  assert.deepEqual(intoDocument(' and saucers', 2, 0), { stopped: true, rows: [HEADINGS, BEANS, ['Cups and saucers', '10']] })
  assert.deepEqual(intoSlide(' and saucers', 1, 0), { stopped: false, table: undefined })
})
