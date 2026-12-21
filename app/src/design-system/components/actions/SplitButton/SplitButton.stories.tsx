import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within, screen, waitFor } from 'storybook/test'
import { BriefActions, IssueActions, type IssueActionEvent } from '../../../docs/IssueActions.tsx'
import { Inline } from '../../primitives/Stack/Stack.tsx'
import type { ButtonSize } from '../Button/Button.tsx'
import { SplitButton, type SplitButtonItem, type SplitButtonProps } from './SplitButton.tsx'

interface IssueButtonProps extends Omit<SplitButtonProps, 'onClick'> {
  sizes?: boolean
  onClick?: (event: IssueActionEvent) => void
}

function IssueButton({ sizes, ...args }: IssueButtonProps) {
  return (
    <IssueActions onClick={args.onClick} onMenuClick={args.onMenuClick} disabled={args.disabled}>
      {(create, choose) => sizes
        ? <Inline wrap>{(['sm', 'md', 'lg'] satisfies ButtonSize[]).map(size => (
          <SplitButton {...args} size={size} key={size} onClick={create} onMenuClick={choose} />
        ))}</Inline>
        : <SplitButton {...args} onClick={create} onMenuClick={choose} />}
    </IssueActions>
  )
}

const ITEMS: SplitButtonItem[] = [
  { id: 'from-template', label: 'Create from template', icon: 'draftDoc' },
  { id: 'sub-issue', label: 'Create sub-issue', icon: 'issue', shortcut: '⇧ C' },
  { separator: true },
  { id: 'copy-link', label: 'Copy issues link', icon: 'link' },
]

const meta = {
  title: 'Molecules/Actions/Split button',
  id: 'components-actions-splitbutton',
  component: SplitButton,
  args: { children: 'Create issue', variant: 'primary', size: 'md', menuItems: ITEMS, menuLabel: 'More options', onClick: fn(), onMenuClick: fn() },
  argTypes: {
    children: { description: 'Main action label. Sentence case, two to four words.' },
    variant: { control: 'inline-radio', options: ['primary', 'secondary', 'danger'], description: 'Same kinds as Button. One primary per view.' },
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'], description: 'sm 24px, md 28px (default), lg 40px.' },
    icon: { control: 'text', description: 'Icon name shown before the label.' },
    disabled: { control: 'boolean', description: 'Dims both halves and ignores clicks.' },
    menuLabel: { control: 'text', description: 'Accessible name of the chevron trigger.' },
    menuItems: { control: false, description: 'Menu items: [{ id, label, icon, shortcut, danger, disabled, onSelect } | { separator } | { header }]' },
    onClick: { description: 'Called when the main half is clicked.' },
    onMenuClick: { description: 'Called with the chosen item id.' },
    menuWidth: { control: 'number', description: 'Menu width in px.' },
    className: { table: { disable: true } },
  },
  render: args => <IssueButton {...args} />,
} satisfies Meta<IssueButtonProps>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const Primary: Story = { args: { children: 'Create', variant: 'primary', icon: 'plus' } }
export const Secondary: Story = { args: { variant: 'secondary' } }
export const Danger: Story = {
  args: { variant: 'danger', children: 'Delete', menuItems: [{ id: 'archive', label: 'Archive instead' }] },
  render: args => (
    <BriefActions onClick={args.onClick} onMenuClick={args.onMenuClick}>
      {(remove, archive) => <SplitButton {...args} onClick={remove} onMenuClick={archive} />}
    </BriefActions>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'More options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Archive instead' }))
    await expect(c.getByRole('status')).toHaveTextContent('Brief archived')
    await userEvent.click(c.getByRole('button', { name: 'Undo' }))
    await expect(c.getByRole('status')).toHaveTextContent('Q1 launch brief')
  },
}
export const Disabled: Story = { args: { variant: 'secondary', disabled: true } }
export const Sizes: Story = {
  args: { variant: 'secondary', children: 'Create' },
  argTypes: { size: { table: { disable: true } } },
  render: args => <IssueButton sizes {...args} />,
}
export const WithMenu: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Create issue' }))
    await expect(args.onClick).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'New issue' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const trigger = c.getByRole('button', { name: 'More options' })
    await userEvent.click(trigger)
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(await screen.findByRole('menuitem', { name: /Create sub-issue/ }))
    await expect(args.onMenuClick).toHaveBeenCalledWith('sub-issue')
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    const form = within(await screen.findByRole('dialog', { name: 'New sub-issue of MKT-1' }))
    await userEvent.type(form.getByRole('textbox', { name: 'Issue title' }), 'Confirm dates{Enter}')
    await expect(await c.findByText('Confirm dates')).toBeVisible()
  },
}
