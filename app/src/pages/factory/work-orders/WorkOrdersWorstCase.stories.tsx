import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { WorkOrdersView } from '../../../../../shared/index.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { demoOrders } from '../demoOrders.ts'
import { DEFAULT_VIEW } from './view.ts'

const meta = { title: 'Pages/Work orders, worst case', id: 'pages-work-orders-worst-case', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const LABEL = 'Khách hàng doanh nghiệp có vốn đầu tư nước ngoài'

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
