import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { demoOrders } from '../demoOrders.ts'
import { DEFAULT_VIEW } from '../work-orders/view.ts'

const meta = { title: 'Pages/Factory phases, worst case', id: 'pages-factory-phases-worst', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const RenameThenPressOutside: Story = {
  ...page('/factory/invoices/work-orders', { setup: () => update({ ...demoOrders(), factoryViews: { workOrders: { invoices: { now: DEFAULT_VIEW } } } }) }),
  name: 'A phase name that was typed is kept when a press outside closes the box',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Edit Phase 2: Client portal' }))
    const name = await screen.findByRole('textbox', { name: 'Name of Phase 2: Client portal' })
    await userEvent.clear(name)
    await userEvent.type(name, 'Beta')
    await expect(name).toHaveFocus()
    within(canvasElement).getByRole('main').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Edit / })).toBeNull())
    await expect(getState().factoryPhases?.find(one => one.id === 'phs-2')?.name).toBe('Beta')
  },
}
