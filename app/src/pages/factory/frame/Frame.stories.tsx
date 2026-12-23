import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getRoute } from '../../../lib/router.ts'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { smallProject } from '../home/storyRecords.ts'

const meta = { title: 'Pages/Factory frame', id: 'pages-factory-frame', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const sidebar = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('complementary', { name: 'Factory' }))

export const Home: Story = {
  ...page('/factory/invoices', { setup: smallProject }),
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

export const HomeDark: Story = { ...page('/factory/invoices', { setup: smallProject }), globals: { theme: 'dark' } }

export const RecordKeepsTheSidebar: Story = {
  ...page('/requirement/REQ-1', { setup: smallProject }),
  name: 'An open requirement lists the others beside it, and the main menu is one step back',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await userEvent.click(side.getByRole('button', { name: 'Requirements, back to the main menu' }))
    await waitFor(() => expect(side.getByRole('link', { name: /^Requirements/ })).toHaveFocus())
    await expect(getRoute().path, 'the page stays open').toBe('/requirement/REQ-1')
    await userEvent.click(side.getByRole('link', { name: /^Requirements/ }))
    await expect(await side.findByRole('button', { name: 'Requirements, back to the main menu' })).toBeVisible()
  },
}

export const OldTabLink: Story = {
  ...page('/project/invoices?tab=work-orders'),
  name: 'An old project tab link opens the Factory',
  play: async () => { await waitFor(() => expect(getRoute().path).toBe('/factory/invoices/work-orders')) },
}

export const AnotherProject: Story = {
  ...page('/factory/invoices/requirements', { setup: smallProject }),
  name: 'Switching project keeps the module',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await userEvent.click(side.getByRole('button', { name: /^Project: / }))
    const others = (await screen.findAllByRole('menuitemradio')).filter(one => one.getAttribute('aria-checked') !== 'true')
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
    const { doc } = await frameReady(canvasElement, 'pages-factory-frame--home-dark', (found: Document) => found.querySelector('.fac-home-row'))
    await expect(doc.querySelector('main.panel')!.getBoundingClientRect().right, 'the page reaches the edge of the phone').toBe(390)
    await userEvent.click(doc.querySelector<HTMLElement>('.side-toggle')!)
    await waitFor(() => expect(doc.querySelector('.side-peek .fac-switch')).not.toBeNull())
    const drawer = () => within(doc.querySelector<HTMLElement>('.side-peek')!)
    await userEvent.click(drawer().getByRole('link', { name: /^Requirements/ }))
    await waitFor(() => expect(doc.querySelector('.side-peek')).toBeNull())
    await userEvent.click(doc.querySelector<HTMLElement>('.side-toggle')!)
    await waitFor(() => expect(doc.querySelector('.side-peek')).not.toBeNull())
    await userEvent.click(drawer().getByRole('button', { name: 'Requirements, back to the main menu' }))
    await expect(await drawer().findByRole('link', { name: 'Home' }), 'the drawer stays open on the main menu').toBeVisible()
  },
}

const note = () => {
  smallProject()
  update(s => ({ inbox: [{ id: 'build', issue: null, who: 'legan', kind: 'agent', line: 'Attempt 1 is ready for review', time: '2027-01-11T02:24:00.000Z', read: false, archived: false, snoozed: null, session: 'wo-wor-1' }, ...s.inbox] }))
}

export const NotificationsAndAccount: Story = {
  ...page('/factory/invoices', { setup: note }),
  name: 'Notifications, account and help are in the sidebar',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await expect(side.getByRole('button', { name: /^Account: / })).toBeVisible()
    await expect(side.getByRole('button', { name: 'Help' })).toBeVisible()
    await userEvent.click(side.getByRole('button', { name: 'Notifications, 1 unread' }))
    await userEvent.click(await screen.findByRole('link', { name: /Attempt 1 is ready for review/ }))
    await waitFor(() => expect(getRoute().path).toBe('/work-order/WO-1'))
    await expect(getState().inbox.find(one => one.id === 'build')?.read).toBe(true)
  },
}

