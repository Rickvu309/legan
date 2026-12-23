import type { ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { Tag } from './Tag.tsx'
import { TONES } from '../../../tokens/contrast.ts'
import { PriorityIcon } from '../Priority/Priority.tsx'
import { ActionMenu } from '../../../overlays/ActionMenu/ActionMenu.tsx'

const Row = ({ children, width }: { children?: ReactNode, width?: number }) => <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--space-2)', width }}>{children}</div>

const meta = {
  title: 'Atoms/Data display/Tag',
  id: 'components-data-display-tag',
  component: Tag,
  args: { children: 'In review', tone: 'review', icon: 'statusInReview' },
  argTypes: {
    children: { control: 'text', description: 'A short state, type, priority or count.' },
    tone: { control: 'inline-radio', options: [...TONES], description: 'What the state means. Neutral when it carries no judgement.' },
    icon: { control: 'text', description: 'An icon name. It takes the text color.' },
    iconNode: { control: false, description: 'A drawn icon instead of a name.' },
    as: { control: false, description: 'Pass "button" when the tag opens a menu.' },
    className: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: 'A record\'s state, type, priority or count, on a flat tint. Use Badge for a bare number and Chip for a filter or label someone can remove.' } } },
} satisfies Meta<typeof Tag>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Tones: Story = {
  render: () => (
    <Row>
      <Tag icon="clock">Draft</Tag>
      <Tag tone="info" icon="statusTodo">Ready</Tag>
      <Tag tone="progress" icon="statusInProgress">Building</Tag>
      <Tag tone="review" icon="statusInReview">In review</Tag>
      <Tag tone="success" icon="checkCircle">Delivered</Tag>
      <Tag tone="warning" icon="alert">Needs an answer</Tag>
      <Tag tone="danger" icon="xCircle">Blocked</Tag>
    </Row>
  ),
}

export const PriorityAndType: Story = {
  render: () => (
    <Row>
      <Tag iconNode={<PriorityIcon priority="high" />}>High</Tag>
      <Tag iconNode={<PriorityIcon priority="low" />}>Low</Tag>
      <Tag>Fix</Tag>
      <Tag>3 of 5 criteria</Tag>
    </Row>
  ),
}

export const LongText: Story = {
  render: () => (
    <Row width={200}>
      <Tag tone="warning" icon="alert">Đang chờ khách hàng xác nhận phương án thanh toán</Tag>
      <Tag tone="info">Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft</Tag>
      <Tag tone="success">1</Tag>
    </Row>
  ),
  play: async ({ canvasElement }) => {
    const tag = within(canvasElement).getByText(/Donaudampf/).parentElement!
    await expect(tag.getBoundingClientRect().width).toBeLessThanOrEqual(200)
  },
}

export const OpensAMenu: Story = {
  args: { onClick: undefined },
  render: () => (
    <ActionMenu label="Priority: High" items={[{ label: 'High', radio: true, checked: true }, { label: 'Low', radio: true, checked: false }]}>
      <Tag as="button" iconNode={<PriorityIcon priority="high" />}>High</Tag>
    </ActionMenu>
  ),
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole('button')
    button.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Low' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(button).toHaveFocus())
  },
}
