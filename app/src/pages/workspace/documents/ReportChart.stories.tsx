import { useState, type ComponentProps } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { Block, TableBlock } from '../../../../../shared/index.ts'
import { Button } from '../../../design-system/index.ts'
import { getState, reset, update } from '../../../lib/store.ts'
import { pageParameters } from '../../StoryPage.tsx'
import { documentLanguage } from './documentLanguage.ts'
import { DocumentSurface } from './index.ts'
import { Editor } from './Editor.tsx'

const saved = fn<(blocks: Block[]) => void>()
const intro: Block = { id: 'a', type: 'p', text: 'Net margin fell in the second quarter and has recovered since.' }
const ROWS = [['', 'Net margin (%)', 'Plan (%)', 'Last year (%)'], ['Q1', '-2.75', '0', '1.5'], ['Q2', '', '3', '-1'], ['Q3', '4.5', '5', '2'], ['Q4', '7.25', '6', '']]
const chart = (chartKind: TableBlock['chartKind'], rows = ROWS): Block[] => [intro, { id: 'c', type: 'table', chartKind, rows }]

const meta = {
  title: 'Pages/Report chart',
  id: 'pages-report-chart',
  tags: ['!autodocs'],
  component: Editor,
  parameters: pageParameters,
  args: { initial: chart('column'), onChange: saved },
  render: args => <div style={{ width: 'min(640px, 100vw)', padding: 24 }}><Editor {...args} /></div>,
  beforeEach: () => { reset(); saved.mockClear() },
} satisfies Meta<typeof Editor>

export default meta

type Story = StoryObj<typeof meta>

const rowsSaved = () => (saved.mock.lastCall![0][1] as TableBlock).rows

export const Columns: Story = {
  name: 'Report chart, columns below and above zero',
  play: async ({ canvasElement }) => {
    const table = within(canvasElement).getByRole('table', { name: 'Chart data' })
    await expect(within(table).getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Net margin (%)', 'Plan (%)', 'Last year (%)'])
    const bars = [...canvasElement.querySelectorAll<SVGRectElement>('.rc-bar')]
    await expect(bars).toHaveLength(10)
    const zero = Number(canvasElement.querySelector('.rc-zero')!.getAttribute('y1'))
    const [below, above] = [bars[0]!, bars[1]!].map(bar => Number(bar.getAttribute('y')))
    await expect(below).toBeCloseTo(zero)
    await expect(above).toBeLessThan(zero)
  },
}

export const Bars: Story = { name: 'Report chart, bars', args: { initial: chart('bar') } }

export const Lines: Story = {
  name: 'Report chart, lines with a gap',
  args: { initial: chart('line') },
  play: async ({ canvasElement }) => {
    const [net, plan] = [...canvasElement.querySelectorAll('.rc-line')].map(line => line.getAttribute('d')!)
    await expect(net!.match(/M/g)).toHaveLength(2)
    await expect(plan!.match(/M/g)).toHaveLength(1)
    await expect(canvasElement.querySelector('.rc-dots')!.getAttribute('d')!.match(/M/g)).toHaveLength(1)
  },
}

export const Numbers: Story = {
  name: 'Report chart, numbers can be changed',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const field = canvas.getByRole('textbox', { name: 'Q1, Net margin (%)' })
    await expect(field).toHaveValue('-2.75')
    await expect(getComputedStyle(field).boxShadow).toBe('none')
    await expect(getComputedStyle(field).fontSize).toBe(getComputedStyle(canvas.getByRole('rowheader', { name: 'Q1' })).fontSize)
    await expect(canvas.getByRole('textbox', { name: 'Q2, Net margin (%)' })).toHaveAttribute('placeholder', '–')
    await userEvent.clear(field)
    await expect(rowsSaved()[1]).toEqual(['Q1', '', '0', '1.5'])
    const before = saved.mock.calls.length
    await userEvent.type(field, 'abc')
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await userEvent.tab()
    await expect(field).toHaveValue('abc')
    await waitFor(() => expect(getComputedStyle(field).boxShadow).not.toBe('none'))
    await expect(saved.mock.calls).toHaveLength(before)
    await userEvent.clear(field)
    await userEvent.type(field, '1,250.50{Enter}')
    await expect(canvas.getByRole('textbox', { name: 'Q2, Net margin (%)' })).toHaveFocus()
    await expect(field).toHaveValue('1250.5')
    await expect(rowsSaved()).toEqual([ROWS[0], ['Q1', '1250.5', '0', '1.5'], ...ROWS.slice(2)])
    await expect(saved.mock.lastCall![0][1]).toMatchObject({ id: 'c', chartKind: 'column' })
    for (const [blocks] of saved.mock.calls) await expect(JSON.stringify(blocks)).not.toContain('abc')
    await expect(canvas.queryByRole('button', { name: 'Add row' })).toBeNull()
  },
}

