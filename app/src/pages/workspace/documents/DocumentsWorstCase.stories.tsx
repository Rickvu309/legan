import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { DeletedDocument, Doc, PaintedChart, PaintedSlide } from '../../../../../shared/index.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { getState, update } from '../../../lib/store.ts'
import { addPaintedDeck, editableDeck, paintedSample, serve } from '../../../lib/remote/testing/paintedDeck.ts'
import { addCongVan, addDeck } from './storySetups.ts'
import { block } from './documentTemplates.ts'

const meta = {
  title: 'Pages/Documents worst case',
  id: 'pages-documents-worst-case',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const DAY = 864e5
const LONG_NAME = 'Biên bản nghiệm thu hoàn thành hạng mục cải tạo mặt bằng văn phòng tầng 12 và danh mục tồn đọng cần khắc phục trước ngày bàn giao cho bên thuê, bản đã chỉnh sửa theo ý kiến của tư vấn giám sát'
const LONG_PROJECT = 'Tư vấn điều chỉnh chủ trương đầu tư và cấp phép môi trường cho tổ hợp kho lạnh ven sông giai đoạn hai'

const add = (id: string, more: Partial<Doc>) => update(s => ({
  documents: [{ id, title: id, owner: s.session.me, visibility: 'Only you', draft: true, body: [], ...more }, ...s.documents],
}))

const rowIn = (root: ParentNode, id: string) => waitFor(() => {
  const row = root.querySelector<HTMLElement>(`.ws-row[data-doc="${id}"]`)
  expect(row, 'the row of ' + id).not.toBeNull()
  return row!
})

const cardIn = (root: ParentNode, id: string) => waitFor(() => {
  const card = root.querySelector<HTMLElement>(`.doccard[data-doc="${id}"]`)
  expect(card, 'the pinned card of ' + id).not.toBeNull()
  return card!
})

const wide = (el: Element) => el.scrollWidth - el.clientWidth

export const OldDocumentGroup: Story = {
  ...page('/documents', { setup: () => { add('opened-long-ago', { title: 'Opened forty days ago', viewed: Date.now() - 40 * DAY }) } }),
  name: 'Recent, a document last opened 40 days ago is not under Today',
  play: async ({ canvasElement }) => {
    const row = await rowIn(canvasElement, 'opened-long-ago')
    await expect(row.querySelector('.wx-d')).toHaveTextContent('Viewed 1mo ago')
    await expect(row.closest('section')!.getAttribute('aria-label')).toBe('Earlier')
  },
}

export const OldDocumentYear: Story = {
  ...page('/documents', { setup: () => { add('pinned-years-ago', { title: 'Pinned years ago', pinned: true, updatedAt: '2023-03-03T09:00:00.000Z' }) } }),
  name: 'Documents, the card of a document from another year says the year',
  play: async ({ canvasElement }) => {
    const card = await cardIn(canvasElement, 'pinned-years-ago')
    await expect(card.querySelector('.doccard-sub')).toHaveTextContent(/^Updated Mar 3, 2023$/)
  },
}

export const LongNames: Story = {
  ...page('/documents', { setup: () => {
    const project = getState().projects[0]!.id
    update(s => ({ projects: s.projects.map(p => p.id === project ? { ...p, name: LONG_PROJECT } : p) }))
    add('long-name', { title: LONG_NAME, project, draft: false, visibility: 'Workspace', touched: Date.now() })
  } }),
  name: 'Documents, a name or a location that is cut can still be read whole',
  play: async ({ canvasElement }) => {
    const row = await rowIn(canvasElement, 'long-name')
    const parts = [['name', row.querySelector('.wx-n a')!, LONG_NAME], ['location', row.querySelector('.wx-w > span:last-child')!, LONG_PROJECT]] as const
    for (const [what, el, whole] of parts) {
      if (wide(el) <= 0) continue
      await expect(el.closest('[title]')?.getAttribute('title'), 'the cut ' + what + ' says its whole text').toBe(whole)
    }
  },
}

export const SampleOnPhone: Story = {
  ...page('/documents', { setup: () => { add('sample-on-phone', { title: 'Rủi ro khi gia hạn hợp đồng thuê văn phòng', sample: true, touched: Date.now() - 400 * DAY }) } }),
  name: 'Documents, a sample with a long name',
}

export const SampleOnPhoneAt320: Story = {
  ...inFrame('pages-documents-worst-case--sample-on-phone', 320, 'Documents at 320px'),
  name: 'Documents in a 320px window, the name of a sample keeps room to be read',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-documents-worst-case--sample-on-phone', found => !!found.querySelector('[data-doc="sample-on-phone"]'))
    const row = await rowIn(doc, 'sample-on-phone')
    await expect(row.querySelector('.wx-n a')!.getBoundingClientRect().width, 'the width left for the name').toBeGreaterThanOrEqual(64)
  },
}

const FILE = 'BCTC_hop_nhat_da_kiem_toan_quy_4_nam_2026_ban_cuoi_da_ky_so_va_dong_dau_gui_hoi_dong_quan_tri_va_ban_kiem_soat.xlsx'

export const PinnedFileName: Story = {
  ...page('/documents', { setup: () => { add('pinned-file-name', { title: 'Pinned file name', pinned: true, body: [block('p', FILE)] }) } }),
  name: 'Documents, a file name in the preview of a pinned card is not cut at the side',
  play: async ({ canvasElement }) => {
    const card = await cardIn(canvasElement, 'pinned-file-name')
    const preview = card.querySelector('.doccard-preview')!
    await expect(preview).toHaveTextContent(FILE)
    await expect(wide(preview), 'pixels of the preview past its side').toBeLessThanOrEqual(0)
  },
}

