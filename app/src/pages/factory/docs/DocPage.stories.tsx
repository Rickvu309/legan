import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { navigate } from '../../../lib/router.ts'
import { patch, update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'

const meta = { title: 'Pages/Factory record header', id: 'pages-factory-record-header', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const now = atClock(STORY_NOW)
const LONG = 'Nhắc khách hàng thanh toán hóa đơn trước hạn và đối chiếu công nợ hằng tháng cho toàn bộ chi nhánh'

const headOf = (canvasElement: HTMLElement) => canvasElement.querySelector<HTMLElement>('main .panel-head')!
const crumbsOf = (canvasElement: HTMLElement) => [...headOf(canvasElement).querySelectorAll<HTMLElement>('.crumb-item')]
const titled = async (canvasElement: HTMLElement, name: string, value: string) =>
  waitFor(() => expect(within(canvasElement).getByRole('textbox', { name })).toHaveValue(value), { timeout: 5000 })

export const LongNames: Story = {
  ...page('/requirement/REQ-1', { now, setup: () => update(s => ({ requirements: s.requirements!.map(one => ['REQ-1', 'REQ-7'].includes(one.key) ? { ...one, title: `${LONG} ${one.key}` } : one) })) }),
  name: 'With long names the open page keeps its room and a parent is still recognised',
  play: async ({ canvasElement }) => {
    await titled(canvasElement, 'Requirement title', `${LONG} REQ-1`)
    const [module, parent, open] = crumbsOf(canvasElement) as [HTMLElement, HTMLElement, HTMLElement]
    const label = module.querySelector('.crumb-label')!
    await expect(label.scrollWidth, 'the module is never cut').toBeLessThanOrEqual(label.clientWidth)
    await expect(parent.offsetWidth).toBeGreaterThanOrEqual(80)
    await expect(open.offsetWidth, 'the open page has more room than its parent').toBeGreaterThan(parent.offsetWidth)
    await userEvent.hover(within(parent).getByRole('link'))
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(`${LONG} REQ-7`))
    await userEvent.unhover(within(parent).getByRole('link'))
  },
}

const look = (canvasElement: HTMLElement) => {
  const [, parent, open] = crumbsOf(canvasElement) as [HTMLElement, HTMLElement, HTMLElement]
  const label = (item: HTMLElement) => item.querySelector<HTMLElement>('.crumb-label')!
  const slash = open.querySelector('.sep')!.getBoundingClientRect()
  const ink = (item: HTMLElement) => getComputedStyle(label(item)).color
  const px = (n: number) => Math.round(n)
  return {
    parent: ink(parent), open: ink(open),
    before: px(slash.left - label(parent).getBoundingClientRect().right), after: px(label(open).getBoundingClientRect().left - slash.right),
    icons: headOf(canvasElement).querySelectorAll('.crumb-item .ico').length,
  }
}

export const OneHeader: Story = {
  ...page('/requirement/REQ-1', { now, setup: () => patch('documents', 'review-notes', { parent: 'q1-brief' }) }),
  name: 'A document has the breadcrumb of a requirement, and its views stand with the page controls',
  play: async ({ canvasElement }) => {
    await titled(canvasElement, 'Requirement title', 'Remind clients before an invoice is due')
    const requirement = look(canvasElement)
    navigate('/factory/q1-launch/documents/review-notes')
    await titled(canvasElement, 'Title', 'Alert review notes')
    await waitFor(() => expect(look(canvasElement)).toEqual(requirement))
    const head = within(headOf(canvasElement))
    const views = head.getByRole('radiogroup', { name: 'View' }).getBoundingClientRect()
    const agent = head.getByRole('button', { name: 'Agent' }).getBoundingClientRect()
    await expect(agent.left - views.right, 'nothing but the other controls between the views and Agent').toBeLessThan(80)
    navigate('/factory/q1-launch/documents/q1-launch-plan')
    await titled(canvasElement, 'Title', 'Tax alert plan')
    const [list] = crumbsOf(canvasElement) as [HTMLElement]
    await expect(list.offsetWidth - list.querySelector<HTMLElement>('.crumb-label')!.offsetWidth, 'a deck keeps no empty room after its first crumb').toBeLessThanOrEqual(1)
  },
}

const filled = (canvasElement: HTMLElement) => [...canvasElement.querySelectorAll('main .btn.primary')].map(one => one.textContent)

export const NextStep: Story = {
  ...page('/requirement/REQ-1', { now }),
  name: 'The next step is the one filled button, and gives way while suggestions wait',
  play: async ({ canvasElement }) => {
    await titled(canvasElement, 'Requirement title', 'Remind clients before an invoice is due')
    await expect(filled(canvasElement)).toEqual([expect.stringMatching(/^Open BP-\d+$/)])
    navigate('/blueprint/BP-1')
    await titled(canvasElement, 'Blueprint title', 'Send reminders from an hourly job')
    await expect(filled(canvasElement)).toEqual([expect.stringMatching(/^Open WO-\d+$/)])
    navigate('/requirement/REQ-8')
    await waitFor(() => expect(filled(canvasElement)).toEqual(['Accept']))
  },
}
