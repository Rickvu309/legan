import type { Meta, StoryObj } from '@storybook/react-vite'
import { useArgs } from 'storybook/preview-api'
import { useState } from 'react'
import { expect, waitFor, fn, screen, userEvent, within } from 'storybook/test'
import { IssueRow, type IssueRowProps, type IssueRowProperty } from './IssueRow.tsx'
import { FormDialog } from '../../templates/FormDialog/FormDialog.tsx'
import { Input } from '../../components/forms/Input/Input.tsx'
import { Field } from '../../components/forms/Field/Field.tsx'
import { Menu } from '../../overlays/Menu/Menu.tsx'
import { STATUSES, StatusIcon } from '../../components/data-display/Status/Status.tsx'
import { PRIORITIES, PriorityIcon } from '../../components/data-display/Priority/Priority.tsx'

interface IssueRowStoryArgs extends IssueRowProps {
  title: string
  onOpen: () => void
  onSelect: (selected: boolean) => void
  onProperty: (key: IssueRowProperty, anchor: HTMLButtonElement) => void
}

interface PropertyMenu {
  key: IssueRowProperty
  anchor: HTMLButtonElement
}

const meta = {
  title: 'Organisms/Layout/Issue row',
  component: IssueRow,
  parameters: { docs: { description: { component: 'Use an issue row when a record has an identifier and editable properties. Omit a property to hide it. Select the checkbox to work on several issues and activate the title to open one.' } } },
  args: {
    id: 'ADV-1', title: 'Draft the client tax alert', priority: 'high', status: 'in-review',
    progress: { done: 1, total: 3 }, draft: true, selected: false, onSelect: fn(), onOpen: fn(), onProperty: fn(),
  },
  argTypes: {
    priority: { control: 'select', options: PRIORITIES.map(p => p.id) },
    status: { control: 'select', options: STATUSES.map(s => s.id) },
    progress: { control: false, table: { type: { summary: '{ done, total }' } } },
    due: { control: false, table: { type: { summary: 'string' } } },
    onProperty: { description: 'Receives the property key and the button to anchor its Menu.' },
    assignee: { control: false, table: { type: { summary: 'Person | string | null' } }, description: 'Omit to hide. Pass null for unassigned.' },
    labels: { control: false, table: { type: { summary: '{ name, color }[]' } } },
  },
  decorators: [Story => <div style={{ width: 'min(820px, 100%)' }}><Story /></div>],
  render: function Example(args) {
    const [, updateArgs] = useArgs<IssueRowStoryArgs>()
    return <EditableIssue args={args} updateArgs={updateArgs} />
  },
} satisfies Meta<IssueRowStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

interface EditableIssueProps {
  args: IssueRowStoryArgs
  updateArgs: (next: Partial<IssueRowStoryArgs>) => void
}

function EditableIssue({ args, updateArgs }: EditableIssueProps) {
  const [menu, setMenu] = useState<PropertyMenu | null>(null)
  const [title, edit] = useState<string | null>(null)
  const options = menu?.key === 'status' ? STATUSES : PRIORITIES
  const close = () => edit(null)
  return <>
    <IssueRow {...args}
      onOpen={() => { args.onOpen(); edit(args.title) }}
      onSelect={next => { updateArgs({ selected: next }); args.onSelect(next) }}
      onProperty={(key, anchor) => { setMenu({ key, anchor }); args.onProperty(key, anchor) }} />
    {title !== null && (
      <FormDialog title={'Edit ' + args.id} submitLabel="Save" onClose={close} disabled={!title.trim()}
        onSubmit={() => { updateArgs({ title: title.trim() }); close() }}>
        <Field label="Title" required>
          <Input value={title} onChange={event => edit(event.target.value)} />
        </Field>
      </FormDialog>
    )}
    {menu && <Menu anchor={menu.anchor} onClose={() => setMenu(null)} items={options.map(item => ({
      ...item, radio: true, checked: item.id === args[menu.key],
      iconNode: menu.key === 'status' ? <StatusIcon status={item.id} /> : <PriorityIcon priority={item.id} />,
      onSelect: () => updateArgs({ [menu.key]: item.id }),
    }))} />}
  </>
}