export const InvalidValue: Story = {
  name: 'Report chart, invalid values',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const field = canvas.getByRole('textbox', { name: 'Q2, Net margin (%)' })
    const other = canvas.getByRole('textbox', { name: 'Q4, Last year (%)' })
    await userEvent.type(field, 'abc')
    await expect(canvas.getByRole('alert')).toHaveTextContent('Every value needs to be a number, or empty.')
    await userEvent.clear(field)
    await expect(canvas.queryByRole('alert')).toBeNull()
    await userEvent.type(field, '12')
    await expect(canvas.queryByRole('alert')).toBeNull()
    await userEvent.clear(field)
    await userEvent.type(field, '12.5.1')
    await expect(canvas.getByRole('alert')).toBeVisible()
    await userEvent.type(other, 'abc')
    await expect(canvas.getByRole('alert')).toBeVisible()
    await userEvent.clear(other)
    await expect(canvas.getByRole('alert')).toBeVisible()
  },
}

type Controls = Parameters<NonNullable<ComponentProps<typeof Editor>['controls']>>[0]
function WithUndo(props: ComponentProps<typeof Editor>) {
  const [controls, setControls] = useState<Controls>(null)
  return (
    <div style={{ width: 'min(640px, 100vw)', padding: 24 }}>
      <Button disabled={!controls?.view.canUndo} onClick={() => controls?.run.undo()}>Undo</Button>
      <Editor {...props} controls={setControls} />
    </div>
  )
}

export const Undone: Story = {
  name: 'Report chart, undo brings a number back over text that is not a number',
  render: args => <WithUndo {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const field = canvas.getByRole('textbox', { name: 'Q1, Net margin (%)' })
    const undo = canvas.getByRole('button', { name: 'Undo' })
    await userEvent.clear(field)
    await userEvent.type(field, '12x')
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    for (let step = 0; step < 4 && !undo.hasAttribute('disabled'); step++) await userEvent.click(undo)
    await expect(undo).toBeDisabled()
    await expect(field).toHaveValue('-2.75')
    await expect(field).not.toHaveAttribute('aria-invalid')
  },
}

export const Reading: Story = {
  name: 'Report chart, for a reader',
  args: { readOnly: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(within(canvas.getByRole('table', { name: 'Chart data' })).queryAllByRole('textbox')).toHaveLength(0)
    await expect(canvas.getByRole('row', { name: 'Q1 -2.75 0 1.5' })).toBeVisible()
    await expect(canvas.getByRole('row', { name: 'Q2 – 3 -1' })).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Remove chart' })).toBeNull()
  },
}

export const Unnamed: Story = {
  name: 'Report chart, one series without a name',
  args: { initial: chart('bar', [['', ''], ['North', '12'], ['South', '-4']]) },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('textbox', { name: 'South, Value' })).toHaveValue('-4')
    await expect(canvasElement.querySelector('.rc-legend')).toBeNull()
  },
}

