import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import { useRef } from 'react'
import type { Computer, Hub } from '../../../../../shared/index.ts'
import { DesignSystemProvider, Frame, OverlayHost } from '../../../design-system/index.ts'
import { getRoute, hrefTo, navigate } from '../../../lib/router.ts'
import { whenText } from '../../../lib/when.ts'
import { getState, reset, update, useStore } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { data } from '../demo.ts'
import { NO_RECORDS, smallProject } from '../home/storyRecords.ts'
import { FactorySidebar } from './FactorySidebar.tsx'
import { MODULES } from './modules.ts'
import { TASK_NAME } from './paths.ts'

const meta = { title: 'Pages/Factory frame', id: 'pages-factory-frame', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const READY = data().workOrders.find(one => one.key === 'WO-2')!

const sidebar = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('complementary', { name: 'Factory' }))

export const Home: Story = {
  ...page('/factory/invoices', { setup: smallProject }),
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await expect(side.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
    await expect(side.getByRole('link', { name: /^Work orders 2 need you$/ })).toBeVisible()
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

export const DocumentsStays: Story = {
  ...page('/factory/invoices', { setup: smallProject }),
  name: 'Documents keeps its place in the sidebar when Agents or Requirements opens',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    const top = () => side.getByRole('link', { name: 'Documents' }).getBoundingClientRect().top
    const before = top()
    for (const name of ['Requirements', 'Agents']) {
      await userEvent.click(side.getByRole('link', { name: new RegExp(`^${name}`) }))
      const back = await side.findByRole('button', { name: `${name}, back to the main menu` })
      await expect(side.getByRole('link', { name: 'Documents' })).toBeVisible()
      await expect(top()).toBe(before)
      if (name === 'Requirements') await userEvent.click(back)
    }
  },
}

export const FirstRow: Story = {
  ...page('/factory/invoices/work-orders', { setup: smallProject }),
  name: 'Going into a module puts focus on its first row, also when its record is already open',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await userEvent.keyboard('gr')
    const first = async () => (await side.findAllByRole('treeitem')).find(one => !one.classList.contains('tree-section'))!
    await waitFor(async () => expect(await first()).toHaveFocus())
    const opened = getRoute().path
    await userEvent.click(side.getByRole('button', { name: 'Requirements, back to the main menu' }))
    await waitFor(() => expect(side.getByRole('link', { name: /^Requirements/ })).toHaveFocus())
    await userEvent.keyboard('gr')
    await waitFor(async () => expect(await first()).toHaveFocus())
    await expect(getRoute().path).toBe(opened)
    await userEvent.keyboard('gs')
    await waitFor(() => expect(getRoute().path, 'a shortcut wins over the row that starts with S').toBe('/factory/invoices/settings'))
  },
}

const TREE = 'legan.tree.factory.invoices.requirement'

export const BackByKey: Story = {
  ...page('/factory/invoices/settings', { setup: smallProject }),
  name: 'Escape or Left goes back from a module’s list to its row in the main menu',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    for (const key of ['{Escape}', '{ArrowLeft}']) {
      const general = await side.findByRole('link', { name: 'General' })
      general.focus()
      await userEvent.keyboard(key)
      await waitFor(() => expect(side.getByRole('link', { name: 'Settings' })).toHaveFocus())
      await expect(getRoute().path, 'the page stays').toBe('/factory/invoices/settings')
      await userEvent.click(side.getByRole('link', { name: 'Settings' }))
    }
  },
}

export const BackPastAHint: Story = {
  ...page('/factory/invoices/settings', { setup: smallProject }),
  name: 'One Escape closes a hint in a module’s menu and goes back to the main menu',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    const back = await side.findByRole('button', { name: 'Settings, back to the main menu' });
    (await side.findByRole('link', { name: 'General' })).focus()
    while (document.activeElement !== back) await userEvent.tab({ shift: true })
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Main menu')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(side.getByRole('link', { name: 'Settings' })).toHaveFocus())
    await expect(screen.queryByRole('tooltip')).toBeNull()
  },
}

