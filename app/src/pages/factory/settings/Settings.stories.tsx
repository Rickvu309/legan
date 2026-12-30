import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Computer, FactoryPhase, MachineRepository } from '../../../../../shared/index.ts'
import { getRoute, navigate } from '../../../lib/router.ts'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { TASK_NAME } from '../frame/paths.ts'
import { NO_RECORDS, smallProject } from '../home/storyRecords.ts'

const meta = { title: 'Pages/Factory settings', id: 'pages-factory-settings', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const GENERAL = '/factory/invoices/settings'
const PATH = `${GENERAL}/phases`
const LABELS = `${GENERAL}/labels`
const LONG = 'Kiểm thử cùng nhân viên kế toán và mười hai khách hàng đầu tiên trước khi mở cho tất cả mọi người'
const UNBROKEN = 'Giai_đoạn_không_có_khoảng_trắng_nào_cả_để_ngắt_dòng_dù_màn_hình_chỉ_rộng_ba_trăm_hai_mươi_điểm_ảnh'

const phase = (n: number, start: string | null, end: string | null, more: Partial<FactoryPhase> = {}): FactoryPhase => ({ id: `p${n}`, project: 'invoices', name: `Phase ${n}`, start, end, order: n, ...more })
const PHASES = [phase(1, '2026-12-02', '2026-12-29'), phase(2, '2026-12-30', '2027-01-26'), phase(3, '2027-01-27', '2027-02-23'), phase(4, null, null, { name: 'Later' })]

const repo = (key: string, more: Partial<MachineRepository> = {}): MachineRepository => ({ key, name: key, defaultBranch: 'main', host: 'github', checks: [{ name: 'test', command: 'npm test' }, { name: 'lint', command: 'npm run lint' }], ...more })
const STUDIO: Computer = {
  id: 'mach_studio', name: 'Studio Mac', os: 'macOS 16.2', status: 'online', lastSeenAt: '2027-01-13T02:00:00.000Z', agents: [],
  repos: [repo('github.com/kestrel/client-portal'), repo('github.com/kestrel/handbook', { checks: [] })], commands: true, runnerVersion: '0.3.0', updateAvailable: false,
}
const BOX: Computer = { ...STUDIO, id: 'mach_box', name: 'Build box', os: 'Ubuntu 24.04', status: 'offline', repos: [repo('github.com/kestrel/client-portal', { problem: 'Its folder was moved or deleted.' })] }

const fill = () => update(s => ({ factoryPhases: PHASES, computers: [STUDIO, BOX], workOrders: (s.workOrders ?? []).map((one, n) => ({ ...one, labels: n ? ['email'] : ['email', 'invoice'] })) }))
const named = (): string[] => (getState().factoryPhases ?? []).toSorted((a, b) => a.order - b.order).map(one => one.name)
const found = (id: string) => getState().factoryPhases?.find(one => one.id === id)

export const Filled: Story = {
  ...page(PATH, { setup: fill }),
  name: 'The phase that holds today is current',
  play: async ({ canvasElement }) => {
    const row = await within(canvasElement).findByRole('listitem', { current: true })
    await expect(within(row).getByRole('button', { name: 'Phase 2, rename' })).toBeVisible()
    await expect(within(canvasElement).getByText('Phase 2 is the current phase. 13 days left.')).toBeVisible()
  },
}

export const Dark: Story = { ...page(PATH, { setup: fill }), globals: { theme: 'dark' } }

export const FirstPhase: Story = {
  ...page(PATH, { setup: () => update({ factoryPhases: [] }) }),
  name: 'The first phase starts today, and its name is ready to type',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Add phase' }))
    const input = await within(canvasElement).findByRole('textbox', { name: 'Phase name' })
    await waitFor(() => expect(input).toHaveFocus())
    await userEvent.keyboard('Beta{Enter}')
    await waitFor(() => expect(getState().factoryPhases).toMatchObject([{ name: 'Beta', start: '2027-01-13', end: '2027-02-09' }]))
    await waitFor(() => expect(within(canvasElement).getByRole('button', { name: 'Beta, rename' })).toHaveFocus())
  },
}

