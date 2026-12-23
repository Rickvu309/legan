import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Computer, FactoryPhase, MachineRepository } from '../../../../../shared/index.ts'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { NO_RECORDS } from '../home/storyRecords.ts'

const meta = { title: 'Pages/Factory settings', id: 'pages-factory-settings', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const PATH = '/factory/invoices/settings'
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

export const Empty: Story = {
  ...page(PATH, { setup: () => update({ ...NO_RECORDS, computers: [] }) }),
  name: 'Nothing set up yet',
  play: async ({ canvasElement }) => {
    for (const text of ['No phases yet', 'No labels used here yet', 'No repositories yet', 'No computers yet']) await expect(await within(canvasElement).findByText(text)).toBeVisible()
  },
}

export const Worst: Story = {
  ...page(PATH, { setup: () => {
    fill()
    update(s => ({
      factoryPhases: PHASES.map((one, n) => ({ ...one, name: n % 2 ? UNBROKEN : LONG, ...(n === 2 && { start: '2027-01-20', end: '2028-02-23' }) })),
      labels: s.labels.map(one => ({ ...one, name: one.id === 'email' ? UNBROKEN : LONG })),
      projects: s.projects.map(one => one.id === 'invoices' ? { ...one, name: LONG } : one),
      computers: [{ ...STUDIO, name: LONG, repos: [repo(`github.com/${UNBROKEN}/${UNBROKEN}`)] }, { ...BOX, name: UNBROKEN }],
    }))
  } }),
  name: 'Very long names',
}

const fits = (id: string, width: number): Story => ({
  ...inFrame(id, width, `Factory settings at ${width} px`),
  name: `Nothing is cut off at ${width} px`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, (ready: Document) => ready.querySelector('.fac-set-phase'))
    const out = [...doc.querySelectorAll('.setlist-card')].flatMap(card => {
      const edge = card.getBoundingClientRect().right
      return [...card.querySelectorAll('a, button, .badge, .fac-set-wrap, .setlist-control')].filter(one => one.getBoundingClientRect().right > edge + 1)
    })
    await expect(out.map(one => one.textContent)).toEqual([])
  },
})

export const At390 = fits('pages-factory-settings--worst', 390)
export const At320 = fits('pages-factory-settings--worst', 320)