export const EscapeClosesWhatIsOpenFirst: Story = {
  ...page('/requirement/REQ-1', { setup: smallProject }),
  name: 'Escape closes an open menu, the filter or the agent before it goes back, and Left folds a section first',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    const drilled = () => expect(side.getByRole('button', { name: 'Requirements, switch module' })).toBeVisible()
    const row = async () => (await side.findAllByRole('treeitem')).find(one => !one.classList.contains('tree-section'))!
    try {
      await userEvent.click(side.getByRole('button', { name: 'Requirements, switch module' }))
      await screen.findByRole('menu', { name: 'Switch module' })
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('menu', { name: 'Switch module' })).toBeNull())
      await drilled()
      await userEvent.click(side.getByRole('button', { name: 'View and filter' }));
      (await row()).focus()
      await userEvent.keyboard('{Escape}{Escape}')
      await waitFor(() => expect(side.queryByRole('textbox', { name: 'Filter by title' })).toBeNull())
      await drilled()
      await userEvent.click(within(canvasElement).getByRole('button', { name: 'Agent' }))
      await screen.findByRole('complementary', { name: 'Agent' })
      const section = side.getAllByRole('treeitem')[0]!
      section.focus()
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Agent' })).toBeNull())
      await drilled()
      side.getAllByRole('treeitem')[0]!.focus()
      await userEvent.keyboard('{ArrowLeft}')
      await waitFor(() => expect(side.getAllByRole('treeitem')[0]).toHaveAttribute('aria-expanded', 'false'))
      await drilled()
      await userEvent.keyboard('{ArrowLeft}')
      await waitFor(() => expect(side.getByRole('link', { name: /^Requirements/ })).toHaveFocus())
    } finally {
      localStorage.removeItem(TREE)
    }
  },
}

export const SwitchModule: Story = {
  ...page('/requirement/REQ-1', { setup: smallProject }),
  name: 'The module’s name opens every other module, Settings and the way out',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await expect(side.queryByRole('link', { name: TASK_NAME }), 'only pinned in the main list').toBeNull()
    await userEvent.click(side.getByRole('button', { name: 'Requirements, switch module' }))
    const menu = within(await screen.findByRole('menu', { name: 'Switch module' }))
    await expect(menu.getAllByRole('menuitem')).toHaveLength(11)
    await userEvent.click(menu.getByRole('menuitem', { name: /^Work orders/ }))
    await waitFor(() => expect(getRoute().path).toBe('/factory/invoices/work-orders'))
  },
}

export const NeedsYou: Story = {
  ...page('/factory/invoices/documents', { setup: smallProject }),
  name: 'Needs you opens over the page, is walked with the arrows, and gives focus back',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await userEvent.keyboard('gn')
    const list = within(await screen.findByRole('dialog', { name: 'Needs you' }))
    const rows = list.getAllByRole('link')
    await expect(rows.map(one => one.textContent)).toEqual(['Send one reminder three days before the due dateWork orders / WO-1 / Build it again', `${READY.title}Work orders / WO-2 / Build it`, 'Late payment reportBlueprints / BP-2 / Approve revision 2', 'All on Home'])
    await waitFor(() => expect(rows[0]).toHaveFocus())
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}')
    await expect(rows[3]).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(side.getByRole('button', { name: /^Needs you/ })).toHaveFocus())
    await expect(getRoute().path, 'the page stays').toBe('/factory/invoices/documents')
    await userEvent.keyboard('gn')
    await userEvent.click(await screen.findByRole('link', { name: 'All on Home' }))
    await waitFor(() => expect(within(canvasElement).getByRole('heading', { name: 'Needs you' })).toHaveFocus())
  },
}

export const NothingNeedsYou: Story = {
  ...page('/factory/invoices/work-orders', { setup: () => update(NO_RECORDS) }),
  name: 'With nothing to do, Needs you says so and has no number',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await userEvent.click(side.getByRole('button', { name: 'Needs you' }))
    await waitFor(() => expect(screen.getByRole('status', { name: 'Nothing needs you' })).toHaveFocus())
  },
}

