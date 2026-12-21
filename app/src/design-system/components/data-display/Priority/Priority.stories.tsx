import type { ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { PriorityIcon, PRIORITIES, priorityLabel } from './Priority.tsx'

const List = ({ children }: { children?: ReactNode }) => <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>{children}</div>
const Item = ({ children, label }: { children?: ReactNode, label: ReactNode }) => <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>{children}{label}</div>

const meta = {
  title: 'Atoms/Data display/Priority icon',
  id: 'components-data-display-priority',
  component: PriorityIcon,
  args: { priority: 'high' },
  argTypes: { priority: { control: 'select', options: PRIORITIES.map(p => p.id) } },
  parameters: { docs: { description: { component: 'Priority icons. As tiny controls in a row they hover with a square halo under the icon (class halo sq).' } } },
} satisfies Meta<typeof PriorityIcon>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const Priorities: Story = { render: () => <List>{PRIORITIES.map(p => <Item key={p.id} label={priorityLabel(p.id)}><button className="list-cell list-priority halo sq" aria-label={p.label}><PriorityIcon priority={p.id} /></button></Item>)}</List> }
