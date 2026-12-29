import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { placesTag, productOf, readPlaces } from '../../lib/places/places.ts'
import { getState, update } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { page, pageParameters } from '../StoryPage.tsx'

const SITE = 'https://site.example.com'

const servedAs = (product: string) => () => {
  const other = (key: string) => (key === product ? location.origin : `https://${key}.example.com`)
  document.head.insertAdjacentHTML('beforeend', `<meta name="legan-other-address" content="${SITE} ${other('elsewhere')}">${placesTag({ task: other('task'), factory: other('factory') })}`)
  const tags = [...document.head.children].slice(-2)
  readPlaces()
  return () => {
    for (const tag of tags) tag.remove()
    readPlaces()
  }
}

const openMenu = async (root: HTMLElement, name: RegExp) => {
  await userEvent.click(await within(root).findByRole('button', { name }))
  return within(await screen.findByRole('menu'))
}

const fits = (item: HTMLElement) => expect(item.scrollWidth, 'nothing is cut off').toBeLessThanOrEqual(item.clientWidth)

const meta = {
  title: 'Pages/Workspace/Workspace menu',
  id: 'pages-workspace-menu',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const InTask: Story = {
  ...page('/workspace', { beforeEach: servedAs('task') }),
  name: 'The first entry leads to the page to choose a product',
  play: async ({ canvasElement }) => {
    const menu = await openMenu(canvasElement, /Workspace menu/)
    const first = menu.getAllByRole('menuitem')[0]!
    await waitFor(() => expect(first).toBeVisible())
    await expect(first).toHaveTextContent('Switch product' + productOf('/workspace')!.name)
    await expect(document.title).toBe('Legan Office')
    await fits(first)
  },
}

export const InFactory: Story = {
  ...page('/factory/invoices', { beforeEach: servedAs('factory') }),
  name: 'In the Factory, the account at the bottom opens the same menu',
  play: async ({ canvasElement }) => {
    const menu = await openMenu(canvasElement, /^Account: /)
    const first = menu.getAllByRole('menuitem')[0]!
    await waitFor(() => expect(first).toBeVisible())
    await expect(first).toHaveTextContent('Switch product' + productOf('/factory')!.name)
    await expect(document.title).toBe('Legan Factory')
    await fits(first)
  },
}

export const OneAddress: Story = {
  ...page('/workspace'),
  name: 'Where everything is at one address, there is no page to choose and no entry for it',
  play: async ({ canvasElement }) => {
    const menu = await openMenu(canvasElement, /Workspace menu/)
    await waitFor(() => expect(menu.getByRole('menuitem', { name: /^Preferences/ })).toBeVisible())
    await expect(menu.queryByRole('menuitem', { name: /Switch product/ })).toBeNull()
  },
}

const LONG_TEAM = 'Phòng tư vấn thuế và giao dịch liên kết cho khách hàng doanh nghiệp có vốn đầu tư nước ngoài tại Việt Nam'
const longTeam = () => update(s => ({ teams: s.teams.map(t => t.id === 'mkt' ? { ...t, name: LONG_TEAM } : t) }))

async function keepsLimits() {
  const menu = await screen.findByRole('menu')
  await waitFor(() => expect(menu).toBeVisible())
  const box = menu.closest<HTMLElement>('.popover')!
  const { minWidth, maxWidth } = getComputedStyle(box)
  const room = innerWidth - 16
  await expect({ smallest: parseFloat(minWidth), largest: parseFloat(maxWidth) }).toEqual({ smallest: Math.min(229, room), largest: Math.min(400, room) })
  await expect(box.offsetWidth).toBeGreaterThanOrEqual(Math.min(229, room))
  await expect(box.offsetWidth).toBeLessThanOrEqual(Math.min(400, room))
}

const width = (name: string, path: string, open: (canvasElement: HTMLElement) => Promise<void>, setup?: () => void, then?: () => Promise<void>): Story => ({
  ...page(path, setup && { setup }),
  name,
  play: async ({ canvasElement }) => {
    await open(canvasElement)
    await keepsLimits()
    await then?.()
  },
})

const press = (name: string | RegExp) => async (canvasElement: HTMLElement) => {
  await userEvent.click((await within(canvasElement).findAllByRole('button', { name }))[0]!)
}

export const TeamPage = width('The menu of a team page keeps the smallest and largest width of a menu', '/team/mkt', press('Team options'))
export const SidebarTeam = width('The menu of a team in the sidebar keeps the smallest and largest width of a menu', '/workspace', press('Team menu'))
export const Workspace = width('The workspace menu keeps the smallest and largest width of a menu', '/workspace', press(/Workspace menu/))
export const NewIssueTeam = width('The team menu of a new issue keeps the smallest and largest width, also with a long name', '/issues', async canvasElement => {
  await within(canvasElement).findAllByRole('button', { name: 'New issue' })
  actions.newIssue?.({ team: 'mkt' })
  const form = within(await screen.findByRole('dialog', { name: 'New issue' }))
  await userEvent.click(form.getByRole('button', { name: getState().teams.find(t => t.id === 'mkt')!.key }))
}, longTeam, async () => {
  const row = screen.getByRole('menuitemradio', { name: new RegExp(`^${LONG_TEAM}`) })
  const key = within(row).getByText(getState().teams.find(t => t.id === 'mkt')!.key)
  await expect(key.getBoundingClientRect().right, 'the team’s key stays in its row').toBeLessThanOrEqual(row.getBoundingClientRect().right)
})