const LONG = 'Nhắc khách hàng thanh toán hóa đơn trước ngày đến hạn cho toàn bộ chi nhánh miền Trung và Tây Nguyên'

export const LongProjectName: Story = {
  ...page('/factory/invoices', { setup: () => {
    smallProject()
    update(s => ({ projects: s.projects.map(one => one.id === 'invoices' ? { ...one, name: LONG } : one) }))
  } }),
  name: 'A long project name is cut before the bell and shown whole in the list',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    const name = side.getByRole('button', { name: `Project: ${LONG}` })
    await expect(name.getBoundingClientRect().right).toBeLessThanOrEqual(side.getByRole('button', { name: /^Notifications/ }).getBoundingClientRect().left)
    await userEvent.click(name)
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: LONG })).toBeVisible())
  },
}

export const FindAProject: Story = {
  ...page('/factory/invoices/tests', { setup: smallProject }),
  name: 'A project is found by typing, and Enter opens it in the same module',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await userEvent.click(side.getByRole('button', { name: /^Project: / }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Find a project…' })).toHaveFocus())
    await userEvent.keyboard('house{Enter}')
    await waitFor(() => expect(getRoute().path).toMatch(/^\/factory\/(?!invoices).+\/tests$/))
  },
}

const EXTRA = ['Payment policies', 'Email templates', 'Portal design', 'Client interviews', 'Release checks', 'Integrations']

export const FourteenModules: Story = {
  render: () => <Fourteen />,
  beforeEach: () => {
    reset()
    smallProject()
    document.documentElement.dataset['look'] = 'factory'
    return () => { delete document.documentElement.dataset['look'] }
  },
  name: 'With fourteen modules only the list scrolls, and Settings and the person stay in view',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    const list = canvasElement.querySelector('.fac-scroll')!
    await expect(list.scrollHeight).toBeGreaterThan(list.clientHeight)
    for (const name of ['Settings', TASK_NAME]) await expect(side.getByRole('link', { name }).getBoundingClientRect().bottom).toBeLessThanOrEqual(520)
    await expect(side.getByRole('button', { name: /^Account: / }).getBoundingClientRect().bottom).toBeLessThanOrEqual(520)
    await expect(side.getByRole('link', { name: 'Integrations' })).toBeInTheDocument()
  },
}

function Fourteen() {
  const project = useStore(s => s.projects.find(one => one.id === 'invoices'))!
  const work = MODULES.find(one => one.id === 'feedback')!
  const modules = [...MODULES, ...EXTRA.map(label => ({ ...work, id: label as typeof work.id, label }))]
  const entering = useRef(null)
  return (
    <DesignSystemProvider people={[]} agent={getState().agent} routeHref={hrefTo}>
      <OverlayHost>
        <div style={{ height: 520 }}>
          <Frame><FactorySidebar project={project} module="work-orders" current={null} waiting={[]} running={0} main={false} entering={entering} onMain={() => {}} onOpen={() => {}} onLink={() => {}} modules={modules} /></Frame>
        </div>
      </OverlayHost>
    </DesignSystemProvider>
  )
}

