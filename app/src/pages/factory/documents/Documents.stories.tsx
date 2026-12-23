import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getRoute } from '../../../lib/router.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'

const meta = { title: 'Pages/Factory documents', id: 'pages-factory-documents', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const LIST = '/factory/q1-launch/documents'
const nest = () => patch('documents', 'review-notes', { parent: 'q1-brief' })
const main = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('main'))
const sidebar = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('complementary', { name: 'Factory' }))

export const List: Story = {
  ...page(LIST, { setup: nest }),
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await userEvent.click(await c.findByRole('link', { name: 'Alert review notes' }))
    await waitFor(() => expect(getRoute().path).toBe(LIST + '/review-notes'))
    const side = await sidebar(canvasElement)
    await expect(side.getByRole('treeitem', { name: 'Alert review notes' })).toHaveAttribute('aria-selected', 'true')
  },
}

export const ListDark: Story = { ...page(LIST, { setup: nest }), globals: { theme: 'dark' } }

export const OpenPage: Story = {
  ...page(LIST + '/review-notes', { setup: nest }),
  name: 'The way back from a page stays in the Factory',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await userEvent.click(await c.findByRole('link', { name: 'Tax alert brief' }))
    await waitFor(() => expect(getRoute().path).toBe(LIST + '/q1-brief'))
    ;(document.activeElement as HTMLElement | null)?.blur()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(getRoute().path).toBe(LIST))
  },
}

export const NewDocument: Story = {
  ...page(LIST),
  name: 'A new document belongs to the project',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'New document' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /^New document/ }))
    await userEvent.type(await within(canvasElement).findByRole('textbox', { name: 'Title' }), 'Phỏng vấn')
    await waitFor(() => expect(getRoute().path).toMatch(/\/documents\/doc-/))
    await waitFor(() => expect(getState().documents.find(one => one.title === 'Phỏng vấn')?.project).toBe('q1-launch'))
  },
}

export const FormatBar: Story = {
  ...page(LIST + '/q1-brief'),
  name: 'The bar turns the line at the cursor into a heading',
  play: async ({ canvasElement }) => {
    const bar = within(await within(canvasElement).findByRole('toolbar', { name: 'Formatting' }))
    const line = canvasElement.querySelector<HTMLElement>('main [contenteditable=true]')!
    await userEvent.click(line)
    await waitFor(() => expect(bar.getByRole('button', { name: 'Bulleted list' })).toBeEnabled())
    await userEvent.click(bar.getByRole('button', { name: 'Bulleted list' }))
    await waitFor(() => expect(bar.getByRole('button', { name: 'Bulleted list' })).toHaveAttribute('aria-pressed', 'true'))
    await userEvent.click(bar.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(bar.getByRole('button', { name: 'Bulleted list' })).toHaveAttribute('aria-pressed', 'false'))
  },
}

export const AddInside: Story = {
  ...page(LIST + '/q1-brief'),
  name: 'Add inside makes a page of that document',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    await userEvent.hover(await side.findByRole('treeitem', { name: 'Tax alert brief' }))
    await userEvent.click(side.getByRole('button', { name: 'Add inside Tax alert brief' }))
    await waitFor(() => expect(getRoute().path).toBe(LIST + '/new'))
    await userEvent.type(await within(canvasElement).findByRole('textbox', { name: 'Title' }), 'Câu hỏi')
    await waitFor(() => expect(getState().documents.find(one => one.title === 'Câu hỏi')?.parent).toBe('q1-brief'))
  },
}

export const Upload: Story = {
  ...page('/factory/invoices/documents'),
  name: 'A file added here belongs to the project, and a wrong kind says so',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    await userEvent.upload(await c.findByLabelText('Upload files'), [new File(['name,price'], 'prices.csv', { type: 'text/csv' }), new File(['x'], 'setup.exe')], { applyAccept: false })
    await waitFor(() => expect(c.getByRole('alert')).toHaveTextContent('setup.exeThis file type isn’t supported'))
    await waitFor(() => expect(getState().projects.find(one => one.id === 'invoices')?.files?.some(one => one.name === 'prices.csv')).toBe(true), { timeout: 4000 })
  },
}

export const OneBar: Story = {
  ...page(LIST + '/q1-brief'),
  name: 'Agent sits in the first bar, as on every Factory page',
  play: async ({ canvasElement }) => {
    const c = await main(canvasElement)
    const agent = await c.findByRole('button', { name: 'Agent' })
    await expect(agent.closest('.panel-head')).not.toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Share' }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Add people' })).toBeVisible())
  },
}

export const PageOnAPhone: Story = {
  ...inFrame('pages-factory-documents--saved-page', 390, 'A document at 390 px'),
  name: 'On a phone the views are in the menu and the title is readable',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-documents--saved-page', (found: Document) => found.querySelector('.ws-crumb-title'))
    const title = doc.querySelector<HTMLElement>('.ws-crumb-title')!
    await waitFor(() => expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth))
    await userEvent.click(within(doc.body).getByRole('button', { name: 'Document options' }))
    await userEvent.click(await within(doc.body).findByRole('menuitem', { name: 'Layout view' }))
    await waitFor(() => expect(doc.querySelector('.ws-layout-body')).not.toBeNull())
  },
}

export const SavedPage: Story = { ...page(LIST + '/q1-brief'), name: 'A document' }

export const Empty: Story = {
  ...page(LIST, { setup: () => update(s => ({ documents: [], projects: s.projects.map(one => ({ ...one, resources: [], files: [] })) })) }),
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByText('No documents yet')).toBeVisible() },
}

export const LongTitles: Story = {
  ...page(LIST, { setup: () => {
    nest()
    patch('documents', 'q1-brief', { title: 'Biên_bản_phỏng_vấn_khách_hàng_về_quyết_toán_thuế_thu_nhập_doanh_nghiệp_2026_bản_cuối_cùng' })
    patch('documents', 'review-notes', { title: 'Tổng hợp ý kiến của kế toán trưởng về việc nhắc hạn nộp hồ sơ quyết toán trước ngày 31 tháng 3', draft: true, owner: getState().session.me })
  } }),
}

export const OnAPhone: Story = {
  ...inFrame('pages-factory-documents--long-titles', 320, 'Documents at 320 px'),
  name: 'Long titles fit a 320 px phone',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-documents--long-titles', (found: Document) => found.querySelector('.fac-doc-row'))
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(320)
  },
}
