import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Computer } from '../../../../../shared/index.ts'
import { backToTop } from '../../../design-system/testing/backToTop.ts'
import { update, type AppState } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { smallProject } from '../home/storyRecords.ts'

const meta = { title: 'Pages/Factory frame, worst case', id: 'pages-factory-frame-worst-case', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const DAY = 86_400_000

const note = (n: number, more: Partial<AppState['inbox'][number]> = {}): AppState['inbox'][number] => ({
  id: `note-${n}`, issue: null, who: 'legan', kind: 'agent', line: `Attempt ${n} is ready for review`, time: new Date(Date.now() - n * 600_000).toISOString(), read: false, archived: false, snoozed: null, session: 'wo-wor-1', ...more,
})

const withNotes = (inbox: () => AppState['inbox']) => page('/factory/invoices', { setup: () => { smallProject(); update({ inbox: inbox() }) } })

const sidebar = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('complementary', { name: 'Factory' }))

async function openNotes(canvasElement: HTMLElement, bell: string | RegExp) {
  await userEvent.click((await sidebar(canvasElement)).getByRole('button', { name: bell }))
  const panel = within(await screen.findByRole('dialog', { name: 'Notifications' }))
  await waitFor(() => expect(panel.getByRole('heading', { name: 'Notifications' })).toBeVisible())
  return panel
}

export const TwentyFiveNotifications: Story = {
  ...withNotes(() => Array.from({ length: 25 }, (_, i) => note(i + 1))),
  name: 'Every one of 25 unread notifications can be reached from the bell',
  play: async ({ canvasElement }) => {
    const panel = await openNotes(canvasElement, 'Notifications, 25 unread')
    const more = panel.queryByRole('button', { name: /^Show all/ })
    if (more) await userEvent.click(more)
    await expect(panel.getAllByRole('link', { name: /^.*Attempt \d+ is ready for review/ })).toHaveLength(25)
    const links = panel.getAllByRole('link')
    links.at(-1)!.scrollIntoView({ block: 'end' })
    const box = screen.getByRole('dialog', { name: 'Notifications' }).getBoundingClientRect()
    for (const [what, part] of [['the heading', panel.getByRole('heading', { name: 'Notifications' })], ['the last one', links.at(-1)!]] as const) {
      const { top, bottom } = part.getBoundingClientRect()
      await expect(top, `${what} is inside the popover`).toBeGreaterThanOrEqual(box.top)
      await expect(bottom, `${what} is inside the popover`).toBeLessThanOrEqual(box.bottom)
    }
    await backToTop(links[0]!)
  },
}

export const SnoozedStaysAway: Story = {
  ...withNotes(() => [note(1, { read: true }), note(2, { snoozed: new Date(Date.now() + DAY).toISOString() })]),
  name: 'A snoozed notification stays out of the list until its time, as the bell says',
  play: async ({ canvasElement }) => {
    const panel = await openNotes(canvasElement, 'Notifications')
    await expect(panel.getByText('Attempt 1 is ready for review')).toBeVisible()
    await expect(panel.queryByText('Attempt 2 is ready for review'), 'the snoozed one').toBeNull()
  },
}

export const NewsOfThisProjectOnly: Story = {
  ...page('/factory/invoices', { setup: () => {
    smallProject()
    update(({ projects, workOrders, workAttempts }) => {
      const [order, attempt] = [workOrders!.find(one => one.key === 'WO-1')!, workAttempts!.find(one => one.session === 'wo-wor-1')!]
      return {
        projects: [...projects, { ...projects.find(one => one.id === 'invoices')!, id: 'payroll', name: 'Payroll' }],
        workOrders: [...workOrders!, { ...order, id: 'wor-payroll', key: 'WO-90', project: 'payroll' }],
        workAttempts: [...workAttempts!, { ...attempt, id: 'wor-payroll:1', order: 'wor-payroll', project: 'payroll', session: 'wo-payroll' }],
        inbox: [note(1), note(2, { line: 'Payroll export is ready for review', session: 'wo-payroll' })],
      }
    })
  } }),
  name: 'The bell of a project leaves out the news about work orders of another project',
  play: async ({ canvasElement }) => {
    const panel = await openNotes(canvasElement, /^Notifications/)
    await expect(panel.getByRole('link', { name: /Attempt 1 is ready for review/ })).toBeVisible()
    await expect(panel.queryByText('Payroll export is ready for review'), 'news of the other project').toBeNull()
    await expect((await sidebar(canvasElement)).getByRole('button', { name: /^Notifications/ })).toHaveAccessibleName('Notifications, 1 unread')
  },
}