export const KeepsItsPlace: Story = {
  ...page('/requirement/REQ-1', { setup: () => {
    smallProject()
    update(s => ({ requirements: s.requirements!.map(one => one.key === 'REQ-1' ? { ...one, body: Array.from({ length: 60 }, (_, n) => ({ id: `long${n}`, type: 'p' as const, text: `Line ${n + 1} of a long requirement.` })) } : one) }))
  } }),
  name: 'A document is where you left it after a look at another module and Back',
  play: async ({ canvasElement }) => {
    await sidebar(canvasElement)
    const text = () => canvasElement.querySelector('.doc-scroll')!
    await waitFor(() => expect(text().scrollHeight).toBeGreaterThan(text().clientHeight + 400))
    text().scrollTop = 400
    await waitFor(() => expect(text().scrollTop).toBe(400))
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    await userEvent.keyboard('gw')
    await waitFor(() => expect(getRoute().path).toBe('/factory/invoices/work-orders'))
    history.back()
    await waitFor(() => expect(getRoute().path).toBe('/requirement/REQ-1'))
    await waitFor(() => expect(text().scrollTop).toBe(400))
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

export const LostProject: Story = {
  ...page('/factory/no-such-project', { setup: smallProject }),
  name: 'A project that is gone leads back into the Factory',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Project not found')).toBeVisible()
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Back to Factory' }))
    await waitFor(() => expect(getRoute().path).toMatch(/^\/factory\/[^/]+$/))
    await sidebar(canvasElement)
  },
}

export const Unread: Story = {
  ...page('/factory/invoices', { setup: () => {
    note()
    update(s => ({ inbox: [{ ...s.inbox[0]!, id: 'older', line: 'Attempt 1 has started', session: 'wo-wor-1', kind: 'agent', read: true }, ...s.inbox] }))
  } }),
  name: 'The bell shows all news or only what is unread',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await userEvent.click(side.getByRole('button', { name: 'Notifications, 1 unread' }))
    const panel = within(await screen.findByRole('dialog', { name: 'Notifications' }))
    await userEvent.click(panel.getByRole('tab', { name: 'Unread' }))
    await waitFor(() => expect(panel.getByRole('tab', { name: 'Unread' })).toHaveAttribute('aria-selected', 'true'))
    await userEvent.click(panel.getByRole('button', { name: 'Mark all as read' }))
    await waitFor(() => expect(panel.getByText('Nothing unread'), 'the panel has finished opening').toBeVisible())
    await userEvent.click(panel.getByRole('tab', { name: 'All' }))
    await expect((await panel.findAllByRole('link')).length).toBeGreaterThan(0)
  },
}

const off = () => update(s => ({ settings: { ...s.settings, features: { ...s.settings.features, factory: { enabled: false } } } }))
export const Off: Story = {
  ...page('/factory/invoices/tests', { setup: off }),
  name: 'The Factory is off: the switch turns it on and the page asked for opens, with Undo',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('heading', { name: 'Factory is off' })).toBeVisible()
    await expect(await canvas.findByText(/A build needs a Mac or a Linux computer you own, with Claude Code or Codex signed in\.$/)).toBeVisible()
    await userEvent.click(await canvas.findByRole('switch', { name: 'Enable Factory' }))
    await expect(await canvas.findByRole('complementary', { name: 'Factory' })).toBeVisible()
    await expect(getRoute().path).toBe('/factory/invoices/tests')
    await waitFor(() => expect(screen.getByText('Factory enabled')).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await expect(await canvas.findByRole('heading', { name: 'Factory is off' })).toBeVisible()
  },
}

export const OffDark: Story = { ...page('/factory', { setup: off }), globals: { theme: 'dark' } }

const member = (factory: boolean, open = true) => update(s => ({
  workspace: { ...s.workspace, name: 'Studio', isShared: true, role: 'Member' },
  session: { ...s.session, me: 'hp' },
  people: s.people.map(p => ({ ...p, role: p.id === 'ln' ? 'Admin' : 'Member' })),
  workspaceInvites: false, workspaceFactory: factory, workspaceFactoryMembers: open,
}))

export const OffAskSomeone: Story = {
  ...page('/factory/invoices', { setup: () => member(false) }),
  name: 'A Member without Factory opening a Factory link reads who can turn it on for them',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('heading', { name: 'You don’t have Factory' })).toBeVisible()
    await expect(canvas.getByText('Ask the Owner or an Admin of Studio to turn it on for you.')).toBeVisible()
    await expect(canvas.getByText('Owner')).toBeVisible()
    const admin = canvas.getByText('Lan Nguyễn')
    await expect(admin).toBeVisible()
    await expect(admin.closest('.setlist-card')!.clientWidth).toBeGreaterThanOrEqual(admin.scrollWidth)
    await expect(canvas.getByText('Admin')).toBeVisible()
    await expect(canvas.getByRole('link', { name: 'Back to Office' })).toHaveAttribute('href', hrefTo('/workspace'))
    await expect(canvas.queryByText(/Factory is off|settings/)).toBeNull()
    await expect(canvas.queryByRole('switch')).toBeNull()
  },
}

