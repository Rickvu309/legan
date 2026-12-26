import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { OtherFits, WorkFits, WorkOrdersView } from '../../../../../shared/index.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { demoOrders } from '../demoOrders.ts'
import { smallProject } from '../home/storyRecords.ts'
import { sampleAttempt } from './samples.ts'
import { DEFAULT_VIEW } from './view.ts'

const meta = { title: 'Pages/Work order views', id: 'pages-work-order-views', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const COUNT = `${demoOrders().workOrders.length} work orders`

const showing = (view: Partial<WorkOrdersView>, setup?: () => void) => page('/factory/invoices/work-orders', {
  setup: () => {
    update({ ...demoOrders(), factoryViews: { workOrders: { invoices: { now: { ...DEFAULT_VIEW, ...view } } } } })
    setup?.()
  },
})

const orderOf = (key: string) => getState().workOrders!.find(one => one.key === key)!
const phone = (story: string) => inFrame(`pages-work-order-views--${story}`, 390, 'Work orders at 390 px')

const fits = async (canvasElement: HTMLElement, story: string, ready: string) => {
  const { doc } = await frameReady(canvasElement, `pages-work-order-views--${story}`, (found: Document) => found.querySelector(ready))
  await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
}

export const Table: Story = {
  ...showing({}),
  name: 'Table by phase',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('rowgroup', { name: 'Phase 2: Client portal' })).toHaveTextContent('Current')
    await expect(c.getByText(COUNT)).toBeVisible()
  },
}

const conflicts = () => {
  const [one, two] = ['WO-3', 'WO-10'].map(orderOf)
  if (!one || !two) return
  const [head, base, at] = ['a'.repeat(40), 'b'.repeat(40), '2027-01-13T02:00:00.000Z']
  const built = [one, two].map(order => sampleAttempt(order, 1, 'done', { evidence: { repository: 'github.com/kestrel/client-portal', base, head, branch: `legan/${order.key.toLowerCase()}`, files: [], patch: '', patchTruncated: false, redacted: false, checks: [] } }))
  const others = built.map(({ id, order }): OtherFits => ({ order, attempt: id, head, at, answer: 'no', files: ['server/schedule.ts'] }))
  const main: WorkFits = { answer: 'no', branch: 'main', commit: base, at, files: ['server/schedule.ts'] }
  update(s => ({
    workAttempts: [...(s.workAttempts ?? []).filter(old => !built.some(({ order }) => order === old.order)), ...built],
    workOrders: s.workOrders!.map(order => {
      const i = built.findIndex(attempt => attempt.order === order.id)
      return i < 0 ? order : { ...order, stage: 'review' as const, latestAttempt: built[i]!.id, acceptedAttempt: null, latestDelivery: null, line: null, fits: { attempt: built[i]!.id, head, main: i ? main : null, others: [others[1 - i]!] } }
    }),
  }))
}

export const Conflicts: Story = {
  ...showing({}, conflicts),
  name: 'Results that conflict say with what',
  play: async ({ canvasElement }) => {
    const rowOf = async (key: string) => (await within(canvasElement).findByText(key, { selector: '.ot-key' })).closest('[role="row"]')
    await expect(await rowOf('WO-3')).toHaveTextContent('Conflicts with WO-10')
    await expect(await rowOf('WO-10')).toHaveTextContent('Conflicts with main and WO-3')
  },
}

export const ConflictsAt390: Story = {
  ...phone('conflicts'),
  name: 'Results that conflict, 390 px',
  play: async ({ canvasElement }) => {
    await fits(canvasElement, 'conflicts', '.ot-why-under')
  },
}

export const BlockedOnlyWhileOpen: Story = {
  ...showing({}, () => {
    for (const id of ['wor-4', 'wor-6', 'wor-9']) patch('workOrders', id, { blockedBy: ['wor-10'] })
  }),
  name: 'A delivered or canceled work order is not blocked, an open one is',
  play: async ({ canvasElement }) => {
    const rowOf = async (key: string) => (await within(canvasElement).findByText(key, { selector: '.ot-key' })).closest('[role="row"]')
    await expect(await rowOf('WO-9')).toHaveTextContent('Blocked by Sign a client in with a link that lasts one day WO-10')
    await expect(await rowOf('WO-4')).toHaveTextContent('Delivered')
    await expect(await rowOf('WO-4')).not.toHaveTextContent('Blocked by')
    await expect(await rowOf('WO-6')).toHaveTextContent('Canceled')
    await expect(await rowOf('WO-6')).not.toHaveTextContent('Blocked by')
  },
}

