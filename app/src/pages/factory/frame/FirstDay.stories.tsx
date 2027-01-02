import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, Computer, MachineRepository } from '../../../../../shared/index.ts'
import { getRoute } from '../../../lib/router.ts'
import { getState, update } from '../../../lib/store.ts'
import { scriptRuns } from '../../assist/testing/runs.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { access } from '../api.ts'
import { smallProject } from '../home/storyRecords.ts'

const meta = { title: 'Pages/Factory first day', id: 'pages-factory-first-day', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const HOME = '/factory/invoices'
const PORTAL = 'github.com/kestrel/client-portal'
const ASK = 'Ask Legan about this project'

const portal: MachineRepository = { key: PORTAL, name: 'client-portal', defaultBranch: 'main', host: 'github', checks: [{ name: 'npm test', command: 'npm test' }] }
const studio = (more: Partial<Computer> = {}): Computer => ({
  id: 'mach_studio', name: 'Studio Mac', os: 'macOS 16.2', status: 'online', lastSeenAt: new Date().toISOString(), detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }], repos: [portal], ...more,
})
const signedIn = (): AgentAccount => ({ id: 'acc-studio', machine: 'mach_studio', agent: 'claude', method: 'claude.ai', plan: 'Max', label: 'l…h@kestrel.example', state: 'ready', connectedAt: new Date().toISOString(), checkedAt: null, expiresAt: null })

const project = (computers: Computer[], accounts: AgentAccount[] = []) => () => {
  smallProject()
  update({ workOrders: [], computers, agentAccounts: accounts })
}

const connect = () => update({ computers: [studio()], agentAccounts: [signedIn()] })

const noProjects = () => update({ projects: [] })

const serverRuns = () => {
  const taken = () => Promise.resolve({})
  scriptRuns({ start: taken, stop: taken, answer: taken, rerun: taken } as unknown as Parameters<typeof scriptRuns>[0])
  return () => scriptRuns(null)
}

const closed = () => {
  const before = access.answer
  access.answer = async () => ({ enabled: true, mayBuild: false })
  return () => { access.answer = before }
}

const inPage = (canvasElement: HTMLElement) => within(within(canvasElement).getByRole('main'))
const steps = (canvasElement: HTMLElement) => within(canvasElement).findByRole('region', { name: 'Before Legan can build' })

export const FirstScreen: Story = {
  ...page('/factory', { setup: noProjects }),
  name: 'A workspace without projects says what Factory does and takes the first name there',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('heading', { name: 'Start your first project' })).toBeVisible()
    const main = inPage(canvasElement)
    await expect(main.getByText('You describe a change, an agent builds it on your computer, and you review it before it becomes a pull request.')).toBeVisible()
    const form = within(canvasElement.querySelector<HTMLElement>('.fac-first')!)
    await expect(form.getAllByRole('textbox')).toHaveLength(1)
    await expect(form.getAllByRole('button')).toHaveLength(1)
    const side = within(canvas.getByRole('complementary', { name: 'Factory' }))
    const places = within(side.getByRole('list', { name: 'In every project' }))
    await expect(places.getByText('Requirements')).toBeVisible()
    await expect(places.queryByRole('link')).toBeNull()
    const name = main.getByRole('textbox', { name: 'Project name' })
    await expect(name).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(await main.findByRole('alert')).toHaveTextContent('Enter a name for the project.')
    await userEvent.type(name, 'Tidewater Kayaks{Enter}')
    await waitFor(() => expect(getRoute().path).toBe('/factory/tidewater-kayaks'))
    await expect(getState().projects.map(one => one.name)).toEqual(['Tidewater Kayaks'])
    await waitFor(() => expect(canvas.getByRole('heading', { name: 'What’s next for Tidewater Kayaks?' })).toHaveFocus())
  },
}

export const FirstScreenAtRest: Story = page('/factory', { setup: noProjects })

export const FirstScreenDark: Story = { ...page('/factory', { setup: noProjects }), globals: { theme: 'dark' } }

export const FirstScreenOnAPhone: Story = {
  ...inFrame('pages-factory-first-day--first-screen-at-rest', 390, 'On a phone'),
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-factory-first-day--first-screen-at-rest', found => found.querySelector('main input'))
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(win.innerWidth)
  },
}

