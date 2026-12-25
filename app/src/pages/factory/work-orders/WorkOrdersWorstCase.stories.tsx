import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { WorkOrdersView } from '../../../../../shared/index.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { demoOrders } from '../demoOrders.ts'
import { DEFAULT_VIEW } from './view.ts'

const ID = 'pages-work-orders-worst-case'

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

const widthOf = (node: Node) => {
  const range = node.ownerDocument!.createRange()
  range.selectNodeContents(node)
  return range.getBoundingClientRect().width
}
const isWhole = (node: Element) => node.getBoundingClientRect().width > 1 && widthOf(node) <= node.getBoundingClientRect().width + 1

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
  ...inFrame(`${ID}--long-phases`, 320, 'Board at 320 px'),
  name: 'Two phases with the same start can be told apart at 320 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, `${ID}--long-phases`, (found: Document) => found.querySelector('.wob-switch-tab'))
    const names = [...doc.querySelectorAll('.wob-switch-name, .board-col-title')]
    for (const phase of [PAYMENTS, REPORTS]) {
      const own = names.filter(one => one.textContent === phase)
      await expect(own.length).toBeGreaterThan(0)
      await expect(own.some(isWhole), `${phase} is shown whole`).toBe(true)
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
    await userEvent.hover(label)
    await waitFor(() => expect(isWhole(label) || screen.queryByRole('tooltip')?.textContent.includes(LABEL), 'the label fits, or a tooltip says it').toBe(true))
  },
}

export const StageNarrow: Story = {
  ...inFrame('pages-work-order-views--table-dark', 320, 'Table at 320 px'),
  name: 'A row still says its stage at 320 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-work-order-views--table-dark', (found: Document) => found.querySelector('[data-row="wor-9"]'))
    const row = doc.querySelector('[data-row="wor-9"]')!
    const stages = within(row as HTMLElement).queryAllByText('Building')
    await expect(stages.some(one => one.getBoundingClientRect().width > 1), 'the stage is on the screen').toBe(true)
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
    const first = document.createRange()
    const text = document.createTreeWalker(name, NodeFilter.SHOW_TEXT).nextNode()!
    first.setStart(text, 0)
    first.setEnd(text, 1)
    await expect(first.getBoundingClientRect().right).toBeLessThanOrEqual(name.getBoundingClientRect().right + 1)
  },
}
