import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Doc, ProjectFile } from '../../../../../shared/index.ts'
import { getRoute } from '../../../lib/router.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { backToTop } from '../../../design-system/testing/backToTop.ts'

const meta = { title: 'Pages/Factory documents, worst case', id: 'pages-factory-documents-worst', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const PROJECT = 'q1-launch'
const LIST = `/factory/${PROJECT}/documents`
const LONG = 'Tổng hợp ý kiến của kế toán trưởng về việc nhắc hạn nộp hồ sơ quyết toán thuế thu nhập doanh nghiệp trước ngày 31 tháng 3 cho các khách hàng có vốn đầu tư nước ngoài, gồm cả các chi nhánh ở miền Trung và miền Nam, bản đã sửa lần thứ hai'
const UNBROKEN = 'Bang_gia_dich_vu_ke_toan_va_quyet_toan_thue_cho_khach_hang_doanh_nghiep_2027_ban_cuoi_cung'
const framed = (story: string, width: number) => inFrame(`pages-factory-documents-worst--${story}`, width, `Documents at ${width} px`)
const opened = (canvasElement: HTMLElement, story: string, selector: string) =>
  frameReady(canvasElement, `pages-factory-documents-worst--${story}`, (found: Document) => found.querySelector(selector))

const file = (id: string, name: string, more: Partial<ProjectFile> = {}): ProjectFile =>
  ({ id, name, kind: 'pdf', size: 245_000, addedAt: '2027-01-12', addedBy: 'mv', usedByLegan: true, ...more })
const withFiles = (files: ProjectFile[]) => update(s => ({ projects: s.projects.map(one => one.id === PROJECT ? { ...one, files } : one) }))

export const ManyFiles: Story = {
  ...page(LIST, { setup: () => withFiles(Array.from({ length: 200 }, (_, i) => file(`f-${i}`, `Hóa đơn ${i + 1}.pdf`))) }),
  name: '200 files are not all drawn at once',
  play: async ({ canvasElement }) => {
    const files = within(await within(canvasElement).findByRole('group', { name: 'Files' }))
    await expect(files.getByRole('button', { name: 'Show all 200' })).toBeVisible()
    await expect(files.queryByText('Hóa đơn 200.pdf')).toBeNull()
    await userEvent.click(files.getByRole('button', { name: 'Show all 200' }))
    await expect(await files.findByText('Hóa đơn 200.pdf')).toBeInTheDocument()
    await backToTop(files.getByText('Hóa đơn 1.pdf'))
  },
}

const DEEP = ['Clients', 'Reminders', 'Emails', 'Tax alert', 'Drafts', 'Notes from the interviews']
const nested = () => update(s => {
  const base = s.documents.find(one => one.id === 'review-notes')!
  const made = DEEP.map((title, i): Doc => ({ ...base, id: `deep-${i}`, title, project: PROJECT, owner: s.session.me, draft: true, ...(i && { parent: `deep-${i - 1}` }) }))
  return { documents: [...s.documents, ...made] }
})

export const Nested: Story = { ...page(LIST, { setup: nested }), name: 'Documents inside documents, six deep' }

export const NestedOnAPhone: Story = {
  ...framed('nested', 320),
  name: 'A document six deep still shows its title at 320 px',
  play: async ({ canvasElement }) => {
    const { doc } = await opened(canvasElement, 'nested', 'a.title[href*="deep-5"]')
    const title = doc.querySelector<HTMLElement>('a.title[href*="deep-5"]')!
    await waitFor(() => expect(title.getBoundingClientRect().width, 'room for the title').toBeGreaterThanOrEqual(80))
  },
}

export const Unread: Story = {
  ...page(LIST, { setup: () => withFiles([
    file('f-failed', 'Phỏng vấn khách hàng tháng 12.pdf', { text: 'failed' }),
    file('f-kind', 'Bảng giá dịch vụ.pdf', { text: 'unsupported' }),
  ]) }),
  name: 'Files that Legan can’t read',
}

export const UnreadOnAPhone: Story = {
  ...framed('unread', 390),
  name: 'A file that Legan can’t read says the whole reason at 390 px',
  play: async ({ canvasElement }) => {
    const { doc } = await opened(canvasElement, 'unread', '.fac-doc-file .reslink-sub')
    const reasons = [...doc.querySelectorAll<HTMLElement>('.fac-doc-file .reslink-sub')]
    await expect(reasons).toHaveLength(2)
    await waitFor(() => { for (const one of reasons) expect(one.scrollWidth, one.textContent).toBeLessThanOrEqual(one.clientWidth) })
  },
}

export const Refused: Story = {
  ...page(LIST, { setup: () => update({ projectUploads: [
    { id: 'up-1', fileId: 'f-1', project: PROJECT, name: `${UNBROKEN}.exe`, kind: null, size: 1000, progress: 0, error: 'This file type isn’t supported' },
  ] }) }),
  name: 'An upload that was refused, with a long name',
}

export const RefusedOnAPhone: Story = {
  ...framed('refused', 320),
  name: 'The reason of a refused upload takes at most two lines at 320 px',
  play: async ({ canvasElement }) => {
    const { doc } = await opened(canvasElement, 'refused', '.fac-doc-upload-note')
    const text = doc.createRange()
    text.selectNodeContents(doc.querySelector('.fac-doc-upload-note')!)
    await waitFor(() => expect(new Set([...text.getClientRects()].map(line => Math.round(line.top))).size, 'lines').toBeLessThanOrEqual(2))
  },
}

export const CutTitle: Story = {
  ...page(LIST, { setup: () => patch('documents', 'review-notes', { title: LONG.repeat(2) }) }),
  name: 'A title that is cut can be read in full from the list',
  play: async ({ canvasElement }) => {
    const full = getState().documents.find(one => one.id === 'review-notes')!.title
    const title = await within(await within(canvasElement).findByRole('main')).findByRole('link', { name: full })
    await expect(title.scrollWidth, 'the title is cut').toBeGreaterThan(title.clientWidth)
    await userEvent.hover(title)
    await waitFor(() => expect(title.title || screen.queryByRole('tooltip')?.textContent).toBe(full))
  },
}

export const KeysMoveTheFocus: Story = {
  ...page(LIST),
  name: 'J and K move the focus, so a screen reader says the title',
  play: async ({ canvasElement }) => {
    const list = within(await within(canvasElement).findByRole('group', { name: 'Documents' }))
    const [first, second] = list.getAllByRole('link')
    await userEvent.keyboard('j')
    await waitFor(() => expect(first).toHaveFocus())
    await userEvent.keyboard('j')
    await waitFor(() => expect(second).toHaveFocus())
    await userEvent.keyboard('k')
    await waitFor(() => expect(first).toHaveFocus())
    const row = first!.closest('.row')!
    await expect(getComputedStyle(first!).outlineStyle).toBe('none')
    await expect(getComputedStyle(row).outlineStyle).toBe('solid')
    await expect(getComputedStyle(row).outlineWidth).toBe('2px')
    await expect(getComputedStyle(row).outlineOffset).toBe('-2px')
  },
}

export const OIsNotOpen: Story = {
  ...page(LIST),
  name: 'O alone opens no document, so O then P can go on',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('group', { name: 'Documents' })
    await userEvent.keyboard('j')
    await waitFor(() => expect(canvasElement.querySelector('.fac-doc-row.focused')).toBeVisible())
    await userEvent.keyboard('o')
    await expect(getRoute().path).toBe(LIST)
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(getRoute().path).not.toBe(LIST))
  },
}