export const Playground: Story = {}
export const WideIdentifier: Story = {
  args: { id: 'GROWTH-126', title: 'Review the campaign report', progress: null, draft: false },
  play: async ({ canvasElement, args }) => {
    await document.fonts.ready
    const key = within(canvasElement).getByText(args.id)
    await expect(key.scrollWidth).toBeLessThanOrEqual(key.clientWidth)
    await expect(getComputedStyle(key).fontFeatureSettings).toContain('tnum')
  },
}
export const Selected: Story = { args: { selected: true } }
export const SharedIdColumn: Story = {
  render: () => {
    const rows: [string, string, string][] = [['ADV-1', 'Draft the client tax alert', 'in-review'], ['ADV-82', 'Review the client FAQ', 'in-progress'], ['CL-104', 'Send the meeting summary', 'todo']]
    return (
      <div role="list" aria-label="Issues" style={IssueRow.keyColumn(rows.map(r => r[0]))}>
        {rows.map(([id, title, status]) => <IssueRow key={id} role="listitem" id={id} title={title} status={status} priority="none" onProperty={fn()} />)}
      </div>
    )
  },
  play: async ({ canvasElement }) => {
    await document.fonts.ready
    const c = within(canvasElement)
    const statuses = c.getAllByRole('button', { name: /^Status/ }).map(b => b.getBoundingClientRect().x)
    await expect(new Set(statuses).size).toBe(1)
  },
}
export const Narrow: Story = {
  decorators: [Story => <div style={{ width: '100%', maxWidth: 660 }}><Story /></div>],
  render: () => {
    const labels = [{ name: 'Email', color: 'var(--email)' }, { name: 'Launch', color: 'var(--pending)' }, { name: 'Review', color: 'var(--review)' }]
    return (
      <div role="list" aria-label="Issues" style={IssueRow.keyColumn(['ADV-1', 'ADV-92'])}>
        <IssueRow role="listitem" id="ADV-1" title="Draft the client tax alert for every audience" priority="high" status="in-review"
          progress={{ done: 1, total: 3 }} labels={labels} assignee="mv" due="Jan 15" onProperty={fn()} />
        <IssueRow role="listitem" depth={1} last id="ADV-92" title="Confirm the 248 recipients" priority="medium" status="todo"
          labels={labels.slice(0, 1)} assignee="mv" due="Jan 14" onProperty={fn()} />
      </div>
    )
  },
  play: async ({ canvasElement }) => {
    await document.fonts.ready
    for (const item of within(canvasElement).getAllByRole('listitem')) {
      const row = within(item)
      await expect(row.getByRole('button', { name: /^Labels/ })).toBeVisible()
      await expect(row.getByRole('button', { name: /^Priority/ })).toBeVisible()
      await expect(row.getByRole('button', { name: /^Due date/ }).getBoundingClientRect().right).toBeLessThanOrEqual(item.getBoundingClientRect().right)
    }
  },
}
export const SubIssue: Story = { args: { depth: 1, last: true, id: 'ADV-92', title: 'Confirm the recipients', status: 'todo', progress: null, draft: false } }
export const FadedParent: Story = {
  render: () => (
    <div role="list" aria-label="In Progress" style={IssueRow.keyColumn(['ADV-1', 'ADV-92'])}>
      <IssueRow role="listitem" faded id="ADV-1" title="Draft the client tax alert" priority="high" status="in-review" onSelect={fn()} onOpen={fn()} />
      <IssueRow role="listitem" depth={1} last id="ADV-92" title="Confirm the 248 recipients" priority="medium" status="in-progress" onSelect={fn()} onOpen={fn()} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.queryByRole('checkbox', { name: 'Select ADV-1' })).toBeNull()
    await expect(c.getByRole('checkbox', { name: 'Select ADV-92' })).toBeInTheDocument()
  },
}
export const WithParent: Story = {
  decorators: [Story => <div style={{ width: '100%', maxWidth: 520 }}><Story /></div>],
  args: { id: 'ADV-93', title: 'Get final approval', parentTitle: 'Draft the client tax alert for every audience', status: 'todo', progress: null, draft: false },
  play: async ({ canvasElement }) => {
    await document.fonts.ready
    const title = within(canvasElement).getByText('Get final approval')
    await expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth)
  },
}
export const ReadOnly: Story = {
  render: args => <IssueRow {...args} onSelect={undefined} onProperty={undefined} onOpen={undefined}
    assignee="mv" due="Jan 15" labels={[{ name: 'Email', color: 'var(--email)' }]} />,
}
export const ChangeStatus: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const status = await c.findByRole('button', { name: 'Status' })
    await userEvent.click(status)
    await userEvent.click(await within(document.body).findByText('Done'))
    await waitFor(() => expect(status).toHaveAccessibleDescription('Done'))
    await expect(args.onOpen).not.toHaveBeenCalled()
    await waitFor(() => expect(c.getByRole('checkbox')).not.toBeChecked())
    await userEvent.click(c.getByRole('button', { name: args.title }))
    const field = await screen.findByRole('textbox', { name: 'Title' })
    await userEvent.clear(field)
    await userEvent.type(field, 'Review the Q1 brief{Enter}')
    await expect(await c.findByRole('button', { name: 'Review the Q1 brief' })).toBeVisible()
    await expect(status).toHaveAccessibleDescription('Done')
  },
}