const pickEnd = async (canvasElement: HTMLElement, name: string, day: string) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: new RegExp(`^End date of ${name}`) }))
  await userEvent.click(await screen.findByRole('button', { name: day }))
  await userEvent.click(screen.getByRole('button', { name: 'Set date' }))
}

export const LaterEnd: Story = {
  ...page(PATH, { setup: fill }),
  name: 'A later end shows what moves, and moves it only when told',
  play: async ({ canvasElement }) => {
    await pickEnd(canvasElement, 'Phase 2', 'January 31, 2027')
    const ask = await within(canvasElement).findByRole('group', { name: 'To make room, 1 later phase moves' })
    await expect(ask).toHaveTextContent('Feb 1 – Feb 28')
    await expect(found('p3')?.start).toBe('2027-01-27')
    await userEvent.click(within(ask).getByRole('button', { name: 'Move 1 phase' }))
    await waitFor(() => expect(found('p3')).toMatchObject({ start: '2027-02-01', end: '2027-02-28' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(found('p3')?.start).toBe('2027-01-27'))
  },
}

export const EndBeforeStart: Story = {
  ...page(PATH, { setup: fill }),
  name: 'An end before the start is refused with a day to choose',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: /^Start date of Phase 2/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Next month' }))
    await userEvent.click(await screen.findByRole('button', { name: 'January 31, 2027' }))
    await userEvent.click(screen.getByRole('button', { name: 'Set date' }))
    await expect(await within(canvasElement).findByRole('alert')).toHaveTextContent('Choose Jan 26, 2027 or earlier')
    await expect(found('p2')?.start).toBe('2026-12-30')
  },
}

export const Reorder: Story = {
  ...page(PATH, { setup: fill }),
  name: 'Alt and an arrow move a phase, and focus stays on it',
  play: async ({ canvasElement }) => {
    const grip = await within(canvasElement).findByRole('button', { name: 'Reorder Later' })
    grip.focus()
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
    await waitFor(() => expect(named()).toEqual(['Phase 1', 'Phase 2', 'Later', 'Phase 3']))
    await waitFor(() => expect(within(canvasElement).getByRole('button', { name: 'Reorder Later' })).toHaveFocus())
  },
}

export const ArchiveAndRestore: Story = {
  ...page(PATH, { setup: fill }),
  name: 'An archived phase moves to Past and can come back',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Actions for Phase 3' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }))
    await userEvent.click(await canvas.findByRole('radio', { name: 'Past 2' }))
    await userEvent.click(await canvas.findByRole('button', { name: 'Restore Phase 3' }))
    await waitFor(() => expect(found('p3')?.archivedAt).toBeNull())
  },
}

const main = (canvasElement: HTMLElement) => within(canvasElement.querySelector<HTMLElement>('main')!)
const sidebar = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('complementary', { name: 'Factory' }))
const project = () => getState().projects.find(one => one.id === 'invoices')

export const Second: Story = {
  ...page('/factory/invoices/work-orders', { setup: fill }),
  name: 'Settings opens its pages in the sidebar, and the main menu is one step back',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await userEvent.click(side.getByRole('link', { name: 'Settings' }))
    await waitFor(() => expect(side.getByRole('link', { name: 'General' })).toHaveFocus())
    await expect(getRoute().path).toBe(GENERAL)
    for (const [name, path] of [['Phases', PATH], ['Labels', LABELS], ['Computers', `${GENERAL}/computers`]] as const) {
      await userEvent.click(side.getByRole('link', { name }))
      await waitFor(() => expect(main(canvasElement).getByRole('heading', { level: 1, name })).toBeVisible())
      await expect(getRoute().path).toBe(path)
      await expect(side.getByRole('link', { name })).toHaveAttribute('aria-current', 'page')
    }
    const out = side.getAllByRole('link').filter(one => !(one.getAttribute('href') ?? '').includes('/factory/'))
    await expect(out.map(one => one.textContent), 'one way out').toEqual([`${TASK_NAME} settings`])
    await expect(out[0]!.getAttribute('href')).toMatch(/\/settings\/preferences$/)
    await userEvent.click(side.getByRole('button', { name: 'Settings, back to the main menu' }))
    await waitFor(() => expect(side.getByRole('link', { name: 'Settings' })).toHaveFocus())
    await expect(getRoute().path, 'the page stays open').toBe(`${GENERAL}/computers`)
    await userEvent.click(side.getByRole('link', { name: 'Settings' }))
    await expect(await side.findByRole('link', { name: 'General' })).toHaveAttribute('aria-current', 'page')
  },
}

