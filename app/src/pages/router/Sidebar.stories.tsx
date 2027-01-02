import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Computer, Hub, HubUse } from '../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'
import { expectedErrors } from '../../design-system/testing/errors.ts'
import { productOf } from '../../lib/places/places.ts'
import { getRoute, navigate } from '../../lib/router.ts'
import { update } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { hubCalls } from './hubCalls.ts'

const meta = { title: 'Pages/Router', id: 'pages-router-sidebar', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const OFFICE = productOf('/workspace')!.name
const ago = (minutes: number) => new Date(Date.parse(STORY_NOW) - minutes * 60_000).toISOString()
const computer = (id: string, name: string, more: Partial<Computer> = {}): Computer => ({
  id, name, os: 'macOS 16.2', status: 'online', lastSeenAt: ago(0), detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }], repos: [], ...more,
})
const DESKTOP = computer('desktop', 'Desktop', { os: 'Ubuntu 24.04' })
const LAPTOP = computer('laptop', 'Laptop')
const STUDIO = computer('studio', 'Studio', { status: 'offline', lastSeenAt: ago(62) })
const HUB: Hub = { id: 'desktop', machine: 'desktop', on: true, address: '100.64.0.9:47820', version: null, accounts: [], callers: [] }
const used = (machine: string, name: string | null, more: Partial<HubUse> = {}): HubUse => ({ id: machine, machine, mark: `guest_${machine}`, name, state: 'answers', forms: [{ form: 'anthropic', kind: 'key' }], limited: null, ...more })

const LONG = ['Design team laptop for the winter catalogue and the spring collection', 'ProductionAndPublishingWorkstationWithALongUnbrokenComputerNameAndNoSpaces']
const TWELVE = Array.from({ length: 12 }, (_, i) => computer(`computer-${i + 1}`, `${LONG[i % 2]} ${i + 1}`, i % 4 === 3 ? { status: 'offline', lastSeenAt: ago(62) } : {}))

const opened = () => {
  const router = productOf('/router')!
  const before = router.open
  router.open = true
  return () => { router.open = before }
}
const mayHaveHubs = () => {
  const { open } = hubCalls
  hubCalls.open = async () => true
  return () => { hubCalls.open = open }
}
const noTokens = () => {
  const { used: before } = hubCalls
  hubCalls.used = async (_machine, from) => ({ from, first: null, hubs: [], rows: [] })
  return () => { hubCalls.used = before }
}
const withoutState = () => {
  const { ComputerState } = actions
  actions.ComputerState = null
  return () => { actions.ComputerState = ComputerState }
}
const shows = (computers: Computer[], { path = '/router', hubs = [], uses = [], steps = [] }: { path?: string; hubs?: Hub[]; uses?: HubUse[]; steps?: (() => () => void)[] } = {}) =>
  page(path, { setup: () => update({ computers, hubs, hubUses: uses, agentAccounts: [], agentRuns: [] }), now: atClock(STORY_NOW), beforeEach: [opened, noTokens, ...steps] })

const sidebar = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('complementary', { name: 'Router' }))
type Side = Awaited<ReturnType<typeof sidebar>>
const rows = (side: Side) => [...side.getByRole('navigation', { name: 'Router' }).querySelectorAll('a, button')].map(row => row.textContent.replace(/\s+/g, ' ').trim())
const current = (side: Side) => side.getAllByRole('link').filter(link => link.getAttribute('aria-current') === 'page').map(link => link.textContent.replace(/\s+/g, ' ').trim())

export const SidebarOneOffline: Story = {
  ...shows([DESKTOP, LAPTOP, STUDIO]),
  name: 'The sidebar with three computers, one offline, and no hubs in this workspace',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await waitFor(() => expect(rows(side)).toEqual(['Home', 'My computers', 'Desktop Online', 'Laptop Online', 'Studio Offline', 'Add computer', 'Models and permissions']))
    await expect(canvasElement.querySelector('.rail'), 'no icon strip').toBeNull()
    await expect(side.getByRole('link', { name: OFFICE })).toBeVisible()
    await expect(side.getByRole('button', { name: /^Account: / })).toBeVisible()
    await expect(side.getByRole('button', { name: 'Help' })).toBeVisible()
    await userEvent.click(side.getByRole('link', { name: OFFICE }))
    await waitFor(() => expect(canvasElement.querySelector('.rail')).not.toBeNull())
  },
}
export const SidebarDark: Story = { ...shows([DESKTOP, LAPTOP, STUDIO], { hubs: [HUB] }), name: 'The sidebar in the dark', globals: { theme: 'dark' } }

