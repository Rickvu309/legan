import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { DocumentCard, DocumentCardGrid } from './DocumentCard.jsx'

export default {
  title: 'Molecules/Layout/Document card',
  id: 'layout-documentcard',
  component: DocumentCard,
  subcomponents: { DocumentCardGrid },
  parameters: { docs: { description: { component: 'Linear\'s pinned document card: a tall Raised card with an icon, title, updated line, optional preview and visibility badge. It lifts on hover when it opens something. DocumentCardGrid is the soft well the pins sit in.' } } },
  args: { title: 'Demo', subtitle: 'Updated 2 days ago', icon: 'file', badge: '', preview: '', selected: false, onClick: fn() },
  argTypes: {
    title: { control: 'text' },
    subtitle: { control: 'text', description: 'Caption under the title, usually when it was updated' },
    icon: { control: 'select', options: ['file', 'documents', 'draftDoc', 'docRow', 'docLink'], description: 'Document icon' },
    iconNode: { table: { disable: true } },
    badge: { control: 'text', description: 'Visibility or team: a string or { label, icon }' },
    preview: { control: 'text', description: 'First lines of the document, faded at the bottom' },
    selected: { control: 'boolean' },
    href: { control: 'text', description: 'Renders a link' },
    onClick: { table: { disable: true } },
    className: { table: { disable: true } },
  },
}

export const Playground = {}

const PINS = [
  { id: 'demo', title: 'Demo', subtitle: 'Updated 2 days ago' },
  { id: 'weekly', title: 'Weekly review (template)', subtitle: 'Created on Dec 2', badge: { label: 'AirDesign', icon: 'projects' } },
  { id: 'q1', title: 'Q1 launch brief', subtitle: 'Updated 1h ago', badge: { label: 'Workspace', icon: 'teams' },
    preview: 'Goals for the quarter: ship the new Work view, move reviews into the inbox and cut issue triage time in half.' },
  { id: 'onboarding', title: 'Onboarding checklist for new members joining the workspace', subtitle: 'Updated 3 weeks ago', badge: 'Private' },
]

export const PinnedGrid = {
  parameters: { layout: 'padded' },
  render: () => (
    <DocumentCardGrid>
      {PINS.map(({ id, ...p }) => <DocumentCard key={id} {...p} href={'#' + id} />)}
    </DocumentCardGrid>
  ),
}

export const Interactive = {
  parameters: { layout: 'padded' },
  render: function Render(args) {
    const [open, setOpen] = useState(null)
    return (
      <div>
        <DocumentCardGrid>
          {PINS.map(({ id, ...p }) => (
            <DocumentCard key={id} {...p} selected={open === id} onClick={() => { setOpen(id); args.onClick(id) }} />
          ))}
        </DocumentCardGrid>
        <p style={{ marginTop: 12, fontSize: 12, color: 'var(--muted)' }} role="status">{open ? `Opened ${open}` : 'Nothing open'}</p>
      </div>
    )
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const card = c.getByRole('button', { name: /Q1 launch brief/ })
    await userEvent.click(card)
    await expect(args.onClick).toHaveBeenCalledWith('q1')
    await expect(card).toHaveAttribute('aria-pressed', 'true')
    await expect(c.getByRole('status')).toHaveTextContent('Opened q1')
  },
}
