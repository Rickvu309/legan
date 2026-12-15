import { useArgs } from 'storybook/preview-api'
import { useState } from 'react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { Collection } from './Collection.jsx'
import { Frame } from '../Frame/Frame.jsx'
import { IssueRow } from '../../layout/IssueRow/IssueRow.jsx'
import { EmptyState } from '../../components/feedback/EmptyState/EmptyState.jsx'
import { GroupHead } from '../../layout/List/GroupHead.jsx'
import { Collapse } from '../../components/disclosure/Collapse/Collapse.jsx'
import { SelectionBar } from '../../overlays/SelectionBar/SelectionBar.jsx'

const rows = [
  { id: 'MKT-1', title: 'Draft the Q1 launch email', status: 'in-review', priority: 'high' },
  { id: 'MKT-2', title: 'Confirm the review date', status: 'todo', priority: 'none' },
]

export default {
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
    const [, updateArgs] = useArgs()
    return <AssignedIssues args={args} updateArgs={updateArgs} />
  },
}

function AssignedIssues({ args, updateArgs }) {
  const [open, setOpen] = useState(true)
  const [selected, setSelected] = useState([])
  const change = next => { updateArgs({ value: next }); setSelected([]); args.onChange(next) }
  return (
    <Collection {...args} onChange={change}
      footer={<SelectionBar count={selected.length} inline onClear={() => setSelected([])} />}>
      {args.value === 'assigned' ? <>
        <GroupHead label="Due this week" count={rows.length} open={open} onToggle={() => setOpen(!open)} />
        <Collapse open={open}>
          {rows.map(row => <IssueRow key={row.id} {...row} selected={selected.includes(row.id)}
            onSelect={on => setSelected(ids => on ? [...ids, row.id] : ids.filter(id => id !== row.id))} />)}
        </Collapse>
      </> : <EmptyState icon="issues" title="No created issues" text="Issues you create will appear here." />}
    </Collection>
  )
}

export const Playground = {}
export const Loading = { args: { loading: true } }
export const Empty = { args: { value: 'created' } }
export const Navigate = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('checkbox', { name: 'Select MKT-1' }))
    await waitFor(() => expect(c.getByText('1 selected')).toBeVisible())
    await userEvent.click(c.getByRole('tab', { name: 'Assigned' }))
    await userEvent.keyboard('{ArrowRight}')
    await waitFor(() => expect(c.getByRole('tabpanel', { name: 'Created' })).toBeVisible())
    await expect(c.getByRole('heading', { name: 'No created issues' })).toBeVisible()
    await expect(c.queryByRole('toolbar', { name: 'Bulk actions' })).toBeNull()
  },
}
