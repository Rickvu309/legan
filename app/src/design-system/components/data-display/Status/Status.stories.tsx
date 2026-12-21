import type { ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { StatusIcon, STATUSES, statusLabel } from './Status.tsx'

const List = ({ children }: { children?: ReactNode }) => <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>{children}</div>
const Item = ({ children, label }: { children?: ReactNode, label: ReactNode }) => <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>{children}{label}</div>

const meta = {
  title: 'Atoms/Data display/Status icon',
  id: 'components-data-display-status',
  component: StatusIcon,
  args: { status: 'in-review' },
  argTypes: { status: { control: 'select', options: STATUSES.map(s => s.id) } },
  parameters: { docs: { description: { component: 'Status icons. As tiny controls in a row they hover with a round halo under the icon (class halo).' } } },
} satisfies Meta<typeof StatusIcon>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const Statuses: Story = { render: () => <List>{STATUSES.map(s => <Item key={s.id} label={statusLabel(s.id)}><button className="list-cell list-status halo" aria-label={s.label}><StatusIcon status={s.id} /></button></Item>)}</List> }
