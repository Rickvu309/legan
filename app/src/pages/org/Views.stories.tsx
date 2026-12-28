import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import { toast } from '../../design-system/index.ts'
import { tellNotSaved, type RefusingClient } from '../../notSaved.ts'

const meta = {
  title: 'Pages/Views',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Views: Story = { ...page('/views'), name: 'All views' }
export const SavedView: Story = { ...page('/view/due-this-week'), name: 'Saved view' }
export const ViewNotSaved: Story = {
  ...page('/views'),
  name: 'A view the server refused to change is named, after a try',
  play: async ({ canvasElement }) => {
    const [view] = getState().savedViews
    const { id, name } = view!
    await expect((await within(canvasElement).findAllByText(name))[0]).toBeVisible()
    let tell: Parameters<RefusingClient['onRefused']>[0] = () => {}
    tellNotSaved({ onRefused: fn => { tell = fn; return () => {} } }, () => name, text => toast(text, { tone: 'error', replaceKey: 'not-saved' }))
    tell({ op: 'patch', collection: 'savedViews', id, data: { name: 'Other' } }, 'server_owned')
    await waitFor(() => expect(screen.getByText(`Your change to the view “${name}” wasn’t saved. It can’t be changed here.`)).toBeVisible())
  },
}

export const ViewsEmpty: Story = { ...page('/views', { fresh: true }), name: 'No views' }
export const ViewsDisplayOptions: Story = {
  ...page('/views'),
  name: 'All views, display options',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Display options' }))
    const display = within(await screen.findByRole('dialog', { name: 'Display options' }))
    await userEvent.click(within(display.getByRole('group', { name: 'Display properties' })).getByRole('button', { name: 'Updated' }))
    await waitFor(() => expect(c.getByRole('columnheader', { name: 'Updated' })).toBeVisible())
    await userEvent.click(display.getByRole('button', { name: /^Ordering:/ }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Name' }))
    await userEvent.click(display.getByRole('button', { name: 'Ascending' }))
    const starred = new Set([...getState().savedViews, ...getState().orgViews].filter(v => v.favorite).map(v => v.name))
    const names = [...canvasElement.querySelectorAll('.oview-text b')].map(b => b.textContent!).filter(n => !starred.has(n))
    await expect(names.length).toBeGreaterThan(1)
    await expect(names).toEqual([...names].sort((a, b) => b.localeCompare(a)))
  },
}