export const TableDark: Story = { ...showing({}), name: 'Table, dark', globals: { theme: 'dark' } }

export const EditInTheRow: Story = {
  ...showing({}),
  name: 'A cell changes in place',
  play: async ({ canvasElement }) => {
    const row = within(await within(canvasElement).findByRole('row', { name: /WO-6 / }))
    await userEvent.click(row.getByRole('button', { name: 'Priority No priority' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'High' }))
    await expect(await row.findByRole('button', { name: 'Priority High' })).toBeVisible()
    await waitFor(() => expect(orderOf('WO-6').priority).toBe('high'))
  },
}

export const ManyAtOnce: Story = {
  ...showing({}),
  name: 'Two picked rows change together',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('checkbox', { name: 'Select Send reminders by text message' }))
    await userEvent.click(c.getByRole('checkbox', { name: 'Select Open an invoice from the reminder email' }))
    await userEvent.click(within(await screen.findByRole('toolbar', { name: 'Bulk actions' })).getByRole('button', { name: 'Assignee' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /Thảo Nguyễn/ }))
    await waitFor(() => expect(['WO-6', 'WO-9'].map(key => orderOf(key).assignee)).toEqual(['tn', 'tn']))
  },
}

export const OrderByKeyboard: Story = {
  ...showing({}),
  name: 'Alt and an arrow move a row',
  play: async ({ canvasElement }) => {
    const row = await within(canvasElement).findByRole('row', { name: /WO-3 / })
    row.focus()
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    await expect(await within(canvasElement).findByText('WO-3 is 2 of 4')).toBeInTheDocument()
    await waitFor(() => expect(row).toHaveFocus())
  },
}

export const AddToAPhase: Story = {
  ...showing({}),
  name: 'The plus on a phase starts a work order in it',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Add work order to Phase 1: Reminders' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New work order' }))
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Phase: Phase 1: Reminders' })).toBeVisible())
  },
}

export const NothingFound: Story = {
  ...showing({ filters: [{ field: 'priority', values: ['urgent'] }] }),
  name: 'Nothing matches, then cleared',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('searchbox', { name: 'Search work orders' }), 'WO-3')
    await expect(await c.findByText('No work orders match')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Clear search and filters' }))
    await expect(await c.findByText(COUNT)).toBeVisible()
  },
}

const fewer = () => {
  smallProject()
  update({ factoryViews: { workOrders: { invoices: { now: { ...DEFAULT_VIEW, filters: [{ field: 'assignee', values: [getState().workOrders![0]!.assignee ?? 'none'] }] } } } } })
}

export const SaysWhatIsFiltered: Story = {
  ...page('/factory/invoices/work-orders', { setup: fewer }),
  name: 'A filtered list says how many it shows and by what, and Clear brings all back',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('searchbox', { name: 'Search work orders' }), 'zzz')
    const summary = await c.findByRole('group', { name: 'Filtered' })
    await waitFor(() => expect(summary).toHaveTextContent(/^0 of 2, filtered by “zzz”, /))
    const save = c.getByRole('button', { name: 'Export as CSV' })
    await expect(save).toHaveAttribute('aria-disabled', 'true')
    save.focus()
    await userEvent.hover(save)
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(save.getAttribute('aria-description')!))
    await userEvent.unhover(save)
    save.blur()
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    await userEvent.pointer([{ keys: '[TouchA]', target: save }])
    await waitFor(() => expect(screen.getByRole('tooltip'), 'a tap says it too').toHaveTextContent(save.getAttribute('aria-description')!))
    await userEvent.click(within(summary).getByRole('button', { name: 'Clear' }))
    await expect(await c.findByText('2 work orders')).toBeVisible()
    await expect(c.queryByRole('group', { name: 'Filtered' })).toBeNull()
  },
}

export const ByStage: Story = { ...showing({ group: 'stage' }), name: 'Table by stage' }

export const Board: Story = {
  ...showing({ show: 'board' }),
  name: 'Board by phase',
  play: async ({ canvasElement }) => {
    const lane = within(await within(canvasElement).findByRole('list', { name: 'Phase 2: Client portal work orders' }))
    await expect(lane.getAllByRole('listitem')).toHaveLength(10)
  },
}

export const BoardDark: Story = { ...showing({ show: 'board' }), name: 'Board, dark', globals: { theme: 'dark' } }

