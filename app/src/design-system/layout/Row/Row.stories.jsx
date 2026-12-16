import { useArgs } from 'storybook/preview-api'
import { useState } from 'react'
import { FormDialog, Field, Input } from '../../index.js'
import { expect, waitFor, fn, screen, userEvent, within } from 'storybook/test'
import { Row } from './Row.jsx'
import { Icon } from '../../icons/Icon.jsx'

export default {
  title: 'Molecules/Layout/Row',
  component: Row,
  parameters: { docs: { description: { component: 'A single list item with independent selection and opening. Supply a title, an optional link or action, and slots for metadata.' } } },
  args: { title: 'Q1 launch brief', selected: false, onSelect: fn(), onOpen: fn() },
  argTypes: {
    leading: { control: false, description: 'Identifier, glyph or priority before the flexible title.' },
    trailing: { control: false, description: 'Non-shrinking metadata and secondary actions.' },
    selected: { control: 'boolean', description: 'Selection belongs to the list. Opening an item does not change it.' },
    depth: { control: { type: 'range', min: 0, max: 4 }, description: 'Each level adds one indent and a connector.' },
    onSelect: { description: 'Receives (selected, event), including Shift for range selection.' },
    onOpen: { description: 'Receives the activation event. Use href instead for a native link.' },
  },
  decorators: [Story => <div style={{ width: 'min(560px, 100%)' }}><Story /></div>],
  render: function Example(args) {
    const [, updateArgs] = useArgs()
    return <EditableRow args={args} updateArgs={updateArgs} />
  },
}

function EditableRow({ args, updateArgs }) {
  const [title, edit] = useState(null)
  const close = () => edit(null)
  return <>
    <Row {...args} leading={<Icon name="docRow" />}
      onOpen={event => { args.onOpen(event); edit(args.title) }}
      onSelect={(next, event) => { updateArgs({ selected: next }); args.onSelect(next, event) }} />
    {title !== null && (
      <FormDialog title="Rename document" submitLabel="Save" width={420} onClose={close}
        disabled={!title.trim()} onSubmit={() => { updateArgs({ title: title.trim() }); close() }}>
        <Field label="Title" required>
          <Input autoFocus value={title} onChange={e => edit(e.target.value)} />
        </Field>
      </FormDialog>
    )}
  </>
}

export const Playground = {}
export const Selected = { args: { selected: true } }
// j/k moves the keyboard cursor: an edge instead of a fill, so it reads apart from hover and selection
export const Focused = { args: { focused: true } }
// Touching selected rows merge into one block; the cursor on a selected row adds a tinted edge
export const SelectedBlock = {
  render: () => (
    <div role="list" aria-label="Documents">
      <Row role="listitem" title="Q1 launch brief" selected onSelect={() => {}} leading={<Icon name="docRow" />} />
      <Row role="listitem" title="Pricing FAQ" selected focused onSelect={() => {}} leading={<Icon name="docRow" />} />
      <Row role="listitem" title="Webinar outline" onSelect={() => {}} leading={<Icon name="docRow" />} />
    </div>
  ),
}
export const Nested = { args: { depth: 1, last: true } }
export const Link = { render: () => <Row href="./iframe.html?id=pages--my-issues&viewMode=story" title="Open issues" trailing={<Icon name="arrowRight" />} /> }
export const KeyboardSelection = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const checkbox = c.getByRole('checkbox', { name: 'Select Q1 launch brief' })
    checkbox.focus()
    await userEvent.keyboard(' ')
    await waitFor(() => expect(checkbox).toBeChecked())
    await expect(args.onOpen).not.toHaveBeenCalled()
    await userEvent.tab()
    await expect(c.getByRole('button', { name: 'Q1 launch brief' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(args.onOpen).toHaveBeenCalledTimes(1)
    const field = await screen.findByRole('textbox', { name: 'Title' })
    await userEvent.clear(field)
    await expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    await userEvent.type(field, 'Pricing FAQ{Enter}')
    await waitFor(() => expect(c.getByRole('checkbox', { name: 'Select Pricing FAQ' })).toBeChecked())
    await expect(c.getByRole('button', { name: 'Pricing FAQ' })).toBeInTheDocument()
  },
}