const deletedAt = Date.now() - 5 * DAY
const dayOf = (at: number) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(at)

const addDeleted = () => {
  const { me, workspace } = getState().session
  const gone = (id: string, title: string, parent: string): DeletedDocument => ({
    id, user: me, workspace, personal: true, time: deletedAt, children: [], projects: [], pin: -1, library: [],
    doc: { id, title, owner: me, visibility: 'Only you', draft: true, body: [], parent, updated: dayOf(deletedAt - 40 * DAY) },
  })
  add('parent-short', { title: 'Q1' })
  add('parent-long', { title: LONG_PROJECT })
  update({ deletedDocuments: [gone('gone-short', LONG_NAME, 'parent-short'), gone('gone-long', LONG_NAME, 'parent-long')] })
}

export const Deleted: Story = {
  ...page('/documents/recently-deleted', { setup: addDeleted }),
  name: 'Recently deleted, the day beside a document is the day it was deleted',
  play: async ({ canvasElement }) => {
    const list = await within(canvasElement).findByRole('list', { name: 'Recently deleted documents' })
    for (const date of list.querySelectorAll('.ws-deleted-date')) await expect(date).toHaveTextContent(dayOf(deletedAt))
  },
}

export const DeletedAt320: Story = {
  ...inFrame('pages-documents-worst-case--deleted', 320, 'Recently deleted at 320px'),
  name: 'Recently deleted in a 320px window, the parent page stays clear of Restore',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-documents-worst-case--deleted', found => found.querySelectorAll('.ws-deleted li').length === 2)
    for (const row of doc.querySelectorAll('.ws-deleted li')) {
      const restore = row.querySelector('.btn')!.getBoundingClientRect()
      const place = row.querySelector('.ws-deleted-place')
      if (!place?.getClientRects().length) continue
      const label = place.querySelector(':scope > span:last-child')!
      await expect(place.querySelector('.ico')!.getBoundingClientRect().right, 'the mark of the parent ends before Restore').toBeLessThanOrEqual(restore.left)
      await expect(label.clientWidth, 'the name of the parent has room').toBeGreaterThanOrEqual(Math.min(label.scrollWidth, 24))
    }
  },
}

const AMOUNT = -1284500000000000

const addAmount = () => {
  addDeck()
  const chart = { label: 'Biến động tổng tài sản', unit: 'đồng', series: [{ label: 'Năm 2026', value: AMOUNT }, { label: 'Năm 2027', value: 0 }] }
  update(s => ({ documents: s.documents.map(d => d.id === 'market-entry-deck' ? { ...d, slides: d.slides!.map((slide, i) => i === 3 ? { ...slide, chart } : slide) } : d) }))
}

const showsWhole = async (field: HTMLElement) => {
  await document.fonts.ready
  await expect((field as HTMLInputElement).value.replace(/\D/g, '')).toBe(String(-AMOUNT))
  await expect(wide(field), 'pixels of the amount that are cut').toBeLessThanOrEqual(0)
}

export const ChartAmount: Story = {
  ...page('/document/market-entry-deck', { setup: addAmount }),
  name: 'Deck, a large amount in the chart data shows every digit',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('option', { name: /^Slide 4,/ }))
    await showsWhole(await canvas.findByRole('textbox', { name: 'Point 1 value' }))
  },
}

const third = paintedSample.slides[2] as PaintedSlide
const amounts: PaintedChart = {
  node: third.html.match(/data-node="([^"]+:21)"/)![1]!, kind: 'column', categories: ['2026', '2027'], series: [{ name: 'Biến động tổng tài sản', values: [AMOUNT, 0] }],
}

export const PaintedChartAmount: Story = {
  ...page('/document/worst-amount', {
    setup: () => { addPaintedDeck('worst-amount') },
    beforeEach: () => {
      const desk = editableDeck((_, i) => (i === 2 ? { charts: [amounts] } : {}))
      return serve({ '/documents/worst-amount/slides': () => ({ body: desk.deck() }) }).restore
    },
  }),
  name: 'Slide editing, a large amount in the chart data shows every digit',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('option', { name: /^Slide 3: / }))
    await userEvent.click(await canvas.findByRole('button', { name: 'Edit chart data' }))
    await showsWhole(await canvas.findByRole('textbox', { name: '2026, Biến động tổng tài sản' }))
  },
}

const LONG_LABEL = 'Umsatzsteueridentifikationsnummer'

export const TemplateLongLabel: Story = {
  ...page('/document/cong-van-gia-han', { setup: () => {
    addCongVan()
    update(s => ({ documentTemplates: s.documentTemplates.map(t => t.id === 'cong-van' ? { ...t, fields: [{ id: 'taxId', label: LONG_LABEL, required: true }, ...t.fields] } : t) }))
  } }),
  name: 'Template fields, a label of one long word stays clear of its value',
  play: async ({ canvasElement }) => {
    const value = await within(canvasElement).findByRole('textbox', { name: LONG_LABEL })
    const words = document.createRange()
    words.selectNodeContents(canvasElement.querySelector<HTMLLabelElement>(`label[for="${value.id}"]`)!)
    const [label, field] = [words.getBoundingClientRect(), value.getBoundingClientRect()]
    await expect(label.right <= field.left || label.bottom <= field.top, `the label ends at ${Math.round(label.right)}px, its value starts at ${Math.round(field.left)}px`).toBe(true)
  },
}