export const SidebarNoComputer: Story = {
  ...shows([]),
  name: 'The sidebar without a computer offers to add one',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await expect(rows(side)).toEqual(['Home', 'My computers', 'Add computer', 'Models and permissions'])
    await userEvent.click(side.getByRole('button', { name: 'Add computer' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeVisible())
  },
}

export const SidebarOneComputer: Story = {
  ...shows([LAPTOP], { steps: [mayHaveHubs] }),
  name: 'The sidebar has a Hub section without a hub only while the person sets one up',
  play: async ({ canvasElement }) => {
    const setUp = await within(canvasElement).findByRole('link', { name: 'Set up a hub' })
    const side = await sidebar(canvasElement)
    await expect(rows(side)).toEqual(['Home', 'My computers', 'Laptop Online', 'Add computer', 'Models and permissions'])
    await userEvent.click(setUp)
    await waitFor(() => expect(rows(side)).toEqual(['Home', 'Hub', 'Set up a hub', 'My computers', 'Laptop Online', 'Add computer', 'Models and permissions']))
    await expect(current(side)).toEqual(['Set up a hub'])
  },
}

const twelve = shows(TWELVE)
export const SidebarTwelve: Story = {
  ...twelve,
  render: () => <div style={{ height: 520 }}>{twelve.render()}</div>,
  name: 'With twelve computers and long names only the list scrolls, and each state stays in view',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    const list = side.getByRole('navigation', { name: 'Router' })
    await waitFor(() => expect(list.querySelectorAll('.pc-state')).toHaveLength(12))
    await expect(list.scrollHeight).toBeGreaterThan(list.clientHeight)
    await expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth)
    const edge = list.getBoundingClientRect().right
    for (const state of list.querySelectorAll('.pc-state')) await expect(state.getBoundingClientRect().right).toBeLessThanOrEqual(edge)
    await expect(side.getByRole('button', { name: /^Account: / }).getBoundingClientRect().bottom).toBeLessThanOrEqual(520)
  },
}

export const SidebarStateLater: Story = {
  ...shows([LAPTOP], { steps: [withoutState] }),
  name: 'A computer’s row has its name and its height before its state is known',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    const row = side.getByRole('link', { name: 'Laptop' })
    await expect(row.getBoundingClientRect().height).toBe(side.getByRole('link', { name: 'Home' }).getBoundingClientRect().height)
  },
}

export const SidebarUnreadable: Story = {
  ...shows([{ ...LAPTOP, agents: 'none' as unknown as Computer['agents'] }, DESKTOP], { path: '/router/computer/desktop', steps: [expectedErrors] }),
  name: 'A computer Legan can’t read keeps its row, and the others their state',
  play: async ({ canvasElement }) => {
    await waitFor(async () => expect(rows(await sidebar(canvasElement)).slice(2, 4)).toEqual(['Laptop', 'Desktop Online']))
  },
}

export const SidebarHub: Story = {
  ...shows([DESKTOP, LAPTOP], { hubs: [HUB] }),
  name: 'The sidebar marks the open page',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    for (const [path, row] of [['/router', 'Home'], ['/router/computer/laptop', 'Laptop Online'], ['/router/hub/desktop', 'Hub on Desktop Online'], ['/router/hub/desktop?open=hub', 'Hub on Desktop Online'], ['/router/models', 'Models and permissions'], ['/router/hub/desktop/details', 'Hub on Desktop Online'], ['/router/models', 'Models and permissions']] as const) {
      navigate(path)
      await waitFor(() => expect(current(side)).toEqual([row]))
    }
  },
}

export const SidebarUsedHub: Story = {
  ...shows([DESKTOP, LAPTOP], { path: '/router/used-hub/laptop', hubs: [HUB], uses: [used('laptop', 'Mira')] }),
  name: 'The sidebar beside another person’s hub names its owner and marks its row',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await waitFor(() => expect(rows(side).slice(0, 5)).toEqual(['Home', 'Hub', 'Hub on Desktop Online', 'Mira’s hub Online', 'My computers']))
    await expect(current(side)).toEqual(['Mira’s hub Online'])
    await userEvent.click(side.getByRole('link', { name: /^Hub on Desktop/ }))
    await waitFor(() => expect(current(side)).toEqual(['Hub on Desktop Online']))
    await userEvent.click(side.getByRole('link', { name: /^Mira’s hub/ }))
    await waitFor(() => expect(getRoute().path).toBe('/router/used-hub/laptop'))
  },
}

export const SidebarUsedHubs: Story = {
  ...shows([DESKTOP, LAPTOP, STUDIO], { path: '/router/used-hub/desktop', uses: [used('desktop', 'Mira', { state: 'silent' }), used('laptop', 'Mira', { limited: { until: ago(-90) } }), used('studio', null)] }),
  name: 'Two computers that use the same person’s hub have rows that differ, and a hub without a name says so',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await waitFor(() => expect(rows(side).slice(1, 6)).toEqual(['Hub', 'Mira’s hub for Desktop Doesn’t answer', 'Mira’s hub for Laptop Limit reached', 'Another person’s hub Not known', 'My computers']))
    const height = (role: 'link' | 'button', name: string) => side.getByRole(role, { name }).getBoundingClientRect().height
    for (const name of ['Home', 'Laptop Online', 'Another person’s hub Not known']) await expect(height('link', name), name).toBe(height('button', 'Hub'))
    for (const name of ['Mira’s hub for Desktop Doesn’t answer', 'Mira’s hub for Laptop Limit reached']) await expect(height('link', name), name).toBeGreaterThan(height('button', 'Hub'))
    await expect(current(side)).toEqual(['Mira’s hub for Desktop Doesn’t answer'])
    for (const one of side.getAllByText(/^for /)) await expect(one.scrollWidth, one.textContent).toBeLessThanOrEqual(one.clientWidth)
  },
}

