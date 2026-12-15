import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { ResourceLink } from './ResourceLink.jsx'

const Wrap = ({ children }) => <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, maxWidth: 560 }}>{children}</div>

const RESOURCES = [
  { id: 'pr', title: 'PR #3545', subtitle: 'Fix intake form validation', icon: 'connection', tone: 'review' },
  { id: 'figma', title: 'Intake flow spec', subtitle: 'Figma', icon: 'draftDoc', tone: 'neutral' },
  { id: 'slack', title: '#matter-review', subtitle: 'Slack thread', icon: 'mail', tone: 'accent' },
  { id: 'doc', title: 'Engagement letter template', subtitle: 'legan.app', icon: 'docLink', tone: 'pending' },
  { id: 'ci', title: 'Build 1182', subtitle: 'Checks failed', icon: 'automations', tone: 'error' },
]

export default {
  title: 'Molecules/Data display/Resource link',
  id: 'components-data-display-resourcelink',
  component: ResourceLink,
  args: { title: 'PR #3545', subtitle: 'Fix intake form validation', icon: 'connection', tone: 'review', onClick: fn() },
  argTypes: {
    title: { control: 'text', description: 'Resource name: a PR number, file or thread.' },
    subtitle: { control: 'text', description: 'Muted meta after the title: source, branch or state.' },
    icon: { control: 'text', description: 'Icon name from icons.js, or a node for a brand mark.' },
    tone: { control: 'inline-radio', options: ['neutral', 'accent', 'review', 'pending', 'error'], description: 'Status dot color. neutral hides the dot.' },
    href: { control: 'text', description: 'Opens the resource in a new tab.' },
    onClick: { description: 'Makes the pill a button.' },
    onRemove: { control: false, description: 'Adds a remove button, shown on hover.' },
    className: { table: { disable: true } },
  },
  parameters: { layout: 'padded', docs: { description: { component: 'Linear’s compact resource pill for links attached to an issue or project: GitHub pull requests, Figma specs, Slack threads, docs. The dot shows the resource’s state.' } } },
}

export const Playground = {}

export const Variants = {
  render: () => <Wrap>{RESOURCES.map(r => <ResourceLink key={r.id} {...r} href="https://legan.app" />)}</Wrap>,
}

export const Removable = {
  args: { onRemove: fn() },
  render: ({ onRemove, onClick }) => {
    const Demo = () => {
      const [list, setList] = useState(RESOURCES)
      return (
        <Wrap>
          {list.map(r => <ResourceLink key={r.id} {...r} onClick={() => onClick(r.id)} onRemove={() => { setList(l => l.filter(x => x.id !== r.id)); onRemove(r.id) }} />)}
        </Wrap>
      )
    }
    return <Demo />
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Intake flow spec Figma' }))
    await expect(args.onClick).toHaveBeenCalledWith('figma')
    await userEvent.click(c.getByRole('button', { name: 'Remove PR #3545' }))
    await expect(args.onRemove).toHaveBeenCalledWith('pr')
    await expect(c.queryByRole('button', { name: 'Remove PR #3545' })).toBeNull()
  },
}
