import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, within } from 'storybook/test'
import { Composition } from './Composition.tsx'
import { SharedSelection as SelectionExample } from './SharedSelection.tsx'
import { withTestClipboard } from './withTestClipboard.ts'

const meta = {
  title: 'Introduction/Composition',
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen', controls: { disable: true } },
  decorators: [Story => <div className="composition-guide"><div className="comp"><Story /></div></div>],
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {
  render: () => <Composition />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const layer = (name: RegExp) => userEvent.click(c.getByRole('tab', { name }))
    const selected = () => c.getByRole('checkbox', { name: 'Select ADV-1' })
    await expect(selected()).toBeChecked()
    await layer(/Atoms/)
    await userEvent.click(selected())
    await layer(/Molecules/)
    await expect(selected()).not.toBeChecked()
    await layer(/Organisms/)
    await userEvent.click(selected())
    await userEvent.click(c.getByRole('button', { name: 'Draft the launch email' }))
    const title = await screen.findByRole('textbox', { name: /Title/ })
    await userEvent.clear(title)
    await userEvent.type(title, 'Review the launch email{Enter}')
    await layer(/Templates/)
    await expect(selected()).toBeChecked()
    await expect(c.getByRole('button', { name: 'Review the launch email' })).toBeInTheDocument()
    await userEvent.click(c.getByRole('button', { name: 'Reset example' }))
    await expect(c.getByRole('button', { name: 'Draft the launch email' })).toBeInTheDocument()
  },
}

export const SharedSelection: Story = {
  name: 'Shared selection',
  render: () => <SelectionExample />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const list = within(c.getByRole('region', { name: 'Issue list' }))
    const side = within(c.getByRole('complementary', { name: 'Selected issues' }))
    const all = list.getByRole('checkbox', { name: 'Select all issues' })
    const pick = (number: number) => list.getByRole('checkbox', { name: 'Select ADV-' + number })
    const remove = (number: number) => side.getByRole('button', { name: 'Remove ADV-' + number })
    const count = (number: number) => expect(side.getByRole('status')).toHaveTextContent(number + ' selected')
    await expect(all).toHaveAttribute('aria-checked', 'mixed')
    await count(2)
    await userEvent.click(remove(1))
    await expect(pick(1)).not.toBeChecked()
    await expect(remove(3)).toHaveFocus()
    await userEvent.click(pick(2))
    await count(2)
    await withTestClipboard(async user => {
      await user.click(c.getByRole('button', { name: 'Copy selected IDs' }))
      await expect(await navigator.clipboard.readText()).toBe('["ADV-2", "ADV-3"]')
      await user.click(await screen.findByRole('button', { name: 'Dismiss notification' }))
      await user.click(all)
      await expect(all).toBeChecked()
      await count(6)
      await user.click(all)
      await count(0)
      await user.click(pick(1))
      await user.keyboard('{Shift>}')
      await user.click(pick(3))
      await user.keyboard('{/Shift}')
    })
    await count(4)
    await expect(pick(5)).toBeChecked()
    await userEvent.keyboard('{Escape}')
    await count(0)
    await expect(all).toHaveFocus()
    await userEvent.click(pick(1))
    await userEvent.click(side.getByRole('button', { name: /Draft the launch email/ }))
    const title = await screen.findByRole('textbox', { name: /Title/ })
    await userEvent.clear(title)
    await userEvent.type(title, 'Send the launch email{Enter}')
    await expect(list.getByRole('button', { name: 'Send the launch email' })).toBeInTheDocument()
    await expect(side.getByRole('button', { name: /Send the launch email/ })).toBeInTheDocument()
    await userEvent.click(pick(3))
    await userEvent.click(side.getByRole('button', { name: /Status of selected issues: Mixed/ }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Done' }))
    await expect(list.getByRole('button', { name: /Done 2/ })).toBeInTheDocument()
    await expect(side.getByRole('button', { name: /Status of selected issues: Done/ })).toBeInTheDocument()
    await userEvent.click(c.getByRole('button', { name: 'Reset example' }))
    await expect(pick(1)).toBeChecked()
    await expect(pick(3)).toBeChecked()
    await count(2)
  },
}