const PROJECTS = ['Cổng thông tin khách hàng doanh nghiệp có vốn đầu tư nước ngoài, năm tài chính 2026', 'Cổng thông tin khách hàng doanh nghiệp có vốn đầu tư nước ngoài, năm tài chính 2027'] as const

export const ProjectsThatDifferAtTheEnd: Story = {
  ...page('/factory/invoices', { setup: () => {
    smallProject()
    update(({ projects }) => {
      const first = projects.find(one => one.id === 'invoices')!
      return { projects: [{ ...first, name: PROJECTS[0] }, { ...first, id: 'invoices-next', name: PROJECTS[1] }, ...projects.filter(one => one.id !== 'invoices')] }
    })
  } }),
  name: 'Two projects whose names differ only at the end can be told apart in the list',
  play: async ({ canvasElement }) => {
    await userEvent.click((await sidebar(canvasElement)).getByRole('button', { name: `Project: ${PROJECTS[0]}` }))
    for (const name of PROJECTS) {
      const label = (await screen.findByRole('menuitemradio', { name })).querySelector('.menu-item-label')!
      await expect(label.scrollWidth, `${name} is not cut`).toBeLessThanOrEqual(label.clientWidth)
    }
  },
}

const COMPUTER: Computer = {
  id: 'mach_long', name: 'Máy tính của Nguyễn Thị Hồng Nhung ở phòng Kỹ thuật tầng 12, Bartholomew-Fitzgeralds-MacBook-Pro-16.local', os: 'macOS 16.2', status: 'online', lastSeenAt: null, runnerVersion: '0.3.0', updateAvailable: false, agents: [], repos: [],
}

const AGENT = 'button[aria-label="Agent"]'

const CREATE = 'button[aria-label="New requirement"]'

const inHead = (root: ParentNode, button: string) => root.querySelector<HTMLElement>(`.fac-module > .panel-head ${button}`)

const nameOf = (root: ParentNode) => root.querySelector<HTMLElement>('.fac-module > .panel-head .crumb-label[aria-current]')

async function isSquare(root: ParentNode, button: string) {
  const { width, height } = inHead(root, button)!.getBoundingClientRect()
  await expect(height, 'the button is drawn').toBeGreaterThan(20)
  await expect(Math.abs(width - height), `${width} by ${height} is the full square`).toBeLessThan(1)
}

export const AgentBesideALongName: Story = {
  ...page('/factory/invoices/settings/computers/mach_long', { setup: () => {
    smallProject()
    update({ computers: [COMPUTER], agentAccounts: [] })
  } }),
  name: 'The agent button keeps its full square beside a very long computer name',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(nameOf(canvasElement)).toHaveTextContent(COMPUTER.name))
    await isSquare(canvasElement, AGENT)
  },
}

const agentAt = (width: number): Story => ({
  ...inFrame('pages-factory-frame-worst-case--agent-beside-a-long-name', width, `A computer with a very long name at ${width} px`),
  name: `The same agent button at ${width} px`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-frame-worst-case--agent-beside-a-long-name', found => nameOf(found)?.textContent === COMPUTER.name)
    const { scrollWidth, clientWidth } = nameOf(doc)!
    await expect(scrollWidth, 'the name wants more room than there is').toBeGreaterThan(clientWidth)
    await isSquare(doc, AGENT)
  },
})

export const AgentBesideALongNameAt390 = agentAt(390)
export const AgentBesideALongNameAt320 = agentAt(320)

