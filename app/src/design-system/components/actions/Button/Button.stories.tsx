import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { BriefActions, IssueActions, type IssueActionEvent } from '../../../docs/IssueActions.tsx'
import { withTestClipboard } from '../../../docs/withTestClipboard.ts'
import { Inline } from '../../primitives/Stack/Stack.tsx'
import { copyWithToast } from '../../../overlays/OverlayHost/OverlayHost.tsx'
import { Button, type ButtonProps, type ButtonSize } from './Button.tsx'

interface CreateButtonProps extends Omit<ButtonProps, 'onClick'> {
  sizes?: boolean
  onClick?: (event: IssueActionEvent) => void
}

function CreateButton({ sizes, ...args }: CreateButtonProps) {
  if (args.href != null) return <Button {...args} />
  return (
    <IssueActions onClick={args.onClick} shortcut={args.kbd} disabled={args.disabled || args.loading}>
      {create => sizes
        ? <Inline wrap>{(['sm', 'md', 'lg'] satisfies ButtonSize[]).map(size =>
          <Button {...args} key={size} size={size} onClick={create} />)}</Inline>
        : <Button {...args} onClick={create} />}
    </IssueActions>
  )
}

const meta = {
  title: 'Atoms/Actions/Button',
  id: 'components-actions-button',
  component: Button,
  args: { children: 'Create issue', kind: 'primary', size: 'md', onClick: fn() },
  argTypes: {
    type: { control: 'select', options: ['button', 'submit', 'reset'] },
    children: { description: 'Label. Sentence case, two to four words.' },
    kind: { control: 'inline-radio', options: ['primary', 'secondary', 'ghost', 'danger'], description: 'Use one primary action per view.' },
    variant: { control: 'inline-radio', options: ['primary', 'secondary', 'ghost', 'danger'], description: 'The glossary name for kind. Wins over kind when both are set.' },
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'], description: 'sm 24px, md 28px (default), lg 40px.' },
    icon: { control: 'text', description: 'Icon name shown before the label.' },
    kbd: { control: 'text', description: 'Keyboard shortcut shown after the label.' },
    href: { control: 'text', description: 'Use a link for navigation.' },
    to: { control: 'text', description: 'App route such as /issue/ADV-1, resolved through routeHref. href wins when both are set.' },
    loading: { control: 'boolean', description: 'Shows a spinner and prevents repeated activation.' },
    disabled: { control: 'boolean', description: 'Dims the button and ignores clicks.' },
    onClick: { description: 'Called on click.' },
    className: { table: { disable: true } },
  },
  render: args => <CreateButton {...args} />,
} satisfies Meta<CreateButtonProps>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const Primary: Story = {
  args: { kind: 'primary' },
  play: async ({ canvasElement, args }) => {
    const button = within(canvasElement).getByRole('button', { name: 'Create issue' })
    await expect(button).toHaveAttribute('type', 'button')
    await userEvent.click(button)
    await expect(args.onClick).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'New issue' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
  },
}
export const Loading: Story = {
  args: { kind: 'secondary', loading: true, children: 'Saving' },
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole('button')
    await expect(button).toBeDisabled()
    await expect(button).toHaveAttribute('aria-busy', 'true')
    await expect(within(button).getByRole('status')).toBeInTheDocument()
  },
}
export const Navigation: Story = {
  args: { kind: 'secondary', href: './?path=/story/pages--my-issues', target: '_top', children: 'Open issues' },
}
export const Secondary: Story = {
  args: { kind: 'secondary', children: 'Share' },
  render: args => <Button {...args} onClick={event => {
    args.onClick!(event)
    copyWithToast(new URL('./?path=/story/pages--my-issues', location.href).href, 'Issues link copied')
  }} />,
  play: async ({ canvasElement }) => withTestClipboard(async user => {
    await user.click(within(canvasElement).getByRole('button', { name: 'Share' }))
    await expect(await navigator.clipboard.readText()).toBe(new URL('./?path=/story/pages--my-issues', location.href).href)
  }),
}
export const Ghost: Story = { args: { kind: 'ghost', icon: 'plus', children: 'New issue' } }
export const Danger: Story = {
  args: { kind: 'danger', children: 'Delete' },
  render: args => (
    <BriefActions onClick={args.onClick}>
      {remove => <Button {...args} onClick={remove} />}
    </BriefActions>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Delete' }))
    await expect(c.getByRole('status')).toHaveTextContent('Brief deleted')
    await userEvent.click(c.getByRole('button', { name: 'Undo' }))
    await expect(c.getByRole('status')).toHaveTextContent('Tax alert brief')
  },
}
export const WithShortcut: Story = {
  args: { kbd: 'C', children: 'New issue' },
  play: async ({ canvasElement }) => {
    await userEvent.tab()
    await expect(within(canvasElement).getByRole('button', { name: /New issue/ })).toHaveFocus()
    await userEvent.keyboard('c')
    const form = within(await screen.findByRole('dialog', { name: 'New issue' }))
    await expect(form.getByRole('button', { name: 'Create issue' })).toBeDisabled()
    await userEvent.type(form.getByRole('textbox', { name: 'Issue title' }), 'Review pricing{Enter}')
    await expect(await within(canvasElement).findByText('Review pricing')).toBeVisible()
  },
}
export const Disabled: Story = { args: { kind: 'secondary', disabled: true } }
export const Sizes: Story = {
  args: { kind: 'secondary', children: 'New issue' },
  argTypes: { size: { table: { disable: true } } },
  render: args => <CreateButton {...args} sizes />,
}
export const DisabledWithReason: Story = {
  args: { kind: 'secondary', children: 'Approve', disabledReason: 'Answer the open comments first' },
  parameters: { docs: { description: { story: 'A button that says why it is off stays in reach of the pointer and the keyboard, and reads darker than one that is only off.' } } },
  play: async ({ canvasElement, args }) => {
    const button = within(canvasElement).getByRole('button', { name: 'Approve' })
    await expect(button).toHaveAttribute('aria-description', 'Answer the open comments first')
    await expect(getComputedStyle(button)).toMatchObject({ opacity: '0.62', pointerEvents: 'auto', cursor: 'help' })
    await userEvent.click(button)
    await expect(args.onClick).not.toHaveBeenCalled()
  },
}
