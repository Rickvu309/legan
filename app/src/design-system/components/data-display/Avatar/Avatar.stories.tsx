import type { ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { Avatar, AvatarStack, WorkspaceAvatar } from './Avatar.tsx'

const Row = ({ children }: { children?: ReactNode }) => <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>{children}</div>

const meta = {
  title: 'Atoms/Data display/Avatar',
  id: 'components-data-display-avatar',
  component: Avatar,
  args: { id: 'mv', size: 24 },
  argTypes: { id: { control: 'inline-radio', options: ['mv', 'ln', 'hp', 'tn', 'legan'] }, size: { control: { type: 'range', min: 16, max: 48, step: 2 } } },
  parameters: { docs: { description: { component: 'Resolve an id through DesignSystemProvider or pass a person directly. id="legan" shows the Legan mark.' } } },
} satisfies Meta<typeof Avatar>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const People: Story = { render: () => <Row><Avatar id="mv" size={24} /><Avatar id="ln" size={24} /><Avatar id="hp" size={24} /><Avatar id="tn" size={24} /><Avatar id="legan" size={24} /></Row> }
export const Stack: Story = { render: () => <AvatarStack ids={['mv', 'ln', 'hp', 'tn']} size={20} /> }
export const Workspace: Story = {
  render: () => <Row><WorkspaceAvatar size={24} /><WorkspaceAvatar size={32} label="TA" /><WorkspaceAvatar size={32} label="LN" color="#92653F" /></Row>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const probe = document.createElement('i')
    probe.style.color = 'var(--accent)'
    canvasElement.append(probe)
    const accent = getComputedStyle(probe).color
    probe.remove()
    await expect(getComputedStyle(c.getByText('TA')).backgroundColor, 'a workspace with no colour is the accent').toBe(accent)
    await expect(getComputedStyle(c.getByText('LN')).backgroundColor, 'a chosen colour stays').toBe('rgb(146, 101, 63)')
  },
}