export const OffClosedWorkspace: Story = {
  ...page('/factory/invoices', { setup: () => member(false, false) }),
  name: 'While the workspace can’t give Factory to Members, the page says only the Owner can use it',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('heading', { name: 'You don’t have Factory' })).toBeVisible()
    await expect(canvas.getByText('In Studio, only the Owner can use Factory for now.')).toBeVisible()
    await expect(canvas.getByText('Owner')).toBeVisible()
    await expect(canvas.queryByText('Admin')).toBeNull()
    await expect(canvas.getByRole('link', { name: 'Back to Office' })).toBeVisible()
  },
}

export const OffAskOwner: Story = {
  ...page('/factory', { setup: () => { member(true); off() } }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Ask the Owner to turn it on for Studio.')).toBeVisible()
    await expect(canvas.getByText('Owner')).toBeVisible()
    await expect(canvas.queryByText('Admin')).toBeNull()
    await expect(canvas.queryByRole('switch')).toBeNull()
    await expect(canvas.getByRole('link', { name: 'Back to Office' })).toBeVisible()
  },
}

export const OffNoContacts: Story = {
  ...page('/factory', { setup: () => {
    member(false)
    update(s => ({ people: s.people.filter(p => p.id === s.session.me) }))
  } }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Ask the Owner or an Admin of Studio to turn it on for you.')).toBeVisible()
    await expect(canvas.queryByText(/^(Admin|Owner)$/)).toBeNull()
    await expect(canvas.getByRole('link', { name: 'Back to Office' })).toBeVisible()
  },
}

export const OffManyContacts: Story = {
  ...page('/factory', { setup: () => {
    member(false)
    update(s => ({ people: s.people.map(p => ({ ...p, role: 'Admin', name: p.id === 'mv' ? 'Đặng Thị Ngọc Hân Nguyễn Thị Phương Thảo' : p.name })) }))
  } }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Đặng Thị Ngọc Hân Nguyễn Thị Phương Thảo')).toBeVisible()
    await expect(canvas.getAllByText('Admin')).toHaveLength(2)
    await expect(canvas.getByRole('link', { name: 'Back to Office' })).toBeVisible()
  },
}

export const TurnedOffWhileInFactory: Story = {
  ...page('/factory/invoices/tests', { setup: () => member(true) }),
  name: 'A Member in Factory whose Factory is turned off lands on the page that says so, and the same address comes back when it is on again',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('complementary', { name: 'Factory' })).toBeVisible()
    update(s => ({ composerDrafts: { ...s.composerDrafts, 'factory:new:requirement': 'Export invoices as CSV' } }))
    update({ workspaceFactory: false })
    await expect(await canvas.findByRole('heading', { name: 'You don’t have Factory' })).toBeVisible()
    await expect(canvas.getByText('Ask the Owner or an Admin of Studio to turn it on for you.')).toBeVisible()
    await expect(getRoute().path).toBe('/factory/invoices/tests')
    await expect(getState().composerDrafts['factory:new:requirement']).toBe('Export invoices as CSV')
    update({ workspaceFactory: true })
    await expect(await canvas.findByRole('complementary', { name: 'Factory' })).toBeVisible()
  },
}

