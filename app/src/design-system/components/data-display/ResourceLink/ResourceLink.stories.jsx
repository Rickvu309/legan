import { useState } from 'react'
import { expect, fn, screen, userEvent, within } from 'storybook/test'
import { ResourceLink } from './ResourceLink.jsx'
import { Button, Inline, Popover, Stack, Text, usePopover } from '../../../index.js'

const summaries = {
  pr: 'Checks the contact email before saving a new client.',
  figma: 'Three frames cover client details, document upload and confirmation.',
  slack: 'Lan asked to add a second contact to the intake form.',
  doc: 'The client and lead counsel both sign this letter.',
  ci: 'The upload test timed out while attaching a PDF.',
}

function Resource({ id, onClick, onRemove, ...props }) {
  const preview = usePopover()
  if (props.href) return <ResourceLink {...props} onClick={onClick} onRemove={onRemove} />
  return <>
    <ResourceLink {...props} ref={preview.ref} aria-haspopup="dialog" aria-expanded={preview.open}
      onClick={() => { preview.toggle(); onClick(id) }} onRemove={onRemove} />
    {preview.open && <Popover anchor={preview.anchor} label={props.title} width={272} onClose={preview.close}>
      <Stack gap={1} padding={3}>
        <Text weight="medium" tone="heading">{props.title}</Text>
        <Text tone="muted">{summaries[id] || props.subtitle}</Text>
      </Stack>
    </Popover>}
  </>
}

const RESOURCES = [
  { id: 'pr', title: 'PR #3545', subtitle: 'Fix intake form validation', icon: 'connection', tone: 'review' },
  { id: 'figma', title: 'Intake flow spec', subtitle: 'Figma', icon: 'draftDoc', tone: 'neutral' },
  { id: 'slack', title: '#matter-review', subtitle: 'Slack thread', icon: 'mail', tone: 'neutral' },
  { id: 'doc', title: 'Engagement letter template', subtitle: 'legan.app', icon: 'docLink', tone: 'pending' },
  { id: 'ci', title: 'Build 1182', subtitle: 'Checks failed', icon: 'automations', tone: 'error' },
]

export default {
  title: 'Molecules/Data display/Resource link',
  id: 'components-data-display-resourcelink',
  component: ResourceLink,
  render: args => <Resource {...args} />,
  args: { title: 'Intake flow spec', subtitle: 'Figma', icon: 'draftDoc', tone: 'neutral', onClick: fn() },
  argTypes: {
    title: { control: 'text', description: 'Resource name: a PR number, file or thread.' },
    subtitle: { control: 'text', description: 'Muted meta after the title: source, branch or state.' },
    icon: { control: 'text', description: 'Icon name from icons.js, or a node for a brand mark.' },
    tone: { control: 'inline-radio', options: ['neutral', 'accent', 'review', 'pending', 'error'], description: 'Status dot color. neutral hides the dot.' },
    variant: { control: 'inline-radio', options: ['pill', 'plain'], description: 'pill for links on an issue; plain for a borderless row in a project’s Resources grid.' },
    href: { control: 'text', description: 'Opens the resource in a new tab.' },
    onClick: { description: 'Makes the pill a button.' },
    onRemove: { control: false, description: 'Adds a remove button, shown on hover.' },
    className: { table: { disable: true } },
  },
  parameters: { layout: 'padded', docs: { description: { component: 'Linear’s compact resource pill for links attached to an issue or project: GitHub pull requests, Figma specs, Slack threads, docs. The dot shows the resource’s state.' } } },
}

export const Playground = {}

function Resources({ onClick, onRemove }) {
  const [hidden, hide] = useState([])
  return (
    <Inline wrap style={{ maxWidth: 560 }}>
      {RESOURCES.filter(r => !hidden.includes(r.id)).map(resource => (
        <Resource key={resource.id} {...resource} onClick={onClick}
          onRemove={onRemove && (() => { hide([...hidden, resource.id]); onRemove(resource.id) })} />
      ))}
      {hidden.length > 0 && <Button kind="ghost" onClick={() => hide(hidden.slice(0, -1))}>Undo removal</Button>}
    </Inline>
  )
}

export const Variants = { render: ({ onClick }) => <Resources onClick={onClick} /> }

export const Removable = {
  args: { onRemove: fn() },
  render: ({ onRemove, onClick }) => <Resources onClick={onClick} onRemove={onRemove} />,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Intake flow spec Figma' }))
    await expect(args.onClick).toHaveBeenCalledWith('figma')
    await expect(await screen.findByRole('dialog', { name: 'Intake flow spec' })).toHaveTextContent('Three frames')
    await userEvent.keyboard('{Escape}')
    const remove = { name: 'Remove PR #3545' }
    await userEvent.click(c.getByRole('button', remove))
    await expect(args.onRemove).toHaveBeenCalledWith('pr')
    await expect(c.queryByRole('button', remove)).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Undo removal' }))
    await expect(c.getByRole('button', remove)).toBeInTheDocument()
  },
}

const PROJECT_DOCS = [
  { id: 'brief', title: 'Q1 launch brief', icon: 'docRow' },
  { id: 'notes', title: 'Customer list notes', icon: 'docRow' },
  { id: 'pr', title: 'PR #3545', icon: 'connection' },
]

// A project's Resources: plain rows in two columns, each row as wide as its column.
export const Plain = {
  args: { onRemove: fn() },
  render: ({ onClick, onRemove }) => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', maxWidth: 560 }}>
      {PROJECT_DOCS.map(d => <ResourceLink key={d.id} variant="plain" {...d} onClick={() => onClick(d.id)} onRemove={() => onRemove(d.id)} />)}
    </div>
  ),
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const brief = c.getByRole('button', { name: 'Q1 launch brief' })
    await expect(brief.closest('.reslink').getBoundingClientRect().width).toBeGreaterThan(200)
    await userEvent.click(brief)
    await expect(args.onClick).toHaveBeenCalledWith('brief')
    await userEvent.click(c.getByRole('button', { name: 'Remove Customer list notes' }))
    await expect(args.onRemove).toHaveBeenCalledWith('notes')
  },
}
