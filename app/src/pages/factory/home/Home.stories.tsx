import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getRoute } from '../../../lib/router.ts'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { NO_RECORDS, smallProject } from './storyRecords.ts'

const meta = { title: 'Pages/Factory home', id: 'pages-factory-home', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const HOME = '/factory/invoices'
const LONG = 'Khi nhân viên kiểm kê cuối ngày, danh sách hàng sắp hết phải hiện đầy đủ tên, số lượng, ngưỡng đặt lại và nhà cung cấp'
const UNBROKEN = 'Danh_sách_không_có_khoảng_trắng_nào_cả_để_ngắt_dòng_dù_màn_hình_chỉ_rộng_ba_trăm_hai_mươi_điểm_ảnh'

const box = (root: HTMLElement) => within(root).findByRole<HTMLTextAreaElement>('textbox', { name: 'Ask Legan about this project' })

export const NeedsYou: Story = {
  ...page(HOME, { setup: smallProject }),
  name: 'What needs you says the next step',
  play: async ({ canvasElement }) => {
    const part = within(await within(canvasElement).findByRole('region', { name: 'Needs you' }))
    await expect(part.getAllByRole('link').map(one => one.textContent)).toEqual(['Send one reminder three days before the due dateWO-1Build it again', 'Late payment reportBP-2Approve revision 2'])
    await userEvent.keyboard('j{Enter}')
    await waitFor(() => expect(getRoute().path).toBe('/work-order/WO-1'))
  },
}

export const Dark: Story = { ...page(HOME, { setup: smallProject }), globals: { theme: 'dark' } }

export const Track: Story = {
  ...page(HOME, { setup: smallProject }),
  name: 'Each requirement shows its way to a pull request',
  play: async ({ canvasElement }) => {
    const row = within(await within(canvasElement).findByRole('row', { name: /REQ-1/ }))
    await expect(row.getByRole('link', { name: /^Approved.*Send reminders from an hourly job/ })).toBeVisible()
    await userEvent.click(row.getByRole('link', { name: /^0 of 2 delivered.*Send one reminder/ }))
    await waitFor(() => expect(getRoute().path).toBe('/work-order/WO-1'))
  },
}

export const IdeaFillsTheBox: Story = {
  ...page(HOME, { setup: smallProject }),
  name: 'An idea fills the box and does not send it',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: /^Write criteria for Xuất bảng/ }))
    const input = await box(canvasElement)
    await waitFor(() => expect(input).toHaveFocus())
    await expect(input.value).toMatch(/^Suggest acceptance criteria for REQ-3/)
    await expect(getState().agentPanel).toBeNull()
  },
}

export const Send: Story = {
  ...page(HOME, { setup: smallProject }),
  name: 'Sending starts a chat about this project',
  play: async ({ canvasElement }) => {
    const input = await box(canvasElement)
    await userEvent.type(input, 'Which requirements have no blueprint?{Enter}')
    await waitFor(() => expect(within(canvasElement).getByRole('complementary', { name: 'Agent' })).toBeVisible())
    await waitFor(() => expect(getState().agentSessions[0]).toMatchObject({ project: 'invoices', title: 'Which requirements have no blueprint?' }))
    await expect(within(canvasElement).queryByRole('textbox', { name: 'Ask Legan about this project' }), 'one box at a time').toBeNull()
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Close agent' }))
    await expect(await box(canvasElement)).toHaveValue('')
    const last = within(await within(canvasElement).findByRole('region', { name: 'Where you left off' }))
    await userEvent.click(last.getByRole('link', { name: /Which requirements have no blueprint/ }))
    await waitFor(() => expect(within(canvasElement).getByRole('complementary', { name: 'Agent' })).toBeVisible())
    await expect(getRoute().path).toBe(HOME)
  },
}

export const AgentIsTheBox: Story = {
  ...page(HOME, { setup: smallProject }),
  name: 'On Home the Agent button goes to the box',
  play: async ({ canvasElement }) => {
    const input = await box(canvasElement)
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Agent' }))
    await waitFor(() => expect(input).toHaveFocus())
    await expect(getState().agentPanel).toBeNull()
  },
}

export const AddADocument: Story = {
  ...page(HOME, { setup: smallProject }),
  name: 'A document goes along with the question',
  play: async ({ canvasElement }) => {
    await box(canvasElement)
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Add to chat' }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Invoice reminder guide' }))
    await userEvent.keyboard('{Escape}')
    await userEvent.type(await box(canvasElement), 'What does it say?{Enter}')
    await waitFor(() => expect(getState().agentSessions[0]?.sources).toHaveLength(1))
  },
}

export const Empty: Story = {
  ...page(HOME, { setup: () => update(NO_RECORDS) }),
  name: 'A new project starts with the box',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('button', { name: 'Draft the first requirements' })).toBeVisible()
    await expect(within(canvasElement).queryByRole('region')).toBeNull()
  },
}

export const Worst: Story = {
  ...page(HOME, { setup: () => update(s => ({
    projects: s.projects.map(one => one.id === 'invoices' ? { ...one, name: LONG } : one),
    requirements: (s.requirements ?? []).map((one, n) => ({ ...one, title: n ? LONG : UNBROKEN })),
    workOrders: (s.workOrders ?? []).map((one, n) => ({ ...one, title: n ? UNBROKEN : LONG, stage: n ? 'running' as const : one.stage })),
  })) }),
  name: 'Very long names',
}

const fits = (id: string, width: number): Story => ({
  ...inFrame(id, width, `Factory home at ${width} px`),
  name: `Nothing is cut off at ${width} px`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, (found: Document) => found.querySelector('.fac-home-row'))
    const page = doc.querySelector('.fac-home')!.getBoundingClientRect()
    const out = [...doc.querySelectorAll('.fac-home a, .fac-home button, .fac-home h1')].filter(one => one.getBoundingClientRect().right > page.right + 1)
    await expect(out.map(one => one.textContent)).toEqual([])
  },
})

export const At390 = fits('pages-factory-home--worst', 390)
export const At320 = fits('pages-factory-home--worst', 320)
