import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getRoute } from '../../../lib/router.ts'
import { update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'

const meta = { title: 'Pages/Factory frame', id: 'pages-factory-frame', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const sidebar = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('complementary', { name: 'Factory' }))

export const Home: Story = {
  ...page('/factory/invoices'),
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await expect(side.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
    await expect(side.getByRole('link', { name: /^Work orders \d+ need you$/ })).toBeVisible()
    await userEvent.keyboard('gb')
    await expect(await side.findByRole('button', { name: 'Blueprints, back to the main menu' })).toBeVisible()
    await userEvent.keyboard('gw')
    await waitFor(() => expect(getRoute().path).toBe('/factory/invoices/work-orders'))
    await expect(side.getByRole('link', { name: /^Work orders/ })).toHaveAttribute('aria-current', 'page')
  },
}

export const HomeDark: Story = { ...page('/factory/invoices'), globals: { theme: 'dark' } }

export const RecordKeepsTheSidebar: Story = {
  ...page('/requirement/REQ-1'),
  name: 'An open requirement lists the others beside it, and the main menu is one step back',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await userEvent.click(side.getByRole('button', { name: 'Requirements, back to the main menu' }))
    await waitFor(() => expect(side.getByRole('link', { name: 'Requirements' })).toHaveFocus())
    await expect(getRoute().path, 'the page stays open').toBe('/requirement/REQ-1')
    await userEvent.click(side.getByRole('link', { name: 'Requirements' }))
    await expect(await side.findByRole('button', { name: 'Requirements, back to the main menu' })).toBeVisible()
  },
}

export const OldTabLink: Story = {
  ...page('/project/invoices?tab=work-orders'),
  name: 'An old project tab link opens the Factory',
  play: async () => { await waitFor(() => expect(getRoute().path).toBe('/factory/invoices/work-orders')) },
}

export const AnotherProject: Story = {
  ...page('/factory/invoices/requirements'),
  name: 'Switching project keeps the module',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await userEvent.click(side.getByRole('button', { name: /^Project: / }))
    const others = (await screen.findAllByRole('menuitemcheckbox')).filter(one => one.getAttribute('aria-checked') !== 'true')
    await userEvent.click(others[0]!)
    await waitFor(() => expect(getRoute().path).toMatch(/^\/factory\/(?!invoices).+\/requirements$/))
  },
}

export const Off: Story = {
  ...page('/factory/invoices', { setup: () => update(s => ({ settings: { ...s.settings, features: { ...s.settings.features, factory: { enabled: false } } } })) }),
  name: 'The factory is off',
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByText('The software factory is off')).toBeVisible() },
}

export const OnAPhone: Story = {
  ...inFrame('pages-factory-frame--home-dark', 390, 'Factory home at 390 px'),
  name: 'On a phone the sidebar is a drawer',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-frame--home-dark', (found: Document) => found.querySelector('.fac-row'))
    await expect(doc.querySelector('main.panel')!.getBoundingClientRect().right, 'the page reaches the edge of the phone').toBe(390)
    await userEvent.click(doc.querySelector<HTMLElement>('.side-toggle')!)
    await waitFor(() => expect(doc.querySelector('.side-peek .fac-switch')).not.toBeNull())
  },
}
