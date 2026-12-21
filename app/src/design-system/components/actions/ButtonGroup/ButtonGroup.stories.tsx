import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { ButtonGroup, type ButtonGroupProps, type ButtonGroupSize } from './ButtonGroup.tsx'
import { Button } from '../Button/Button.tsx'
import { IconButton } from '../IconButton/IconButton.tsx'
import { Stack } from '../../primitives/Stack/Stack.tsx'
import { Text } from '../../primitives/Text/Text.tsx'
import { useHotkey } from '../../../hooks/useHotkey.ts'
import { copyWithToast } from '../../../overlays/OverlayHost/OverlayHost.tsx'

interface GroupStoryArgs extends ButtonGroupProps {
  onClick: (action: string) => void
}

function ViewGroup({ onClick, ...args }: GroupStoryArgs) {
  const [view, setView] = useState('List')
  return (
    <ButtonGroup {...args}>
      {['List', 'Board', 'Timeline'].map(label => (
        <Button key={label} aria-pressed={view === label} onClick={() => { setView(label); onClick(label) }}>
          {label}
        </Button>
      ))}
    </ButtonGroup>
  )
}

const meta = {
  title: 'Molecules/Actions/Button group',
  id: 'components-actions-buttongroup',
  component: ButtonGroup,
  args: { size: 'md', attached: true, ariaLabel: 'Issue view', onClick: fn() },
  argTypes: {
    children: { control: false, description: 'Button or IconButton elements.' },
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'], description: 'Child height: sm 24px, md 28px (default), lg 32px.' },
    attached: { control: 'boolean', description: 'Joins the children into one pill with hairline dividers. false spaces them 4px apart.' },
    ariaLabel: { control: 'text', description: 'Names the group for screen readers.' },
    onClick: { table: { disable: true } },
    className: { table: { disable: true } },
  },
  render: args => <ViewGroup {...args} />,
  parameters: { layout: 'padded', docs: { description: { component: 'Group related buttons in a toolbar.' } } },
} satisfies Meta<GroupStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {
  play: async ({ canvasElement, args }) => {
    const board = within(canvasElement).getByRole('button', { name: 'Board' })
    await userEvent.click(board)
    await expect(board).toHaveAttribute('aria-pressed', 'true')
    await expect(args.onClick).toHaveBeenCalledWith('Board')
  },
}

function IssuePager({ onClick, ...args }: GroupStoryArgs) {
  const issues = ['Approve the brief', 'Review pricing', 'Send the email']
  const [index, setIndex] = useState(1)
  function move(step: number) {
    const next = index + step
    if (next < 0 || next >= issues.length) return
    setIndex(next)
    onClick(step < 0 ? 'previous' : 'next')
  }
  useHotkey('k', () => move(-1))
  useHotkey('j', () => move(1))
  const id = 'MKT-' + (index + 17)
  return (
    <Stack>
      <ButtonGroup {...args}>
        <IconButton icon="arrowLeft" label="Previous issue" keys="K" disabled={!index} onClick={() => move(-1)} />
        <IconButton icon="arrowRight" label="Next issue" keys="J" disabled={index === issues.length - 1} onClick={() => move(1)} />
        <IconButton icon="copy" label="Copy issue ID" onClick={() => { onClick('copy'); copyWithToast(id, 'Issue ID copied') }} />
      </ButtonGroup>
      <Text role="status">{id} {issues[index]}</Text>
    </Stack>
  )
}

export const IconActions: Story = {
  args: { ariaLabel: 'Issue actions' },
  render: args => <IssuePager {...args} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.tab()
    await userEvent.keyboard('j')
    await waitFor(() => expect(c.getByRole('status')).toHaveTextContent('MKT-19'))
    await expect(c.getByRole('button', { name: 'Next issue' })).toBeDisabled()
    await userEvent.click(c.getByRole('button', { name: 'Previous issue' }))
    await expect(c.getByRole('status')).toHaveTextContent('MKT-18')
  },
}

export const Sizes: Story = {
  render: args => (
    <Stack align="start" gap={3}>
      {(['sm', 'md', 'lg'] satisfies ButtonGroupSize[]).map(size => <ViewGroup {...args} key={size} size={size} ariaLabel={size} />)}
      <ViewGroup {...args} attached={false} ariaLabel="Detached" />
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const boards = c.getAllByRole('button', { name: 'Board' })
    for (const button of boards) {
      await userEvent.click(button)
      await expect(button).toHaveAttribute('aria-pressed', 'true')
    }
  },
}
