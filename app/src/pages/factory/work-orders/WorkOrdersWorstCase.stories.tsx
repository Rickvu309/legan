import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { WorkOrdersView } from '../../../../../shared/index.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { demoOrders } from '../demoOrders.ts'
import { DEFAULT_VIEW } from './view.ts'

const meta = { title: 'Pages/Work orders, worst case', id: 'pages-work-orders-worst-case', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const PHASE = 'Giai đoạn 2: Cổng thông tin cho khách hàng doanh nghiệp nước ngoài'
const PAYMENTS = `${PHASE}, phần thanh toán`
const REPORTS = `${PHASE}, phần báo cáo`
const LABEL = 'Khách hàng doanh nghiệp có vốn đầu tư nước ngoài'
const ARABIC = 'إرسال تذكير واحد قبل ثلاثة أيام من تاريخ الاستحقاق لكل عميل لديه فاتورة مفتوحة في بوابة العملاء، حتى لو كان لديه أكثر من فاتورة واحدة في الأسبوع نفسه'

const showing = (view: Partial<WorkOrdersView>, setup?: () => void) => page('/factory/invoices/work-orders', {
  setup: () => {
    update({ ...demoOrders(), factoryViews: { workOrders: { invoices: { now: { ...DEFAULT_VIEW, ...view } } } } })
    setup?.()
  },
})

const fullCard = () => {
  patch('workOrders', 'wor-17', { labels: getState().labels.slice(0, 5).map(one => one.id) })
  for (const id of ['wor-13', 'wor-14', 'wor-15']) patch('workOrders', id, { parent: 'wor-17' })
  update(s => ({ workDeliveries: s.workDeliveries!.map(one => one.order === 'wor-17'
    ? { ...one, pullRequest: { url: 'https://github.com/kestrel/client-portal/pull/1284', number: 1284, title: 'Stop rounding amounts', branch: one.branch, head: one.head, state: 'open' as const, seenAt: one.startedAt } } : one) }))
}

const apart = (a: DOMRect, b: DOMRect) => a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1

const isWhole = (node: Element) => {
  const range = node.ownerDocument.createRange()
  range.selectNodeContents(node)
  const { width } = node.getBoundingClientRect()
  return width > 1 && range.getBoundingClientRect().width <= width + 1
}

export const FullCard: Story = {
  ...showing({ show: 'board' }, fullCard),
  name: 'A card with every fact still says its stage',
  play: async ({ canvasElement }) => {
    const card = (await within(canvasElement).findByRole('button', { name: /^WO-17 / })).closest('[data-card]')!
    await expect(card.querySelector('.wob-card-pull')).toHaveTextContent('#1284')
    await expect(card.querySelector('.pring')).toHaveTextContent('0/3')
    const label = card.querySelector('.wob-facts > .tag .tag-label')!
    const stage = label.querySelector('[aria-hidden]')!
    await expect(stage).toHaveTextContent('Not delivered')
    await expect(stage.getBoundingClientRect().right).toBeLessThanOrEqual(label.getBoundingClientRect().right + 1)
    const facts = card.querySelector('.wob-facts')!
    const inside = card.getBoundingClientRect()
    const boxes = [...facts.children].map(one => one.getBoundingClientRect())
    await expect(boxes).toHaveLength(6)
    for (const [i, box] of boxes.entries()) {
      await expect(box.right).toBeLessThanOrEqual(inside.right)
      await expect(box.bottom).toBeLessThanOrEqual(inside.bottom)
      for (const other of boxes.slice(i + 1)) await expect(apart(box, other), 'no fact lies over another').toBe(true)
    }
    for (const mark of facts.querySelectorAll('.wo-dot, .pring-svg')) {
      const { width, height } = mark.getBoundingClientRect()
      await expect(Math.abs(width - height), 'a mark keeps its square').toBeLessThan(0.5)
    }
  },
}

export const LongLabel: Story = {
  ...showing({ columns: { hidden: ['phase', 'type', 'blueprint', 'pull'] } }, () => {
    update(s => ({ labels: [...s.labels, { id: 'worst-label', name: LABEL, color: s.labels[0]!.color }] }))
    patch('workOrders', 'wor-9', { labels: ['worst-label'] })
  }),
  name: 'One long label can be read whole',
  play: async ({ canvasElement }) => {
    const label = await within(canvasElement).findByText(LABEL)
    const cell = label.closest('.rt-cell')!.getBoundingClientRect()
    const dot = label.parentElement!.querySelector('.wo-dot')!.getBoundingClientRect()
    await expect(Math.abs(dot.width - dot.height), 'the dot keeps its square').toBeLessThan(0.5)
    await expect(label.getBoundingClientRect().right, 'the label stays in its column').toBeLessThanOrEqual(cell.right)
    await userEvent.hover(label)
    await waitFor(() => expect(isWhole(label) || screen.queryByRole('tooltip')?.textContent.includes(LABEL), 'the label fits, or a tooltip says it').toBe(true))
  },
}

export const LongPhases: Story = {
  ...showing({ show: 'board' }, () => {
    patch('factoryPhases', 'phs-2', { name: PAYMENTS })
    patch('factoryPhases', 'phs-3', { name: REPORTS })
  }),
  name: 'Two long phases on the board, the page of the next story',
}

export const LongPhasesNarrow: Story = {
  ...inFrame('pages-work-orders-worst-case--long-phases', 320, 'Board at 320 px'),
  name: 'Two phases with the same start can be told apart at 320 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-work-orders-worst-case--long-phases', (found: Document) => found.querySelector('.wob-switch-tab'))
    for (const phase of [PAYMENTS, REPORTS]) {
      await waitFor(() => expect([...doc.querySelectorAll('.wob-switch-name, .board-col-title, .wob-lane-name')].some(one => one.textContent === phase && isWhole(one)), `${phase} is shown whole`).toBe(true))
      const lane = doc.querySelector(`.board-col[aria-label="${phase}"]`)!
      const name = lane.querySelector('.wob-lane-name')!.getBoundingClientRect()
      await expect(name.top, 'the name stays under the progress').toBeGreaterThanOrEqual(lane.parentElement!.querySelector('.wob-lane-share')!.getBoundingClientRect().bottom)
      await expect(name.bottom, 'the name stays above the cards').toBeLessThanOrEqual(lane.querySelector('.wob-lane-cards')!.getBoundingClientRect().top)
    }
    await expect(doc.querySelectorAll('.wob-lane-name'), 'a name that fits its tab is not said twice').toHaveLength([...doc.querySelectorAll('.wob-switch-name')].filter(one => !isWhole(one)).length)
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(320)
  },
}

