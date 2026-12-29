import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { update } from '../../../lib/store.ts'
import { backToTop } from '../../../design-system/testing/backToTop.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { smallProject } from './storyRecords.ts'

const meta = { title: 'Pages/Factory home, worst case', id: 'pages-factory-home-worst', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const HOME = '/factory/invoices'
const MANY = 200
const LONG = 'Khi nhân viên kiểm kê cuối ngày, danh sách hàng sắp hết phải hiện đầy đủ tên, số lượng, ngưỡng đặt lại, nhà cung cấp và ngày giao hàng gần nhất của từng chi nhánh ở miền Trung và miền Nam'
const COMPUTER = 'Máy tính của Nguyễn Thị Hồng Nhung ở phòng Kỹ thuật tầng 12, Bartholomew-Fitzgeralds-MacBook-Pro-16'

const part = async (canvasElement: HTMLElement, name: string) => within(canvasElement).findByRole('region', { name })

export const LongComputer: Story = {
  ...page(HOME, { setup: () => {
    smallProject()
    update(s => ({
      workOrders: s.workOrders!.map(one => one.key === 'WO-1' ? { ...one, title: LONG, stage: 'running' as const } : one),
      workAttempts: s.workAttempts!.map(one => ({ ...one, state: 'running' as const, evidence: null, target: { ...one.target, machine: 'long-name', machineName: COMPUTER } })),
    }))
  } }),
  name: 'A very long computer name leaves room for the title of what it builds',
  play: async ({ canvasElement }) => {
    const row = within(await part(canvasElement, 'Under way')).getByRole('link')
    await expect(row).toHaveTextContent(COMPUTER)
    await expect(row.querySelector('.fac-home-title')!.getBoundingClientRect().width, 'room for the title').toBeGreaterThanOrEqual(200)
    await expect(row.querySelector('.fac-home-step')!.getBoundingClientRect().right, 'the step ends inside the row').toBeLessThanOrEqual(row.getBoundingClientRect().right)
    await userEvent.hover(row)
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(COMPUTER))
  },
}

export const ManyWaiting: Story = {
  ...page(HOME, { setup: () => {
    smallProject()
    update(s => {
      const ready = s.workOrders!.find(one => one.key === 'WO-2')!
      return { blueprints: [], workOrders: Array.from({ length: MANY }, (_, i) => ({ ...ready, id: `many-${i}`, key: `WO-${i + 100}`, title: `Invoice step ${i + 1}` })) }
    })
  } }),
  name: '200 things that need you start as a short list, and the rest is one press away',
  play: async ({ canvasElement }) => {
    const waiting = within(await part(canvasElement, 'Needs you'))
    await expect(waiting.getAllByRole('link').length).toBeLessThanOrEqual(10)
    await userEvent.click(waiting.getByRole('button', { name: `Show all ${MANY}` }))
    await waitFor(() => expect(waiting.getAllByRole('link')).toHaveLength(MANY))
    await backToTop(waiting.getAllByRole('link')[0]!)
  },
}

export const CutTitles: Story = {
  ...page(HOME, { setup: () => {
    smallProject()
    update(s => ({ requirements: s.requirements!.map(one => ({ ...one, title: LONG })), workOrders: s.workOrders!.map(one => ({ ...one, title: LONG })) }))
  } }),
  name: 'A title that is cut can be read in full from the list',
  play: async ({ canvasElement }) => {
    const [row] = within(await part(canvasElement, 'Needs you')).getAllByRole('link', { name: /Build it/ })
    await userEvent.hover(row!)
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(LONG))
    const [requirement] = within(await part(canvasElement, 'From requirement to pull request')).getAllByRole('link', { name: /REQ-1$/ })
    await expect(requirement!.title).toContain(LONG)
  },
}

export const ArrowsReachRequirements: Story = {
  ...page(HOME, { setup: () => {
    smallProject()
    update({ blueprints: [], workOrders: [] })
  } }),
  name: 'The down arrow goes on to the requirements',
  play: async ({ canvasElement }) => {
    const way = await part(canvasElement, 'From requirement to pull request')
    const rows = canvasElement.querySelectorAll('a.fac-home-row').length
    await userEvent.keyboard('{ArrowDown}'.repeat(rows + 1))
    await expect(within(way).getAllByRole('link')[0]).toHaveFocus()
  },
}