export const CreateInALongProject: Story = {
  ...page('/factory/invoices/requirements', { setup: () => {
    smallProject()
    update(({ projects }) => ({ requirements: [], projects: projects.map(one => one.id === 'invoices' ? { ...one, name: PROJECTS[0] } : one) }))
  } }),
  name: 'Create stands beside the agent button in a project with a very long name',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(inHead(canvasElement, CREATE)).toBeVisible())
    await isSquare(canvasElement, AGENT)
  },
}

const createAt = (width: number): Story => ({
  ...inFrame('pages-factory-frame-worst-case--create-in-a-long-project', width, `Requirements at ${width} px`),
  name: `Create and the agent button keep their full square at ${width} px`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-frame-worst-case--create-in-a-long-project', found => inHead(found, CREATE))
    await isSquare(doc, CREATE)
    await isSquare(doc, AGENT)
  },
})

export const CreateInALongProjectAt390 = createAt(390)
export const CreateInALongProjectAt320 = createAt(320)

const MANY = 200

export const LowScreen: Story = {
  ...page('/requirement/REQ-1', { setup: () => {
    smallProject()
    update(s => ({ requirements: [...s.requirements!, ...Array.from({ length: MANY }, (_, i) => ({ ...s.requirements![0]!, id: `low-${i}`, key: `REQ-${i + 100}`, title: `Requirement ${i + 1}`, order: i + 1000 }))] }))
  } }),
  name: 'A project with 200 requirements',
}

const LOW = 'pages-factory-frame-worst-case--low-screen'

const lowAt = (width: number, height: number): Story => ({
  render: () => <iframe title={`Requirements at ${width} by ${height} px`} src={`iframe.html?id=${LOW}&viewMode=story`} style={{ display: 'block', width, height, border: 0 }} />,
  name: `The list in the sidebar and all around it can be reached at ${width} by ${height} px`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, LOW, found => found.querySelector('.side-toggle'))
    await userEvent.click(doc.querySelector<HTMLElement>('.side-toggle')!)
    const drawer = await waitFor(() => {
      const found = doc.querySelector<HTMLElement>('.side-peek')
      if (!found) throw new Error('The sidebar is not open yet')
      return found
    })
    const list = () => drawer.querySelector('.fac-scroll')!
    const reached = async (what: string, one: Element) => {
      one.scrollIntoView({ block: 'nearest' })
      const { top, bottom } = one.getBoundingClientRect()
      await expect(top, `${what} is in view`).toBeGreaterThanOrEqual(-1)
      await expect(bottom, `${what} is in view`).toBeLessThanOrEqual(height + 1)
    }
    const inList = async (what: string, one: Element) => {
      await reached(what, one)
      const box = list().getBoundingClientRect(), row = one.getBoundingClientRect()
      await expect(row.top, `${what} is inside the list`).toBeGreaterThanOrEqual(box.top - 1)
      await expect(row.bottom, `${what} is inside the list`).toBeLessThanOrEqual(box.bottom + 1)
    }
    await expect(list().clientHeight, 'the list shows a few rows').toBeGreaterThanOrEqual(120)
    const tree = within(drawer).getByRole('tree')
    await inList('the first requirement', within(tree).getAllByRole('treeitem')[1]!)
    list().scrollTop = list().scrollHeight
    await waitFor(() => expect(within(tree).getByRole('treeitem', { name: new RegExp(`^Requirement ${MANY}\\b`) })).toBeInTheDocument())
    await inList('the last requirement', within(tree).getByRole('treeitem', { name: new RegExp(`^Requirement ${MANY}\\b`) }))
    await reached('the account', within(drawer).getByRole('button', { name: /^Account: / }))
    await userEvent.click(within(drawer).getByRole('button', { name: 'Requirements, back to the main menu' }))
    await inList('the last module', await within(drawer).findByRole('link', { name: /^Feedback/ }))
    await reached('Settings', within(drawer).getByRole('link', { name: 'Settings' }))
  },
})

export const LowScreenAt683 = lowAt(683, 325)
export const LowScreenAt720 = lowAt(720, 390)
