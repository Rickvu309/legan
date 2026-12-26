import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Block } from '../../../../../shared/index.ts'
import { getRoute, navigate } from '../../../lib/router.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { dragInto } from '../docs/tree/storyDrag.ts'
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

export const DragUndo: Story = {
  ...page(LIST + '/q1-brief'),
  name: 'A dragged document says where it went, and Undo takes it out again',
  play: async ({ canvasElement }) => {
    const side = await sidebar(canvasElement)
    const row = await side.findByRole('treeitem', { name: 'Alert review notes' })
    const names = () => side.getAllByRole('treeitem').map((one: HTMLElement) => one.getAttribute('aria-label'))
    const before = names()
    await dragInto(row, side.getByRole('treeitem', { name: 'Tax alert brief' }))
    const toasts = within(document.querySelector<HTMLElement>('.toasts')!)
    await waitFor(() => expect(toasts.getByText('Moved into Tax alert brief')).toBeVisible())
    await waitFor(() => expect(getState().documents.find(one => one.id === 'review-notes')?.parent).toBe('q1-brief'))
    await userEvent.click(toasts.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(names()).toEqual(before))
    await expect(getState().documents.find(one => one.id === 'review-notes')?.parent).toBeUndefined()

    const renamed = async (typed: string) => {
      const doc = side.getByRole('treeitem', { name: getState().documents.find(one => one.id === 'review-notes')!.title })
      doc.focus()
      await userEvent.keyboard('{F2}')
      await userEvent.paste(typed)
      await userEvent.keyboard('{Enter}')
      return getState().documents.find(one => one.id === 'review-notes')?.title
    }
    await expect(await renamed('a'.repeat(500)), 'a title at the limit stays whole').toBe('a'.repeat(500))
    await expect(toasts.queryByText('Title shortened to 500 characters')).toBeNull()
    await expect(await renamed('b'.repeat(501))).toBe('b'.repeat(499) + '…')
    await waitFor(() => expect(toasts.getByText('Title shortened to 500 characters')).toBeVisible())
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
    await waitFor(() => expect(screen.getByLabelText('Add people')).toBeVisible())
  },
}

export const PageOnAPhone: Story = {
  ...inFrame('pages-factory-documents--saved-page', 390, 'A document at 390 px'),
  name: 'On a phone the views are in the menu and the title is readable',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-documents--saved-page', (found: Document) => found.querySelector('.crumb [aria-current=page]'))
    const title = doc.querySelector<HTMLElement>('.crumb [aria-current=page]')!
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

const SCALE = [
  { id: 's-p', type: 'p', text: 'Clients pay late because nobody tells them the date is close.', html: 'Clients pay late because nobody tells them the <code>date</code> is close.' },
  { id: 's-h1', type: 'h', level: 1, text: 'Reminders' },
  { id: 's-h2', type: 'h', text: 'How it works' },
  { id: 's-h3', type: 'h', level: 3, text: 'Timing' },
  { id: 's-li', type: 'li', text: 'The email goes out three days before the due date.' },
  { id: 's-table', type: 'table', text: '', rows: [['Step', 'Days'], ['First', '3']] },
] as Block[]
const sameText = () => {
  patch('documents', 'q1-brief', { title: 'Reminder guide', body: SCALE })
  update(s => ({ requirements: s.requirements?.map(one => one.key === 'REQ-1' ? { ...one, title: 'Reminder guide', body: SCALE } : one) }))
}
const typeOf = (el: Element) => {
  const { fontSize, lineHeight, fontWeight, letterSpacing } = getComputedStyle(el)
  return `${fontSize} / ${lineHeight} ${fontWeight} ${parseFloat(letterSpacing) || 0}px`
}
const typeOfPage = async (canvasElement: HTMLElement) => {
  await waitFor(() => expect(canvasElement.querySelectorAll('main .ws-editor [data-block]').length).toBeGreaterThanOrEqual(5))
  const all = (selector: string) => [...canvasElement.querySelectorAll('main ' + selector)]
  return {
    title: typeOf(all('.type-title')[0]!),
    blocks: SCALE.filter(one => one.type !== 'table').map(one => typeOf(all(`.ws-editor [data-block="${one.id}"]`)[0]!)),
    code: typeOf(all('.ws-editor code')[0]!),
    cells: all('.ed-cell').map(typeOf),
  }
}

export const RecordTextScale: Story = {
  ...page('/requirement/REQ-1', { setup: sameText }),
  name: 'A document is set in the same sizes as a requirement',
  play: async ({ canvasElement }) => {
    const requirement = await typeOfPage(canvasElement)
    navigate(LIST + '/q1-brief')
    await waitFor(() => expect(canvasElement.querySelector('main .ws-doc-title')).not.toBeNull())
    const document = await typeOfPage(canvasElement)
    await expect(document).toEqual(requirement)
    await expect(document.title).toMatch(/^24\.7px/)
    await expect(document.blocks[0]).toBe('14px / 22.4px 400 0px')
    await expect(document.blocks[2]).toBe('19px / 24.7px 500 0px')
  },
}

export const NormalTracking: Story = {
  ...page(LIST + '/q1-brief', { setup: sameText }),
  name: 'Text under 20 px has normal tracking',
  play: async ({ canvasElement }) => {
    await typeOfPage(canvasElement)
    const tight = [...canvasElement.querySelectorAll<HTMLElement>('main .ws-doc-col *')]
      .filter(el => [...el.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()))
      .filter(el => parseFloat(getComputedStyle(el).fontSize) < 20 && (parseFloat(getComputedStyle(el).letterSpacing) || 0) !== 0)
      .map(el => `${el.textContent}: ${getComputedStyle(el).letterSpacing}`)
    await expect(tight).toEqual([])
  },
}

export const RecordTextScaleDark: Story = { ...page(LIST + '/q1-brief', { setup: sameText }), name: 'A document in the sizes of a requirement, dark', globals: { theme: 'dark' } }
