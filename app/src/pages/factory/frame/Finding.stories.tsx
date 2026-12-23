import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getRoute } from '../../../lib/router.ts'
import { update } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'

const meta = { title: 'Pages/Factory finding', id: 'pages-factory-finding', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const palette = async () => {
  await waitFor(() => expect(actions.commandMenu).not.toBeNull())
  actions.commandMenu!()
  return within(await screen.findByRole('dialog', { name: 'Command menu' }))
}

const off = () => update(s => ({ settings: { ...s.settings, features: { ...s.settings.features, factory: { enabled: false } } } }))

export const ByKey: Story = {
  ...page('/issues'),
  name: 'A key typed without its dash opens the record',
  play: async () => {
    const menu = await palette()
    await userEvent.type(menu.getByRole('combobox'), 'req1')
    await expect(menu.getAllByRole('option')[0]).toHaveTextContent(/REQ-1, Requirement/)
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(getRoute().path).toBe('/requirement/REQ-1'))
  },
}

export const OneMeaningPerKey: Story = {
  ...page('/factory/invoices'),
  name: 'Inside the Factory each shortcut shows once',
  play: async () => {
    const menu = await palette()
    await expect(menu.getByRole('option', { name: /^Go to Requirements/ })).toHaveTextContent('GthenR')
    const shown = menu.getAllByRole('option').map(one => one.querySelector('.cmdm-keys')?.textContent).filter(Boolean)
    await expect(shown.filter((keys, i) => shown.indexOf(keys) !== i)).toEqual([])
  },
}

export const Shortcuts: Story = {
  ...page('/factory/invoices'),
  name: 'The shortcut sheet lists the Factory first',
  play: async () => {
    await waitFor(() => expect(actions.shortcuts).not.toBeNull())
    actions.shortcuts!()
    const sheet = within(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' }))
    await waitFor(() => expect(sheet.getByText('Go to requirements')).toBeVisible())
    await expect(sheet.queryByText('Go to reviews')).toBeNull()
  },
}

export const SearchPage: Story = {
  ...page('/search?q=reminder&type=factory'),
  name: 'Search finds Factory records under their own tab',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('tab', { name: 'Factory' })).toHaveAttribute('aria-selected', 'true')
    await expect((await canvas.findAllByRole('option', { name: /WO-1/ }))[0]).toBeVisible()
  },
}

export const SearchResults: Story = { ...page('/search?q=reminder&type=factory'), name: 'Search results' }

export const SearchOnAPhone: Story = {
  ...inFrame('pages-factory-finding--search-results', 390, 'Search at 390 px'),
  name: 'On a phone the results show',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-finding--search-results', (found: Document) => found.querySelector('.as-s-row'))
    await expect(doc.querySelector('.as-s-row')).toBeVisible()
  },
}

export const Off: Story = {
  ...page('/search?q=reminder', { setup: () => { off() } }),
  name: 'With the factory off, search has no Factory tab',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('tab', { name: 'Documents' })).toBeVisible()
    await expect(canvas.queryByRole('tab', { name: 'Factory' })).toBeNull()
  },
}