export const General: Story = {
  ...page(GENERAL, { setup: fill }),
  name: 'A finished edit is saved once, Escape puts it back, and Undo works',
  play: async ({ canvasElement }) => {
    const summary = await main(canvasElement).findByRole('textbox', { name: 'Summary' })
    const before = project()?.summary
    await userEvent.clear(summary)
    await userEvent.type(summary, 'Not this{Escape}')
    await expect(summary).toHaveValue(before)
    await expect(project()?.summary).toBe(before)
    await userEvent.clear(summary)
    await userEvent.type(summary, '  Chase open invoices  {Enter}')
    await waitFor(() => expect(project()?.summary).toBe('Chase open invoices'))
    await waitFor(() => expect(screen.getByText('Summary updated')).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(summary).toHaveValue(before))
    await expect(project()?.summary).toBe(before)
    const name = main(canvasElement).getByRole('textbox', { name: 'Project name' })
    const called = project()?.name
    await userEvent.clear(name)
    await userEvent.tab()
    await waitFor(() => expect(name, 'a project keeps a name').toHaveValue(called))
    await expect(project()?.name).toBe(called)
  },
}

export const GeneralNameTooLong: Story = {
  ...page(GENERAL, { setup: fill }),
  name: 'A project name over the limit stays in the field and is not saved',
  play: async ({ canvasElement }) => {
    const name = await main(canvasElement).findByRole('textbox', { name: 'Project name' })
    const called = project()?.name
    await userEvent.clear(name)
    await userEvent.paste('Plan '.repeat(120))
    await userEvent.tab()
    await expect(await main(canvasElement).findByRole('alert')).toHaveTextContent('This name is too long to save. The most is 500 characters.')
    await expect(name).toHaveValue('Plan '.repeat(120))
    await expect(project()?.name).toBe(called)
  },
}

export const RepositoryForChats: Story = {
  ...page(GENERAL, { setup: fill }),
  name: 'The repository that chats read is chosen, and Undo takes it back',
  play: async ({ canvasElement }) => {
    const key = getState().computers!.flatMap(one => one.repos ?? [])[0]!.key
    const pick = await main(canvasElement).findByRole('button', { name: /^Read in chats/ })
    await expect(pick).toHaveTextContent('No repository')
    await userEvent.click(pick)
    await userEvent.click(await screen.findByRole('menuitemradio', { name: key.replace('github.com/', '') }))
    await waitFor(() => expect(project()?.repository).toBe(key))
    await waitFor(() => expect(main(canvasElement).getByRole('button', { name: /^Read in chats/ })).toHaveTextContent(key.replace('github.com/', '')))
    await waitFor(() => expect(screen.getByText('Chats read this repository')).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(project()?.repository).toBe(null))
  },
}

export const GeneralDark: Story = { ...page(GENERAL, { setup: fill }), globals: { theme: 'dark' } }

