import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor } from 'storybook/test'
import type { WorkOrdersView } from '../../../../../shared/index.ts'
import { patch, update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { demoOrders } from '../demoOrders.ts'
import { DEFAULT_VIEW } from './view.ts'

const meta = { title: 'Pages/Work orders, worst case', id: 'pages-work-orders-worst-case', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ARABIC = 'إرسال تذكير واحد قبل ثلاثة أيام من تاريخ الاستحقاق لكل عميل لديه فاتورة مفتوحة في بوابة العملاء، حتى لو كان لديه أكثر من فاتورة واحدة في الأسبوع نفسه'

const showing = (view: Partial<WorkOrdersView>, setup?: () => void) => page('/factory/invoices/work-orders', {
  setup: () => {
    update({ ...demoOrders(), factoryViews: { workOrders: { invoices: { now: { ...DEFAULT_VIEW, ...view } } } } })
    setup?.()
  },
})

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
