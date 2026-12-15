import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { ButtonGroup } from './ButtonGroup.jsx'
import { Button } from '../Button/Button.jsx'
import { IconButton } from '../IconButton/IconButton.jsx'

const Stack = ({ children }) => <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 12 }}>{children}</div>

export default {
  title: 'Molecules/Actions/Button group',
  id: 'components-actions-buttongroup',
  component: ButtonGroup,
  args: { size: 'md', attached: true, ariaLabel: 'Issue view', onClick: fn() },
  argTypes: {
    children: { control: false, description: 'Button or IconButton elements.' },
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'], description: 'Child height: sm 24px, md 28px (default), lg 32px.' },
    attached: { control: 'boolean', description: 'Joins the children into one pill with hairline dividers. false spaces them 4px apart.' },
    ariaLabel: { control: 'text', description: 'Names the group for screen readers.' },
    onClick: { description: 'Story helper: receives the clicked button name.' },
    className: { table: { disable: true } },
  },
  render: ({ onClick, ...args }) => {
    const Demo = () => {
      const [view, setView] = useState('List')
      return (
        <ButtonGroup {...args}>
          {['List', 'Board', 'Timeline'].map(v => (
            <Button key={v} aria-pressed={view === v} onClick={() => { setView(v); onClick(v) }}>{v}</Button>
          ))}
        </ButtonGroup>
      )
    }
    return <Demo />
  },
  parameters: { layout: 'padded', docs: { description: { component: 'Linear’s joined buttons: one white pill, each segment flat, a hairline divider between neighbours. Use for a set of related actions or a small view switch.' } } },
}

export const Playground = {
  play: async ({ canvasElement, args }) => {
    const board = within(canvasElement).getByRole('button', { name: 'Board' })
    await userEvent.click(board)
    await expect(board).toHaveAttribute('aria-pressed', 'true')
    await expect(args.onClick).toHaveBeenCalledWith('Board')
  },
}

export const IconActions = {
  args: { ariaLabel: 'Issue actions' },
  render: ({ onClick, ...args }) => (
    <ButtonGroup {...args}>
      <IconButton icon="arrowLeft" label="Previous issue" keys="K" onClick={() => onClick('previous')} />
      <IconButton icon="arrowRight" label="Next issue" keys="J" onClick={() => onClick('next')} />
      <IconButton icon="link" label="Copy link" onClick={() => onClick('copy')} />
      <IconButton icon="more" label="More actions" onClick={() => onClick('more')} />
    </ButtonGroup>
  ),
}

export const Sizes = {
  render: ({ onClick, ...args }) => (
    <Stack>
      {['sm', 'md', 'lg'].map(size => (
        <ButtonGroup key={size} {...args} size={size} ariaLabel={`Size ${size}`}>
          <Button icon="filter">Filter</Button>
          <Button icon="display">Display</Button>
          <Button icon="more" aria-label="More" />
        </ButtonGroup>
      ))}
      <ButtonGroup {...args} attached={false} ariaLabel="Detached">
        <Button icon="filter">Filter</Button>
        <Button icon="display">Display</Button>
      </ButtonGroup>
    </Stack>
  ),
}
