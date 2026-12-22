import { useState, type MouseEventHandler } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, within } from 'storybook/test'
import { Button, Inline, Popover, Stack, StatusIcon, Text, statusLabel, usePopover } from '../../../index.ts'
import { RelationChip, RELATION_TYPES, type RelationChipProps, type RelationProgress, type RelationType } from './RelationChip.tsx'

interface StoryIssue {
  type: RelationType
  issueId: string
  title: string
  status: string
  progress?: RelationProgress
}

type IssueHandler = ((issueId: string) => void) & MouseEventHandler<HTMLButtonElement>

interface LinkedIssueProps extends Omit<RelationChipProps, 'status' | 'onClick' | 'onRemove'> {
  status: string
  onClick: IssueHandler
  onRemove?: IssueHandler
}

const issues = [
  { type: 'parent', issueId: 'ADV-1', title: 'Prepare the client tax alert', status: 'in-progress', progress: { done: 1, total: 3 } },
  { type: 'blocks', issueId: 'ADV-18', title: 'Schedule the announcement', status: 'todo' },
  { type: 'blocked-by', issueId: 'ADV-17', title: 'Approve the pricing copy', status: 'in-progress' },
  { type: 'related', issueId: 'ADV-12', title: 'Audit email templates', status: 'in-review' },
  { type: 'duplicate', issueId: 'ADV-9', title: 'Draft the launch email', status: 'canceled' },
] as const satisfies readonly StoryIssue[]

function LinkedIssue({ onClick, onRemove, ...issue }: LinkedIssueProps) {
  const preview = usePopover<HTMLButtonElement>()
  const [linked, setLinked] = useState(true)
  const { status } = issue
  if (!linked) return <Button icon="link" onClick={() => setLinked(true)}>Restore relation</Button>
  return <>
    <RelationChip {...issue} ref={preview.ref} aria-haspopup="dialog" aria-expanded={preview.open}
      onClick={() => { preview.toggle(); onClick(issue.issueId) }}
      onRemove={onRemove && (() => { preview.close(); setLinked(false); onRemove(issue.issueId) })} />
    {preview.open && <Popover anchor={preview.anchor} width={268} label={issue.issueId} onClose={preview.close}>
      <Stack padding={3} gap={1}>
        <Text tone="muted" size="xs">{issue.issueId}</Text>
        <Text weight="medium" tone="heading">{issue.title}</Text>
        <Inline gap={1.5}><StatusIcon status={status} /><Text tone="muted">{statusLabel(status)}</Text></Inline>
      </Stack>
    </Popover>}
  </>
}

const meta = {
  title: 'Molecules/Data display/Relation chip',
  id: 'components-data-display-relationchip',
  component: RelationChip,
  args: { ...issues[0], onClick: fn() },
  render: args => <LinkedIssue {...args} />,
  argTypes: {
    type: { description: 'How the linked issue relates to this one', control: 'select', options: Object.keys(RELATION_TYPES) },
    issueId: { description: 'Identifier of the linked issue', control: 'text' },
    title: { description: 'Title of the linked issue', control: 'text' },
    status: { description: 'Status of the linked issue, shown before its id', control: 'select', options: ['triage', 'backlog', 'todo', 'in-progress', 'in-review', 'done', 'canceled'] },
    progress: { description: 'Completed and total sub-issues', control: 'object' },
    onClick: { description: 'Opens the linked issue' },
    onRemove: { description: 'Shows a remove button that unlinks the relation' },
    className: { table: { disable: true } },
  },
} satisfies Meta<LinkedIssueProps>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const AllRelations: Story = {
  render: ({ onClick }) => (
    <Stack align="start" gap={1} style={{ width: 'min(440px, 100%)' }}>
      {issues.map(issue => <LinkedIssue key={issue.issueId} {...issue} onClick={onClick} />)}
    </Stack>
  ),
}

export const Removable: Story = {
  args: { ...issues[2], progress: undefined, onRemove: fn() },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const trigger = c.getByRole('button', { name: 'ADV-17 Approve the pricing copy', description: 'Blocked by' })
    await userEvent.click(trigger)
    await expect(args.onClick).toHaveBeenCalledWith('ADV-17')
    await expect(await screen.findByRole('dialog', { name: 'ADV-17' })).toHaveTextContent('In Progress')
    await userEvent.keyboard('{Escape}')
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(c.getByRole('button', { name: 'Remove relation Blocked by ADV-17' }))
    await expect(args.onRemove).toHaveBeenCalledWith('ADV-17')
    await userEvent.click(c.getByRole('button', { name: 'Restore relation' }))
    await expect(c.getByText('ADV-17')).toBeVisible()
  },
}
