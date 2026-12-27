import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { demoOrders } from '../demoOrders.ts'
import { DEFAULT_VIEW } from '../work-orders/view.ts'

const meta = { title: 'Pages/Factory phases, worst case', id: 'pages-factory-phases-worst', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const typed = (name: string, play: Story['play']): Story => ({
  ...page('/factory/invoices/work-orders', { setup: () => update({ ...demoOrders(), factoryViews: { workOrders: { invoices: { now: DEFAULT_VIEW } } } }) }),
  play: async context => {
    const c = within(context.canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Edit Phase 2: Client portal' }))
    const field = await screen.findByRole('textbox', { name: 'Name of Phase 2: Client portal' })
    await userEvent.clear(field)
    await userEvent.type(field, name)
    await expect(field).toHaveFocus()
    c.getByRole('main').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Edit / })).toBeNull())
    await play!(context)
  },
})
const phase = (id: string) => getState().factoryPhases!.find(one => one.id === id)!

export const RenameThenPressOutside: Story = {
  ...typed('Beta', async () => { await expect(phase('phs-2').name).toBe('Beta') }),
  name: 'A phase name that was typed is kept when a press outside closes the box',
}

export const TakenThenPressOutside: Story = {
  ...typed('Phase 1: Reminders', async () => {
    const said = await screen.findByText('“Phase 1: Reminders” is taken. Not renamed.')
    await waitFor(() => expect(said).toBeVisible())
    await expect(said.closest('.toast'), 'it is no success').toHaveAttribute('data-tone', 'error')
    await expect(phase('phs-2').name).toBe('Phase 2: Client portal')
  }),
  name: 'A phase name that is taken is said when a press outside closes the box',
}