const LAPTOP: Computer = { id: 'mach_laptop', name: 'Laptop', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-24T10:00:00.000Z', runnerVersion: '0.2.58', updateAvailable: false, agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null, problem: 'signed_out' }] }
const HUB: Hub = { id: 'desk', machine: 'mach_desk', on: true, address: '100.64.0.9:47820', version: null, accounts: [{ id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }], callers: [{ join: 'j1', machine: LAPTOP.id, name: 'Laptop', state: 'joined', refusal: null, lastUsedAt: null }] }

export const OffThroughHub: Story = {
  ...page('/factory/invoices', { setup: () => { off(); update({ computers: [LAPTOP, { ...LAPTOP, id: 'mach_desk', name: 'Desktop' }], agentAccounts: [], aiSources: [], hubs: [HUB] }) } }),
  name: 'The Factory is off and a hub works: no sign-in is asked for',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(/A build can use the hub on Desktop, and Claude Code needs no sign-in for it\.$/)).toBeVisible()
    await expect(within(canvasElement).queryByText(/signed in/)).toBeNull()
  },
}

export const Theme: Story = {
  ...page('/factory/invoices', { setup: smallProject }),
  name: 'The account menu sets the theme in the Factory',
  play: async ({ canvasElement }) => {
    const before = getState().settings.preferences.theme
    const side = await sidebar(canvasElement)
    await userEvent.click(side.getByRole('button', { name: /^Account: / }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Theme' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Dark' }))
    await waitFor(() => expect(getState().settings.preferences.theme).toBe('Dark'))
    update(s => ({ settings: { ...s.settings, preferences: { ...s.settings.preferences, theme: before } } }))
  },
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
  update(s => ({ inbox: [{ id: 'build', issue: null, who: 'legan', kind: 'agent', line: 'Attempt 1 is ready for review', at: '2027-01-11T02:24:00.000Z', read: false, archived: false, snoozed: null, session: 'wo-wor-1' }, ...s.inbox] }))
}

export const NotificationsAndAccount: Story = {
  ...page('/factory/invoices', { setup: note }),
  name: 'Notifications, account and help are in the sidebar',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await expect(side.getByRole('button', { name: /^Account: / })).toBeVisible()
    await expect(side.getByRole('button', { name: 'Help' })).toBeVisible()
    await userEvent.click(side.getByRole('button', { name: 'Notifications, 1 unread' }))
    const news = await screen.findByRole('link', { name: /Attempt 1 is ready for review/ })
    await expect(news).toHaveTextContent(whenText('2027-01-11T02:24:00.000Z', { short: true }))
    await waitFor(() => expect(news, 'ready for the keyboard').toHaveFocus())
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(getRoute().path).toBe('/work-order/WO-1'))
    await expect(getState().inbox.find(one => one.id === 'build')?.read).toBe(true)
  },
}

