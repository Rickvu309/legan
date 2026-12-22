import { useArgs } from 'storybook/preview-api'
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { Collection, type CollectionProps } from './Collection.tsx'
import { Frame } from '../Frame/Frame.tsx'
import { IssueRow } from '../../layout/IssueRow/IssueRow.tsx'
import { EmptyState } from '../../components/feedback/EmptyState/EmptyState.tsx'
import { GroupHead } from '../../layout/List/GroupHead.tsx'
import { Collapse } from '../../components/disclosure/Collapse/Collapse.tsx'
import { SelectionBar } from '../../overlays/SelectionBar/SelectionBar.tsx'

const rows = [
  { id: 'ADV-1', title: 'Draft the client tax alert', status: 'in-review', priority: 'high' },
  { id: 'ADV-2', title: 'Confirm the review date', status: 'todo', priority: 'none' },
]

interface CollectionStoryArgs extends CollectionProps {
  onChange: (value: string) => void
}

const meta = {
  title: 'Templates/Collection',
  component: Collection,
  args: {
    title: 'Issues', value: 'assigned', onChange: fn(), loading: false,
    tabs: [{ id: 'assigned', label: 'Assigned' }, { id: 'created', label: 'Created' }],
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'A Panel with linked Tabs and a scrolling results area. Pass rows, cards, a table or an EmptyState as children. Only the page knows which data to fetch.' } } },
  argTypes: {
    create: { control: false, description: 'Header action with a label and onClick. Collapses to a plus button in a narrow panel.', table: { type: { summary: '{ label: string, onClick: () => void }' } } },
    value: { control: 'select', options: ['assigned', 'created'], description: 'Selected tab id.' },
    onChange: { description: 'Receives the next tab id.' },
    loading: { description: 'Preserve the toolbar while showing placeholder rows.' },
    filters: { control: false, description: 'Optional active filters above results.' },
    footer: { control: false, description: 'Bulk actions or results summary below the list.' },
    inspector: { control: false, description: 'Details or insights beside the results.' },
    contained: { description: 'Set when the child owns scrolling, as on a board.' },
  },
  decorators: [Story => <Frame style={{ height: 360, paddingLeft: 'var(--panel-gutter)' }}><Story /></Frame>],
  render: function Example(args) {
    const [, updateArgs] = useArgs<CollectionStoryArgs>()
    return <AssignedIssues args={args} updateArgs={updateArgs} />
  },
} satisfies Meta<CollectionStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

interface AssignedIssuesProps {
  args: CollectionStoryArgs
  updateArgs: (next: Partial<CollectionStoryArgs>) => void
}

function AssignedIssues({ args, updateArgs }: AssignedIssuesProps) {
  const [open, setOpen] = useState(true)
  const [selected, setSelected] = useState<string[]>([])
  const change = (next: string) => { updateArgs({ value: next }); setSelected([]); args.onChange(next) }
  return (
    <Collection {...args} onChange={change}
      footer={<SelectionBar count={selected.length} inline onClear={() => setSelected([])} />}>
      {args.value === 'assigned' ? <>
        <GroupHead label="Due this week" count={rows.length} open={open} onToggle={() => setOpen(!open)} />
        <Collapse open={open}>
          {rows.map(row => <IssueRow key={row.id} {...row} selected={selected.includes(row.id)}
            onSelect={on => setSelected(ids => on ? [...ids, row.id] : ids.filter(id => id !== row.id))} />)}
        </Collapse>
      </> : <EmptyState title="No created issues" text="Issues you create will appear here." />}
    </Collection>
  )
}

export const Playground: Story = {}
export const Loading: Story = { args: { loading: true } }
export const Empty: Story = { args: { value: 'created' } }
export const Navigate: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('checkbox', { name: 'Select ADV-1' }))
    await waitFor(() => expect(c.getByText('1 selected')).toBeVisible())
    await userEvent.click(c.getByRole('tab', { name: 'Assigned' }))
    await userEvent.keyboard('{ArrowRight}')
    await waitFor(() => expect(c.getByRole('tabpanel', { name: 'Created' })).toBeVisible())
    await expect(c.getByRole('heading', { name: 'No created issues' })).toBeVisible()
    await expect(c.queryByRole('toolbar', { name: 'Bulk actions' })).toBeNull()
  },
}