export const StageNarrow: Story = {
  ...inFrame('pages-work-order-views--table-dark', 320, 'Table at 320 px'),
  name: 'A row still says its stage at 320 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-work-order-views--table-dark', (found: Document) => found.querySelector('[data-row="wor-9"]'))
    await waitFor(() => {
      const row = doc.querySelector<HTMLElement>('[data-row="wor-9"]')!
      const stage = within(row).getAllByText('Building').map(one => one.getBoundingClientRect()).find(box => box.width > 1)
      expect(stage, 'the stage is on the screen').toBeDefined()
      expect(stage!.top, 'the stage stays under the name').toBeGreaterThanOrEqual(row.querySelector('.rt-text')!.getBoundingClientRect().bottom)
      expect(stage!.bottom, 'the stage stays in its row').toBeLessThanOrEqual(row.getBoundingClientRect().bottom)
      const rows = [...doc.querySelectorAll('.rt-row')].map(one => one.getBoundingClientRect()).toSorted((a, b) => a.top - b.top)
      for (const [i, box] of rows.entries()) if (i) expect(box.top, 'no row lies over the next').toBeGreaterThanOrEqual(rows[i - 1]!.bottom - 1)
    })
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(320)
  },
}

export const AssigneeOnce: Story = {
  ...page('/work-order/WO-9', { setup: () => update(demoOrders()) }),
  name: 'The assignee is said once to a screen reader',
  play: async ({ canvasElement }) => {
    const { assignee } = getState().workOrders!.find(one => one.key === 'WO-9')!
    const { name } = getState().people.find(one => one.id === assignee)!
    await expect((await within(canvasElement).findAllByRole('button', { name: `Assignee: ${name}` })).length).toBeGreaterThan(0)
  },
}

export const RightToLeft: Story = {
  ...showing({ show: 'roadmap' }, () => patch('workOrders', 'wor-9', { title: ARABIC })),
  name: 'A long Arabic name on the roadmap shows its start',
  play: async ({ canvasElement }) => {
    const name = await waitFor(() => {
      const found = canvasElement.querySelector('[data-card="wor-9"] .wor-name .wob-road-open')
      if (!found) throw new Error('The row is not there yet')
      return found
    })
    await expect(name).toHaveTextContent(ARABIC)
    await expect(name, 'the tooltip gives the whole name').toHaveAttribute('title', ARABIC)
    const first = document.createRange()
    const text = document.createTreeWalker(name, NodeFilter.SHOW_TEXT).nextNode()!
    first.setStart(text, 0)
    first.setEnd(text, 1)
    await expect(first.getBoundingClientRect().right).toBeLessThanOrEqual(name.getBoundingClientRect().right + 1)
  },
}