const usedLong = shows([DESKTOP, LAPTOP], { path: '/router/used-hub/laptop', hubs: [HUB], uses: [used('desktop', LONG[0]!), used('laptop', LONG[0]!, { state: 'silent' })] })
export const SidebarOnUsedHub: Story = { ...usedLong, name: 'The sidebar beside another person’s hub with a long name' }
export const SidebarUsedHubLong: Story = {
  ...usedLong,
  name: 'Another person’s long name is cut before the computer that uses their hub, and the state stays in view',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    const list = side.getByRole('navigation', { name: 'Router' })
    await waitFor(() => expect(list.querySelectorAll('.pc-state')).toHaveLength(5))
    await expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth)
    const edge = list.getBoundingClientRect().right
    for (const state of list.querySelectorAll('.pc-state')) await expect(state.getBoundingClientRect().right).toBeLessThanOrEqual(edge)
    for (const one of side.getAllByText(/^for (Desktop|Laptop)$/)) await expect(one.scrollWidth, one.textContent).toBeLessThanOrEqual(one.clientWidth)
  },
}

export const SidebarOnComputer: Story = { ...shows([DESKTOP, LAPTOP], { path: '/router/computer/laptop' }), name: 'The sidebar beside a computer' }
export const SidebarOnHub: Story = { ...shows([DESKTOP, LAPTOP], { path: '/router/hub/desktop', hubs: [HUB] }), name: 'The sidebar beside a hub' }
export const SidebarOnModels: Story = { ...shows([DESKTOP, LAPTOP], { path: '/router/models' }), name: 'The sidebar beside models and permissions' }

export const SidebarByKeyboard: Story = {
  ...shows([DESKTOP, LAPTOP], { hubs: [HUB] }),
  name: 'From the sidebar to a computer and back home, by keyboard alone',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    const reached: string[] = []
    side.getByRole('button', { name: /^Search/ }).focus()
    while (reached.length < 12 && !document.activeElement!.textContent.startsWith('Laptop')) {
      await userEvent.tab()
      reached.push(document.activeElement!.textContent.replace(/\s+/g, ' ').trim())
    }
    await expect(reached).toEqual(['Home', 'Hub', 'Hub on Desktop Online', 'My computers', 'Desktop Online', 'Laptop Online'])
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(getRoute().path).toBe('/router/computer/laptop'))
    await waitFor(() => expect(current(side)).toEqual(['Laptop Online']))
    await expect(document.activeElement, 'the keyboard stays in the sidebar').toHaveTextContent('Laptop')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(getRoute().path).toBe('/router'))
    await waitFor(() => expect(current(side)).toEqual(['Home']))
  },
}

export const SidebarOnAPhone: Story = {
  ...inFrame('pages-router-sidebar--sidebar-dark', 320, 'Router’s sidebar on a phone'),
  name: 'On a phone the sidebar is a drawer that closes after a choice',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-router-sidebar--sidebar-dark', found => found.querySelector('.hubt h1') && found.querySelector('.side-toggle'))
    await userEvent.click(doc.querySelector<HTMLElement>('.side-toggle')!)
    await waitFor(() => expect(doc.querySelector('.side-peek')).not.toBeNull())
    const drawer = doc.querySelector<HTMLElement>('.side-peek')!
    await expect(drawer.getBoundingClientRect().right).toBeLessThanOrEqual(320)
    await userEvent.click(within(drawer).getByRole('link', { name: /^Laptop/ }))
    await waitFor(() => expect(doc.querySelector('.side-peek')).toBeNull())
    await expect(await within(doc.body).findByRole('heading', { level: 1, name: 'Laptop' })).toBeVisible()
  },
}

export const SidebarUsedHubOnAPhone: Story = {
  ...inFrame('pages-router-sidebar--sidebar-on-used-hub', 320, 'Another person’s hub in Router’s sidebar on a phone'),
  name: 'On a phone the drawer shows another person’s hub with its state',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-router-sidebar--sidebar-on-used-hub', found => found.querySelector('.s-page h1') && found.querySelector('.side-toggle'))
    await userEvent.click(doc.querySelector<HTMLElement>('.side-toggle')!)
    await waitFor(() => expect(doc.querySelector('.side-peek')).not.toBeNull())
    const drawer = doc.querySelector<HTMLElement>('.side-peek')!
    const row = drawer.querySelector<HTMLElement>('[aria-current="page"]')!
    await expect(row).toHaveTextContent(/Doesn’t answer$/)
    await expect(drawer.getBoundingClientRect().right).toBeLessThanOrEqual(320)
    await expect(row.querySelector('.pc-state')!.getBoundingClientRect().right).toBeLessThanOrEqual(drawer.getBoundingClientRect().right)
  },
}