export const BoardMove: Story = {
  ...showing({ show: 'board' }),
  name: 'A bracket key moves a card to the next phase',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const card = await c.findByRole('button', { name: /^WO-9 / })
    card.focus()
    await userEvent.keyboard(']')
    await waitFor(() => expect(screen.getByText('WO-9 moved to Phase 3')).toBeVisible())
    await waitFor(() => expect(within(c.getByRole('list', { name: 'Phase 3: Reports for finance work orders' })).getByRole('button', { name: /^WO-9 / })).toHaveFocus())
  },
}

export const BoardUndo: Story = {
  ...showing({ show: 'board' }),
  name: 'Undo puts a moved card back',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const { phase, order } = orderOf('WO-9')
    ;(await c.findByRole('button', { name: /^WO-9 / })).focus()
    await userEvent.keyboard(']')
    await waitFor(() => expect(orderOf('WO-9').phase).toBe('phs-3'))
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(within(c.getByRole('list', { name: 'Phase 2: Client portal work orders' })).getByRole('button', { name: /^WO-9 / })).toBeVisible())
    await waitFor(() => expect([orderOf('WO-9').phase, orderOf('WO-9').order]).toEqual([phase, order]))
  },
}

export const BoardStages: Story = {
  ...showing({ show: 'board', group: 'stage' }),
  name: 'Board by stage, only Draft takes new work',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findAllByRole('button', { name: /^Add work order to / })).toHaveLength(1)
  },
}

export const Roadmap: Story = {
  ...showing({ show: 'roadmap' }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('button', { name: /^Phase 2: Client portal.*Jan 11 to Jan 24, 1 of 10 delivered/ })).toHaveTextContent('Current')
    await expect(c.getByRole('button', { name: /^WO-22 / })).toBeInTheDocument()
  },
}

export const RoadmapDark: Story = { ...showing({ show: 'roadmap' }), name: 'Roadmap, dark', globals: { theme: 'dark' } }

export const RoadmapLate: Story = {
  ...showing({ show: 'roadmap' }, () => patch('workOrders', 'wor-14', { phase: 'phs-1' })),
  name: 'Work left in a phase that ended is late',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('button', { name: /^WO-14 / })).toHaveAccessibleDescription('Build failed. Late')
  },
}

export const RoadmapWithoutPhases: Story = {
  ...showing({ show: 'roadmap' }, () => update({ factoryPhases: [] })),
  name: 'Roadmap before the first phase',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Add the first phase' }))
    await expect(await c.findByRole('button', { name: /^Phase 1.*No work orders/ })).toBeVisible()
  },
}

export const CutStage: Story = {
  ...inFrame('pages-work-order-views--table', 760, 'Work orders at 760 px'),
  name: 'A stage that is cut in a narrow table can be read whole',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-work-order-views--table', (found: Document) => found.querySelector('.ot .tag-label'))
    const cut = await waitFor(() => {
      const found = [...doc.querySelectorAll<HTMLElement>('.ot .tag-label')].filter(one => one.scrollWidth > one.clientWidth)
      if (!found.length) throw new Error('No stage is cut at this width')
      return [...new Map(found.map(one => [one.textContent, one])).values()]
    })
    for (const label of cut) {
      const whole = label.querySelector('.sr-only')?.textContent ?? label.textContent
      await userEvent.hover(label)
      await waitFor(() => expect([...doc.querySelectorAll('[role=tooltip]')].map(one => one.textContent)).toEqual([whole]), { timeout: 2000 })
      await userEvent.unhover(label)
      await waitFor(() => expect(doc.querySelector('[role=tooltip]')).toBeNull())
    }
  },
}

export const TableOnAPhone: Story = { ...phone('table'), name: 'Table on a phone', play: ({ canvasElement }) => fits(canvasElement, 'table', '[data-row]') }

export const BoardOnAPhone: Story = { ...phone('board'), name: 'Board on a phone', play: ({ canvasElement }) => fits(canvasElement, 'board', '[data-card]') }

export const RoadmapOnAPhone: Story = { ...phone('roadmap'), name: 'Roadmap on a phone', play: ({ canvasElement }) => fits(canvasElement, 'roadmap', '[data-card]') }

export const RoadmapEdge: Story = {
  ...showing({ show: 'roadmap' }),
  name: 'The names of the roadmap cover the bars up to the edge of the page',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.wor-name')).not.toBeNull())
    const past = getComputedStyle(canvasElement.querySelector('.wor-corner')!).boxShadow
    await expect(past).toMatch(/-2px 0px 0px 0px/)
    for (const one of canvasElement.querySelectorAll('.wor-name, .wor-group')) await expect(getComputedStyle(one).boxShadow).toBe(past)
  },
}