export const NewProjectAsksTwoThings: Story = {
  ...page(HOME, { setup: smallProject }),
  name: 'New project in Factory asks for a name, and a summary if the person likes',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: /^Project:/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'New project' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New project' }))
    await expect(dialog.getAllByRole('textbox')).toHaveLength(2)
    await userEvent.type(dialog.getByRole('textbox', { name: 'Project name' }), 'Spring booking page')
    await userEvent.type(dialog.getByRole('textbox', { name: 'Summary (optional)' }), 'Trips people can book')
    await userEvent.click(dialog.getByRole('button', { name: 'Create project' }))
    await waitFor(() => expect(getRoute().path).toBe('/factory/spring-booking-page'))
    await expect(getState().projects.find(one => one.id === 'spring-booking-page')).toMatchObject({ summary: 'Trips people can book', status: 'backlog', priority: 'none', lead: null })
  },
}

export const NothingConnected: Story = {
  ...page(HOME, { setup: project([]) }),
  name: 'Home says what is missing before a build, and each step goes away once it is true',
  play: async ({ canvasElement }) => {
    const part = within(await steps(canvasElement))
    await expect(part.getByRole('status')).toHaveTextContent('Connect a computer to start.')
    await expect(part.getAllByText('Waiting for a computer')).toHaveLength(2)
    await userEvent.click(part.getByRole('button', { name: 'Add computer, Computer' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Add computer' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    update({ computers: [studio({ repos: [] })] })
    await waitFor(() => expect(part.getByRole('button', { name: /, Repository$/ })).toBeVisible())
    await expect(part.getByText('Studio Mac is online')).toBeVisible()
    connect()
    await waitFor(() => expect(within(canvasElement).queryByRole('region', { name: 'Before Legan can build' })).toBeNull())
    await expect(inPage(canvasElement).getByText('Everything a build needs is set up.')).toBeInTheDocument()
  },
}

export const NothingConnectedAtRest: Story = page(HOME, { setup: project([]) })

export const NothingConnectedDark: Story = { ...page(HOME, { setup: project([]) }), globals: { theme: 'dark' } }

export const NothingConnectedOnAPhone: Story = {
  ...inFrame('pages-factory-first-day--nothing-connected-at-rest', 390, 'On a phone'),
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-factory-first-day--nothing-connected-at-rest', found => found.querySelector('.fac-home-setup button'))
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(win.innerWidth)
  },
}

export const NoRepository: Story = {
  ...page(HOME, { setup: project([studio({ repos: [] })], [signedIn()]) }),
  name: 'A computer without a repository hands out the command that adds one',
  play: async ({ canvasElement }) => {
    const part = within(await steps(canvasElement))
    await userEvent.click(await part.findByRole('button', { name: 'Add repository, Repository' }))
    const how = within(await screen.findByRole('dialog', { name: 'Add repository' }))
    await expect(how.getByText(/repo add \./)).toBeInTheDocument()
  },
}

export const BuildingNotOpen: Story = {
  ...page(HOME, { setup: project([studio()], [signedIn()]), beforeEach: closed }),
  name: 'Where building isn’t open yet, Home says so and who opens it',
  play: async ({ canvasElement }) => {
    const part = within(await steps(canvasElement))
    await expect(part.getByRole('status')).toHaveTextContent('Building isn’t open for your account yet.')
    await expect(part.getByText('Not open yet')).toBeVisible()
    await expect(part.getByText('Legan opens it by invitation.')).toBeVisible()
  },
}

export const SendWithoutAComputer: Story = {
  ...page(HOME, { setup: project([]), beforeEach: serverRuns }),
  name: 'Send without a computer keeps the words in place and says why, until one comes online',
  play: async ({ canvasElement }) => {
    const main = inPage(canvasElement)
    const box = await main.findByRole('textbox', { name: ASK })
    await userEvent.type(box, 'Add a booking form{Enter}')
    const why = await main.findByText('Connect a computer so Legan can do this work.')
    await expect(why).toBeVisible()
    await expect(box).toHaveValue('Add a booking form')
    await expect(within(canvasElement).queryByRole('complementary', { name: 'Agent' })).toBeNull()
    await expect(screen.queryByRole('alert')).toBeNull()
    await expect(within(why.parentElement!).getByRole('button', { name: 'Add computer' })).toBeVisible()
    connect()
    await waitFor(() => expect(main.queryByText('Connect a computer so Legan can do this work.')).toBeNull())
    await userEvent.type(box, '{Enter}')
    await expect(await within(canvasElement).findByRole('complementary', { name: 'Agent' })).toBeVisible()
    await expect(box).not.toBeInTheDocument()
  },
}

export const SendWithoutAComputerAtRest: Story = {
  ...page(HOME, { setup: project([]), beforeEach: serverRuns }),
  play: async ({ canvasElement }) => {
    await userEvent.type(await inPage(canvasElement).findByRole('textbox', { name: ASK }), 'Add a booking form{Enter}')
    await expect(await inPage(canvasElement).findByText('Connect a computer so Legan can do this work.')).toBeVisible()
  },
}