export const Labels: Story = {
  ...page(LABELS, { setup: fill }),
  name: 'Labels: the most used first, and a label can be found, made and changed without leaving the Factory',
  play: async ({ canvasElement }) => {
    const rows = () => main(canvasElement).queryAllByRole('button').filter(one => one.classList.contains('setlist-row')).map(one => one.textContent)
    await waitFor(() => expect(rows()[0]).toMatch(/^Email/))
    await expect(rows().at(-1)).toMatch(/Unused here$/)
    const find = main(canvasElement).getByRole('searchbox', { name: 'Find a label' })
    await userEvent.type(find, 'zzz')
    await expect(await main(canvasElement).findByText('No labels match “zzz”')).toBeVisible()
    await userEvent.click(main(canvasElement).getByRole('button', { name: 'Clear' }))
    await waitFor(() => expect(find).toHaveFocus())
    await expect(rows().length).toBeGreaterThan(1)
    const leaves = (inside: HTMLElement) => [...inside.querySelectorAll('a[href]')].map(one => one.getAttribute('href') ?? '').filter(href => !href.includes('/factory/'))
    await userEvent.click(main(canvasElement).getByRole('button', { name: 'New label' }))
    const fresh = await screen.findByRole('dialog', { name: 'New label' })
    await expect(leaves(fresh), 'the form leads nowhere else').toEqual([])
    await userEvent.type(within(fresh).getByRole('textbox', { name: /^Name/ }), 'Urgent')
    await userEvent.click(within(fresh).getByRole('button', { name: 'Create label' }))
    await waitFor(() => expect(getState().labels.some(one => one.name === 'Urgent')).toBe(true))
    await userEvent.click(await main(canvasElement).findByRole('button', { name: /^Urgent/ }))
    const edit = await screen.findByRole('dialog', { name: 'Edit label' })
    await expect(leaves(edit), 'neither does editing').toEqual([])
    const name = within(edit).getByRole('textbox', { name: /^Name/ })
    await userEvent.clear(name)
    await userEvent.type(name, 'Soon')
    await userEvent.click(within(edit).getByRole('button', { name: 'Save' }))
    await expect(await main(canvasElement).findByRole('button', { name: /^Soon/ })).toBeVisible()
    await expect(getRoute().path).toBe(LABELS)
    await expect(leaves(canvasElement.querySelector<HTMLElement>('main')!), 'nor the page').toEqual([])
  },
}

export const LabelsDark: Story = { ...page(LABELS, { setup: fill }), globals: { theme: 'dark' } }

export const ReviewLimit: Story = {
  ...page(GENERAL, { setup: fill }),
  name: 'How many results may wait for review is 3 until it is changed',
  play: async ({ canvasElement }) => {
    const limit = await main(canvasElement).findByRole('button', { name: /^Results waiting for review/ })
    await expect(limit).toHaveTextContent('3')
    await expect(main(canvasElement).getByText('When this many results wait for your review, work orders in line don’t start.')).toBeVisible()
    await userEvent.click(limit)
    await expect(await screen.findAllByRole('menuitemradio')).toHaveLength(20)
    await userEvent.click(screen.getByRole('menuitemradio', { name: '5' }))
    await waitFor(() => expect(getState().projects.find(one => one.id === 'invoices')?.reviewLimit).toBe(5))
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(limit).toHaveTextContent('3'))
  },
}

export const Empty: Story = {
  ...page(GENERAL, { setup: () => update({ ...NO_RECORDS, computers: [], labels: [] }) }),
  name: 'Nothing set up yet',
  play: async ({ canvasElement }) => {
    for (const [path, text] of [[GENERAL, 'No repositories yet'], [PATH, 'No phases yet'], [LABELS, 'No labels yet'], [`${GENERAL}/nothing`, 'Page not found']] as const) {
      navigate(path)
      await waitFor(() => expect(main(canvasElement).getByText(text)).toBeVisible())
    }
  },
}