const long = Array.from({ length: 40 }, (_, i) => [`Khu vực kinh doanh số ${i + 1}`, String((i % 7) * 1_250_000 - 2_500_000), i % 9 ? String(i * 200_000) : '', '0', '125000.5', '-400000', '900000'])
export const Many: Story = {
  name: 'Report chart, many long names and large numbers',
  args: { initial: chart('column', [['', 'Doanh thu thuần từ hoạt động kinh doanh', 'Kế hoạch', 'Cùng kỳ', 'Chi phí', 'Hoàn nhập', 'Khác'], ...long]) },
}

export const Narrow: Story = {
  name: 'Report chart, narrow',
  args: { initial: [...chart('column'), { id: 'd', type: 'table', chartKind: 'bar', rows: ROWS }] },
  render: args => <div style={{ width: 320, padding: 16 }}><Editor {...args} /></div>,
  play: async ({ canvasElement }) => {
    for (const plot of canvasElement.querySelectorAll<HTMLElement>('.rc-plot')) await expect(plot.scrollWidth).toBeLessThanOrEqual(plot.clientWidth + 1)
  },
}

const REPORT = 'chart-report'
const vietnamese: Block[] = [
  { id: 'a', type: 'p', text: 'Biên lợi nhuận giảm trong quý hai và đã phục hồi kể từ đó.' },
  { id: 'c', type: 'table', chartKind: 'column', rows: [['', 'Biên lợi nhuận (%)', 'Kế hoạch (%)'], ['Quý I', '-2.75', '0'], ['Quý II', '', '3'], ['Quý III', '1250.5', '5']] },
]
const little: Block[] = [{ id: 'a', type: 'p', text: 'EBITDA' }, { id: 'c', type: 'table', chartKind: 'column', rows: [['', 'Net margin (%)'], ['Q1', '-2.75'], ['Q2', '4.5']] }]

function Report({ body, first }: { body: Block[]; first: 'reading' | 'layout' }) {
  const [view, setView] = useState<string>(first)
  useState(() => {
    const me = getState().session.me
    update(s => ({ documents: [{ id: REPORT, title: 'Báo cáo biên lợi nhuận', owner: me, pinned: false, body, team: 'mkt', visibility: 'Advisory', revision: 1, revisions: [{ n: 1, who: me, date: 'Jan 15, 2027', body }], updated: 'Jan 15', group: 'week', touched: Date.now() }, ...s.documents] }))
  })
  return <div style={{ display: 'flex', width: 'min(720px, 100vw)', height: 640, background: 'var(--panel)' }}><DocumentSurface id={REPORT} view={view} onViewChange={setView} history={false} onHistoryChange={() => {}} onAskLegan={() => {}} onOpenPage={() => {}} /></div>
}

export const Layout: Story = {
  name: 'Report chart, a Vietnamese report in Layout',
  render: () => <Report body={vietnamese} first="layout" />,
  play: async ({ canvasElement }) => {
    const first = await within(canvasElement).findByRole('region', { name: /^Page 1 of/ })
    await expect(within(first).getByRole('cell', { name: '-2,75' })).toBeVisible()
    await expect(within(first).getByRole('cell', { name: '1250,5' })).toBeVisible()
  },
}

export const SameLanguage: Story = {
  name: 'Report chart, the editor and Layout write its numbers in the same language',
  render: () => <Report body={little} first="reading" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(documentLanguage({ body: little }), 'the text alone is not Vietnamese').toBe('en')
    await expect(await canvas.findByRole('textbox', { name: 'Q1, Net margin (%)' })).toHaveValue('-2,75')
    await userEvent.click(canvas.getByRole('radio', { name: 'Layout' }))
    const first = await canvas.findByRole('region', { name: /^Page 1 of/ })
    await expect(within(first).getByRole('cell', { name: '-2,75' })).toBeVisible()
  },
}
