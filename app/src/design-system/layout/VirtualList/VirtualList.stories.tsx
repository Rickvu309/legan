import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { VirtualList } from './VirtualList.tsx'
import type { VirtualListProps } from './VirtualList.tsx'
import { IssueRow } from '../IssueRow/IssueRow.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'

interface Issue {
  id: string
  title: string
  status: string
}

interface IssuesArgs {
  count: number
  threshold?: number
  height?: number
}

interface VirtualListStoryArgs extends VirtualListProps<Issue>, IssuesArgs {}

const STATUSES = ['backlog', 'todo', 'in-progress', 'in-review', 'done']
const issues = (count: number) => Array.from({ length: count }, (_, i): Issue => ({ id: 'MKT-' + (i + 1), title: 'Review the vendor contract ' + (i + 1), status: STATUSES[i % 5]! }))
const issueKey = (issue: Issue) => issue.id

function Issues({ count, threshold, height = 360 }: IssuesArgs) {
  const [items] = useState(() => issues(count))
  const [active, setActive] = useState<string | null>(null)
  const jump = items[Math.floor(count * 0.9) - 1]?.id
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
      {jump && <Button onClick={() => setActive(jump)}>Focus {jump}</Button>}
      <div data-testid="scroller" style={{ height, overflow: 'auto' }}>
        <VirtualList role="list" aria-label="Issues" items={items} itemKey={issueKey} threshold={threshold} activeKey={active}
          renderItem={(issue, index, position) => (
            <IssueRow key={issue.id} role="listitem" {...position} id={issue.id} title={issue.title} status={issue.status} priority="none"
              focused={issue.id === active} onOpen={() => setActive(issue.id)} />
          )} />
      </div>
    </div>
  )
}

const meta = {
  title: 'Molecules/Layout/Virtual list',
  component: VirtualList,
  args: { count: 2000, threshold: 200 },
  argTypes: {
    count: { control: { type: 'number', min: 0, max: 20000 }, description: 'Rows in the story.', table: { category: 'Example', type: { summary: 'number' } } },
    items: { table: { type: { summary: 'unknown[]' } }, control: false, description: 'Every record in the list, in order.' },
    itemKey: { table: { type: { summary: '(item) => string' } }, control: false, description: 'Returns the React key of an item. activeKey and keep use the same keys.' },
    renderItem: { table: { type: { summary: '(item, index, position) => ReactNode' } }, control: false, description: 'Called as (item, index, position) for each rendered item. Spread position on the row: it holds aria-setsize and aria-posinset.' },
    itemHeight: { table: { type: { summary: 'number' } }, description: 'Row height in px used until the first row is measured. Rows must all have one height.' },
    threshold: { table: { type: { summary: 'number' } }, description: 'Lists longer than this render only the rows near the viewport. Shorter lists render every row, so find in page and print see them all.' },
    windowed: { table: { type: { summary: 'boolean' } }, control: 'boolean', description: 'Forces windowing on or off. A page with several lists passes its total, so every group follows one rule.' },
    activeKey: { table: { type: { summary: 'string' } }, control: false, description: 'The focused row. It always renders, and the list scrolls the nearest edge to it when it changes.' },
    keep: { table: { type: { summary: 'string[]' } }, control: false, description: 'Keys that always render, such as the row an open menu is anchored to.' },
    overscan: { table: { type: { summary: 'number' } }, description: 'Rows rendered beyond each edge of the viewport.' },
    as: { control: false, table: { type: { summary: 'string' } }, description: 'Element the list renders as.' },
    className: { table: { disable: true } },
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'A list of same-height rows that renders only the rows near the viewport of its scroll container once it is longer than threshold. Spacers keep the full scroll height, the focused row always renders and scrolls into view, and every row carries its position for assistive technology.' } } },
  decorators: [Story => <div style={{ padding: 'var(--space-4) 0', maxWidth: 900 }}><Story /></div>],
  render: args => <Issues {...args} />,
} satisfies Meta<VirtualListStoryArgs>

export default meta

type Story = StoryObj<IssuesArgs>

export const Playground: Story = {}

export const Windowed: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const scroller = c.getByTestId('scroller')
    await waitFor(() => expect(c.getAllByRole('listitem').length).toBeGreaterThan(0))
    await expect(c.getAllByRole('listitem').length).toBeLessThan(60)
    await expect(c.getAllByRole('listitem')[0]).toHaveAttribute('aria-setsize', '2000')
    scroller.scrollTop = scroller.scrollHeight
    const last = await c.findByText('Review the vendor contract 2000')
    await expect(last.closest('[role=listitem]')).toHaveAttribute('aria-posinset', '2000')
    await userEvent.click(c.getByRole('button', { name: 'Focus MKT-1800' }))
    await waitFor(() => {
      const row = c.getByText('Review the vendor contract 1800').closest('[role=listitem]')!
      const box = scroller.getBoundingClientRect(), rect = row.getBoundingClientRect()
      expect(rect.top).toBeGreaterThanOrEqual(box.top - 1)
      expect(rect.bottom).toBeLessThanOrEqual(box.bottom + 1)
    })
  },
}

export const ShortList: Story = {
  args: { count: 40 },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const rows = c.getAllByRole('listitem')
    await expect(rows).toHaveLength(40)
    await expect(rows[39]).toHaveAttribute('aria-posinset', '40')
  },
}