const worst = () => {
  fill()
  update(s => ({
    factoryPhases: PHASES.map((one, n) => ({ ...one, name: n % 2 ? UNBROKEN : LONG, ...(n === 2 && { start: '2027-01-20', end: '2028-02-23' }) })),
    labels: s.labels.map(one => ({ ...one, name: one.id === 'email' ? UNBROKEN : LONG })),
    projects: s.projects.map(one => one.id === 'invoices' ? { ...one, name: LONG } : one),
    computers: [{ ...STUDIO, name: LONG, repos: [repo(`github.com/${UNBROKEN}/${UNBROKEN}`)] }, { ...BOX, name: UNBROKEN }],
  }))
}

export const Worst: Story = { ...page(PATH, { setup: worst }), name: 'Very long names, phases' }
export const WorstGeneral: Story = { ...page(GENERAL, { setup: worst }), name: 'Very long names, general' }
export const WorstLabels: Story = { ...page(LABELS, { setup: worst }), name: 'Very long names, labels' }

const fits = (id: string, width: number, row: string): Story => ({
  ...inFrame(id, width, `Factory settings at ${width} px`),
  name: `${id.split('--')[1]} is not cut off at ${width} px`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, (ready: Document) => ready.querySelector(row))
    const out = [...doc.querySelectorAll('.setlist-card')].flatMap(card => {
      const edge = card.getBoundingClientRect().right
      return [...card.querySelectorAll('a, button, input, .badge, .fac-set-wrap, .setlist-control')].filter(one => one.getBoundingClientRect().right > edge + 1)
    })
    await expect(out.map(one => one.textContent)).toEqual([])
  },
})

export const At390 = fits('pages-factory-settings--worst', 390, '.fac-set-phase')
export const At320 = fits('pages-factory-settings--worst', 320, '.fac-set-phase')
export const GeneralAt390 = fits('pages-factory-settings--worst-general', 390, '.fac-set-detail')
export const GeneralAt320 = fits('pages-factory-settings--worst-general', 320, '.fac-set-detail')
export const LabelsAt390 = fits('pages-factory-settings--worst-labels', 390, '.fac-set-dot')
export const LabelsAt320 = fits('pages-factory-settings--worst-labels', 320, '.fac-set-dot')

const hideModule = (id: string) => update(s => ({
  projects: s.projects.map(one => one.id === 'invoices' ? { ...one, factoryModules: { order: [id], hidden: [id] } } : one),
}))

export const HiddenWork: Story = {
  ...page('/factory/invoices', { setup: () => {
    update(NO_RECORDS)
    hideModule('work-orders')
  } }),
  name: 'New work in a hidden module appears on Home and in Needs you',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const side = within(await canvas.findByRole('complementary', { name: 'Factory' }))
    await expect(side.queryByRole('link', { name: /^Work orders/ })).toBeNull()
    smallProject()
    const home = within(await canvas.findByRole('region', { name: 'Needs you' }))
    await expect(home.getByRole('link', { name: /WO-1/ })).toBeVisible()
    await userEvent.keyboard('gw')
    await expect(getRoute().path).toBe('/factory/invoices')
    await userEvent.click(side.getByRole('button', { name: /^Needs you/ }))
    const list = within(await screen.findByRole('dialog', { name: 'Needs you' }))
    await userEvent.click(list.getByRole('link', { name: /Work orders \/ WO-1/ }))
    await waitFor(() => expect(getRoute().path).toBe('/work-order/WO-1'))
  },
}

export const HiddenPage: Story = {
  ...page('/requirement/REQ-1', { setup: smallProject }),
  name: 'A hidden module keeps its open page and stays out of the switcher',
  play: async ({ canvasElement }) => {
    const side = within(await within(canvasElement).findByRole('complementary', { name: 'Factory' }))
    const button = await side.findByRole('button', { name: 'Requirements, switch module' })
    hideModule('requirements')
    await userEvent.click(button)
    const menu = within(await screen.findByRole('menu', { name: 'Switch module' }))
    await expect(menu.queryByRole('menuitem', { name: /^Requirements/ })).toBeNull()
    await expect(getRoute().path).toBe('/requirement/REQ-1')
    await userEvent.click(menu.getByRole('menuitem', { name: /^Home/ }))
    await waitFor(() => expect(getRoute().path).toBe('/factory/invoices'))
  },
}