export const OneSidebar: Story = {
  ...page('/factory/invoices', { setup: smallProject }),
  name: 'There is one sidebar, and its last link leaves the Factory and its look',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await expect(canvasElement.querySelector('.rail'), 'no icon strip').toBeNull()
    await expect(document.documentElement.dataset['look']).toBe('factory')
    await userEvent.click(side.getByRole('link', { name: TASK_NAME }))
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

const AGENT_WIDTH = 'legan.pane.factory-agent'

export const AgentWidth: Story = {
  ...page('/requirement/REQ-1', { setup: () => { localStorage.removeItem(AGENT_WIDTH); smallProject() } }),
  name: 'The agent panel is resized by keys or dragging, keeps its width, and leaves the record room to read',
  play: async ({ canvasElement }) => {
    await sidebar(canvasElement)
    const edge = () => screen.findByRole('separator', { name: 'Resize agent panel' })
    const panel = () => Math.round(screen.getByRole('complementary', { name: 'Agent' }).getBoundingClientRect().width)
    const record = () => canvasElement.querySelector('main.panel')!.getBoundingClientRect()
    try {
      await userEvent.click(within(canvasElement).getByRole('button', { name: 'Agent' }));
      (await edge()).focus()
      await expect(panel()).toBe(320)
      await userEvent.keyboard('{ArrowLeft}')
      await waitFor(() => expect(panel()).toBe(328))
      const { left: x, top: y } = (await edge()).getBoundingClientRect()
      fireEvent.pointerDown(await edge(), { pointerId: 1, button: 0, clientX: x, clientY: y })
      fireEvent.pointerMove(await edge(), { pointerId: 1, clientX: x - 32, clientY: y })
      fireEvent.pointerUp(await edge(), { pointerId: 1, clientX: x - 32, clientY: y })
      await waitFor(() => expect(panel()).toBe(360))
      await waitFor(() => expect(Math.round(record().right), 'the page gives the room').toBe(innerWidth - 360))
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('separator', { name: 'Resize agent panel' })).toBeNull())
      await userEvent.click(within(canvasElement).getByRole('button', { name: 'Agent' }));
      (await edge()).focus()
      await expect(panel(), 'the width is kept').toBe(360)
      await userEvent.keyboard('{End}')
      await waitFor(() => expect(panel()).toBeGreaterThan(360))
      await waitFor(() => expect(record().width).toBeGreaterThanOrEqual(480))
      fireEvent.doubleClick(await edge())
      await waitFor(() => expect(panel()).toBe(320))
    } finally {
      localStorage.removeItem(AGENT_WIDTH)
    }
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

const rulesOf = (list: CSSRuleList): CSSRule[] => [...list].flatMap(rule => rule instanceof CSSStyleRule || !('cssRules' in rule) ? [rule] : rulesOf(rule.cssRules as CSSRuleList))
const pinHover = () => {
  const sheet = document.createElement('style')
  sheet.textContent = [...document.styleSheets].flatMap(one => rulesOf(one.cssRules)).filter(rule => rule.cssText.includes(':hover')).map(rule => rule.cssText.replaceAll(':hover', '[data-hovered]')).join('\n')
  document.head.append(sheet)
  return () => {
    sheet.remove()
    for (const el of document.querySelectorAll('[data-hovered]')) el.removeAttribute('data-hovered')
  }
}
const painted = (row: HTMLElement) => {
  const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d')!
  const layers = [getComputedStyle(row, '::before').backgroundColor]
  for (let el: HTMLElement | null = row; el; el = el.parentElement) layers.push(getComputedStyle(el).backgroundColor)
  for (const color of layers.reverse()) {
    pen.fillStyle = color
    pen.fillRect(0, 0, 1, 1)
  }
  return pen.getImageData(0, 0, 1, 1).data[0]!
}
const twoGreys = async (hovered: HTMLElement, selected: HTMLElement) => {
  const rest = painted(hovered)
  hovered.setAttribute('data-hovered', '')
  await waitFor(() => expect(hovered.getAnimations({ subtree: true })).toHaveLength(0))
  const hover = painted(hovered)
  const current = painted(selected)
  await expect(Math.abs(hover - rest), 'a hovered row leaves the sidebar').toBeGreaterThanOrEqual(6)
  await expect(Math.abs(current - hover), 'a hovered row is not the selected one').toBeGreaterThanOrEqual(6)
}

export const HoverIsNotSelected: Story = {
  ...page('/factory/invoices/work-orders', { setup: smallProject }),
  name: 'A hovered row does not look like the selected one',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    const unpin = pinHover()
    try {
      const hovered = await side.findByRole('link', { name: /^Blueprints/ })
      const selected = side.getByRole('link', { name: /^Work orders/ })
      await twoGreys(hovered, selected)
      await waitFor(() => expect(getComputedStyle(hovered).color).toBe(getComputedStyle(selected).color))
      navigate('/requirement/REQ-1')
      const rows = await side.findAllByRole('treeitem')
      await waitFor(() => expect(side.getByRole('treeitem', { selected: true })).toBeVisible())
      const open = side.getByRole('treeitem', { selected: true })
      await twoGreys(rows.find(one => one !== open && !one.classList.contains('tree-section'))!, open)
    } finally {
      unpin()
    }
  },
}

export const HoverIsNotSelectedDark: Story = { ...HoverIsNotSelected, name: 'A hovered row does not look like the selected one, dark', globals: { theme: 'dark' } }