const ANY_LENGTH: [string, string][] = [['ADV-1', 'Draft the client tax alert'], ['ADV-123', 'Review the client FAQ'], ['ADV-1000', 'Check launch region 1'], ['ADV-12345', 'Send the meeting summary']]
const titleGaps = async (titles: HTMLElement[]) => {
  const lefts = titles.map(t => t.getBoundingClientRect().left)
  for (const [i, title] of titles.entries()) {
    const key = within(title.closest<HTMLElement>('[role=listitem], [role=menuitemradio]')!).getByText(ANY_LENGTH[i]![0])
    await expect(key).toBeVisible()
    await expect(key.getBoundingClientRect().width).toBeGreaterThan(0)
    await expect(lefts[i]! - key.getBoundingClientRect().right).toBeGreaterThanOrEqual(8)
  }
  await expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThan(0.5)
}

export const IdsOfAnyLength: Story = {
  parameters: { controls: { disable: true } },
  render: () => {
    const column = IssueRow.keyColumn(ANY_LENGTH.map(r => r[0]))
    return (
      <div style={{ display: 'grid', gap: 24, justifyItems: 'start', width: '100%', maxWidth: 640 }}>
        <div role="list" aria-label="Issues" style={{ ...column, justifySelf: 'stretch' }}>
          {ANY_LENGTH.map(([id, title]) => <IssueRow key={id} role="listitem" id={id} title={title} status="todo" />)}
        </div>
        <Menu inline label="Issue" width={300} onClose={fn()} items={ANY_LENGTH.map(([id, title]) => ({
          id, radio: true, iconNode: <StatusIcon status="todo" />,
          checked: id === 'ADV-1', label: <><IssueRow.Key id={id} column={column} /><span>{title}</span></>,
        }))} />
      </div>
    )
  },
  play: async ({ canvasElement }) => {
    await document.fonts.ready
    const c = within(canvasElement)
    const list = within(c.getByRole('list', { name: 'Issues' }))
    await titleGaps(ANY_LENGTH.map(([, title]) => list.getByText(title)))
    const menu = within(c.getByRole('menu', { name: 'Issue' }))
    await titleGaps(ANY_LENGTH.map(([, title]) => menu.getByText(title)))
  },
}