const MODULE_PAGE = `${GENERAL}/modules`

export const Modules: Story = {
  ...page(MODULE_PAGE, { setup: smallProject }),
  name: 'A module moves across groups and Undo restores the order',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const grip = await canvas.findByRole('button', { name: 'Reorder Documents' })
    await expect(canvas.getAllByRole('switch')).toHaveLength(7)
    const names = [...canvasElement.querySelectorAll('.fac-set-module > span:not([class])')].map(name => Math.round(name.getBoundingClientRect().left))
    await expect(names).toHaveLength(7)
    await expect(new Set(names).size, 'names start on one line').toBe(1)
    grip.focus()
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
    await waitFor(() => expect(project()?.factoryModules?.order[0]).toBe('documents'))
    await waitFor(() => expect(grip).toHaveFocus())
    const side = await sidebar(canvasElement)
    await expect(side.getByRole('link', { name: 'Documents' })).toBeVisible()
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(side.getByRole('link', { name: /^Agents/ })).toBeVisible())
  },
}

export const WaitingModule: Story = {
  ...page(MODULE_PAGE, { setup: smallProject }),
  name: 'Cancel or confirm hiding a module with waiting work',
  play: async ({ canvasElement }) => {
    const toggle = await within(canvasElement).findByRole('switch', { name: 'Show Work orders' })
    await userEvent.click(toggle)
    const question = within(await screen.findByRole('dialog', { name: 'Hide Work orders?' }))
    await waitFor(() => expect(question.getByText('2 things need you in Work orders. They stay on Home and in Needs you.')).toBeVisible())
    await userEvent.click(question.getByRole('button', { name: 'Cancel' }))
    await expect(toggle).toBeChecked()
    await userEvent.click(toggle)
    await userEvent.click(await screen.findByRole('button', { name: 'Hide' }))
    await waitFor(() => expect(toggle).not.toBeChecked())
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(toggle).toBeChecked())
  },
}

export const LaterChange: Story = {
  ...page(MODULE_PAGE, { setup: smallProject }),
  name: 'Undo explains why a newer module setting stays',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('switch', { name: 'Show Blueprints' }))
    await waitFor(() => expect(screen.getByText('1 thing needs you in Blueprints. It stays on Home and in Needs you.')).toBeVisible())
    await userEvent.click(await screen.findByRole('button', { name: 'Hide' }))
    await waitFor(() => expect(canvas.getByRole('switch', { name: 'Show Blueprints' })).not.toBeChecked())
    hideModule('tests')
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(screen.getByText('This setting changed again, so it stays as it is.')).toBeVisible())
    await expect(canvas.getByRole('switch', { name: 'Show Tests' })).not.toBeChecked()
  },
}

export const CustomModules: Story = {
  ...page('/factory/invoices', { setup: () => {
    smallProject()
    update(s => ({ projects: s.projects.map(one => one.id === 'invoices' ? { ...one, factoryModules: { order: ['work-orders', 'documents', 'requirements', 'blueprints', 'agents', 'tests', 'feedback'], hidden: ['tests', 'feedback'] } } : one) }))
  } }),
  name: 'Work orders first with Tests and Feedback hidden',
}

export const ShortPhaseName: Story = {
  ...page(PATH, { setup: () => update({ factoryPhases: [phase(1, null, null, { name: 'A' }), phase(2, null, null, { name: LONG })] }) }),
  name: 'A one-letter phase name beside a long name',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const short = await c.findByRole('button', { name: 'A, rename' })
    const long = c.getByRole('button', { name: LONG + ', rename' })
    const box = short.getBoundingClientRect()
    await expect(box.width).toBeGreaterThanOrEqual(box.height)
    await expect(box.left).toBeCloseTo(long.getBoundingClientRect().left)
  },
}
