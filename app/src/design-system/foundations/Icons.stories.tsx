import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { Specimen, IconGrid } from '../docs/Specimens.tsx'
import { Icon } from '../icons/Icon.tsx'
import { icons } from '../icons/icons.ts'

const meta = {
  parameters: { layout: 'padded', docs: { description: { component: 'Search by name. Choose an icon to copy the name to use with the Icon component.' } } },
  title: 'Foundations/Icons',
  component: Icon,
  argTypes: { name: { control: 'select', options: Object.keys(icons) }, size: { control: { type: 'range', min: 10, max: 48, step: 2 } }, color: { control: 'color' } },
} satisfies Meta<typeof Icon>

export default meta

type Story = StoryObj<typeof meta>

export const All: StoryObj = { render: () => <Specimen><IconGrid /></Specimen> }
export const Playground: Story = { parameters: { layout: 'centered' }, args: { name: 'issues', size: 24 } }

export const Search: StoryObj = {
  ...All,
  tags: ['!autodocs'],
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const input = c.getByRole('textbox', { name: 'Search icons' })
    await userEvent.type(input, 'IssUes')
    await expect(c.getByRole('button', { name: 'Copy issues' })).toBeVisible()
    await expect(c.queryByRole('button', { name: 'Copy search' })).toBeNull()
    await userEvent.type(input, '404')
    await expect(c.getByRole('status')).toHaveTextContent('No matching icons')
    await userEvent.keyboard('{Escape}')
    await expect(input).toHaveValue('')
    await expect(c.getByRole('button', { name: 'Copy search' })).toBeVisible()
  },
}