export const OneSidebar: Story = {
  ...page('/factory/invoices', { setup: smallProject }),
  name: 'There is one sidebar, and Task app leaves the Factory and its look',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await expect(canvasElement.querySelector('.rail'), 'no icon strip').toBeNull()
    await expect(document.documentElement.dataset['look']).toBe('factory')
    await userEvent.click(side.getByRole('link', { name: 'Task app' }))
    await waitFor(() => expect(canvasElement.querySelector('.rail')).not.toBeNull())
    await expect(document.documentElement.dataset['look'], 'the look stays behind').toBeUndefined()
  },
}

export const Collapsed: Story = {
  ...page('/factory/invoices/work-orders', { setup: smallProject }),
  beforeEach: () => { localStorage.removeItem('legan.sidebar.factory.hidden') },
  name: 'Collapsed, the page takes the whole window and focus is on the button that brings the sidebar back',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    side.getByRole('link', { name: /^Work orders/ }).focus()
    await userEvent.keyboard('{Control>}.{/Control}')
    const toggle = await within(canvasElement).findByRole('button', { name: 'Expand navigation sidebar' })
    await expect(toggle).toHaveFocus()
    await waitFor(() => expect(canvasElement.querySelector('main.panel')!.getBoundingClientRect().left).toBeLessThanOrEqual(1))
    await userEvent.click(toggle)
    await expect(await within(canvasElement).findByRole('button', { name: 'Collapse navigation sidebar' })).toHaveFocus()
    await waitFor(() => expect(canvasElement.querySelector('main.panel')!.getBoundingClientRect().left).toBeGreaterThan(199))
  },
}

export const AgentBesideThePage: Story = {
  ...page('/requirement/REQ-1', { setup: smallProject }),
  name: 'The agent takes its room from the page, never from the sidebar, and closing it returns to its button',
  play: async ({ canvasElement }) => {
    await sidebar(canvasElement)
    const edges = () => ['.side', 'main.panel'].map(one => Math.round(canvasElement.querySelector(one)!.getBoundingClientRect().right))
    const [sideBefore, pageBefore] = edges()
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Agent' }))
    const panel = await screen.findByRole('complementary', { name: 'Agent' })
    await waitFor(() => expect(edges()).toEqual([sideBefore, pageBefore! - 320]))
    await expect(Math.round(panel.getBoundingClientRect().left)).toBe(pageBefore! - 320)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(within(canvasElement).getByRole('button', { name: 'Agent' })).toHaveFocus())
    await expect(edges()).toEqual([sideBefore, pageBefore])
  },
}

export const Start: Story = {
  ...page('/factory', { setup: () => localStorage.setItem('legan.factory.last', 'invoices') }),
  name: 'The bare address opens the project used last',
  play: async () => { await waitFor(() => expect(getRoute().path).toBe('/factory/invoices')) },
}

export const NoProject: Story = {
  ...page('/factory', { setup: () => update({ projects: [] }) }),
  name: 'Without a project it asks for one',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'New project' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'New project' })).toBeVisible())
  },
}

const makes = (path: string, dialog: string, name: string): Story => ({
  ...page(path),
  name,
  play: async ({ canvasElement }) => {
    await sidebar(canvasElement)
    await userEvent.keyboard('c')
    await waitFor(() => expect(screen.getByRole('dialog', { name: dialog })).toBeVisible())
    await expect(screen.queryByRole('dialog', { name: 'New issue' })).toBeNull()
  },
})

export const CMakesAWorkOrder = makes('/factory/invoices/work-orders', 'New work order', 'C on Work orders makes a work order')
export const CMakesARequirement = makes('/factory/invoices', 'New requirement', 'C on Home makes a requirement')
export const CMakesATestRun = makes('/factory/invoices/tests/runs', 'New test run', 'C on Test runs makes a test run')
export const CMakesATheme = makes('/factory/invoices/feedback/themes', 'New theme', 'C on Themes makes a theme')
export const CInSettings = makes('/factory/invoices/settings', 'New requirement', 'C in Settings makes a requirement, not an issue')
