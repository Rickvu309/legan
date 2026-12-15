import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { RelationChip, RELATION_TYPES } from './RelationChip.jsx'

const Stack = ({ children }) => <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4, maxWidth: 520 }}>{children}</div>

export default {
  title: 'Molecules/Data display/Relation chip',
  id: 'components-data-display-relationchip',
  component: RelationChip,
  args: { type: 'parent', issueId: 'AIR-82', title: 'Asks what can be done with this', progress: { done: 0, total: 3 }, onClick: fn() },
  argTypes: {
    type: { description: 'How the linked issue relates to this one', control: 'select', options: Object.keys(RELATION_TYPES) },
    issueId: { description: 'Identifier of the linked issue', control: 'text' },
    title: { description: 'Title of the linked issue', control: 'text' },
    progress: { description: 'Sub-issue progress of the parent: { done, total }', control: 'object' },
    onClick: { description: 'Opens the linked issue' },
    onRemove: { description: 'Shows a remove button that unlinks the relation' },
    className: { table: { disable: true } },
  },
}

export const Playground = {}

export const AllRelations = {
  render: () => (
    <Stack>
      <RelationChip type="parent" issueId="AIR-82" title="Asks what can be done with this" progress={{ done: 0, total: 3 }} onClick={fn()} />
      <RelationChip type="blocks" issueId="AIR-91" title="Ship onboarding checklist" onClick={fn()} />
      <RelationChip type="blocked-by" issueId="AIR-77" title="Approve pricing copy" onClick={fn()} />
      <RelationChip type="related" issueId="AIR-64" title="Audit email templates" onClick={fn()} />
      <RelationChip type="duplicate" issueId="AIR-58" title="Test demo" />
    </Stack>
  ),
}

export const Removable = {
  args: { type: 'blocked-by', issueId: 'AIR-77', title: 'Approve pricing copy', progress: undefined, onRemove: fn() },
  render: function Render(args) {
    const [linked, setLinked] = useState(true)
    return linked
      ? <RelationChip {...args} onRemove={() => { setLinked(false); args.onRemove() }} />
      : <span style={{ fontSize: 13, color: 'var(--caption)' }}>No relations</span>
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Blocked by AIR-77 Approve pricing copy' }))
    await expect(args.onClick).toHaveBeenCalled()
    await userEvent.click(c.getByRole('button', { name: 'Remove relation Blocked by AIR-77' }))
    await expect(args.onRemove).toHaveBeenCalled()
    await expect(c.getByText('No relations')).toBeInTheDocument()
  },
}
