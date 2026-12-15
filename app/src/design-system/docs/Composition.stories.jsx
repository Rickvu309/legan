import { expect, screen, userEvent, within } from 'storybook/test'
import { Composition, SharedSelection as SelectionExample } from './Composition.jsx'

export default {
  title: 'Introduction/Composition',
  component: Composition,
  tags: ['!autodocs'],
  parameters: { layout: 'padded' },
  decorators: [Story => <div className="comp-overview"><Story /></div>],
}

export const Playground = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const layer = name => userEvent.click(c.getByRole('tab', { name }))
    const selected = () => c.getByRole('checkbox', { name: 'Select MKT-1' })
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

export const SharedSelection = {
  render: () => <SelectionExample />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const pick = name => within(c.getByRole('region', { name })).getByRole('checkbox')
    await userEvent.click(pick('Checkbox'))
    await expect(pick('Row')).not.toBeChecked()
    await expect(pick('Issue row')).not.toBeChecked()
    await userEvent.click(pick('Collection'))
    await expect(pick('Checkbox')).toBeChecked()
    await expect(pick('Issue row')).toBeChecked()
  },
}
