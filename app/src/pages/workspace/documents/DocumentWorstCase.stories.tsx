import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { RevisionDialog } from './RevisionDialog.tsx'
import { addCongVan } from './storySetups.ts'
import type { Block, Doc, HeadingBlock, Person } from '../../../../../shared/index.ts'

const meta = {
  title: 'Pages/Document worst case',
  id: 'pages-document-worst-case',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ID = 'worst-case'
const TITLE = 'Biên bản nghiệm thu kho lạnh Bến Sông'
const LONG_NAME = 'Nguyễn Hoàng Phương Thảo Bảo Ngọc Minh Châu Quỳnh Anh'
const LONG_WORD = 'https://kho.example.com/bien-ban/' + 'nghiemthukholanh'.repeat(10)

const para = (id: string, text: string): Block => ({ id, type: 'p', text })
const heading = (id: string, text: string): HeadingBlock => ({ id, type: 'h', text })

const ORDINARY: Block[] = [
  heading('h', 'Kết quả đo nhiệt độ'),
  para('p1', 'Kho giữ được âm mười tám độ trong ba ngày liên tiếp, kể cả lúc mở cửa nhận hàng.'),
  para('p2', 'Hai cảm biến ở dãy C báo chậm hơn các cảm biến khác khoảng bốn phút.'),
]

function add(doc: Partial<Doc> = {}, others: Partial<Doc>[] = []) {
  const me = getState().session.me
  const body = doc.body ?? ORDINARY
  const whole = { owner: me, pinned: false, team: 'mkt', visibility: 'Advisory', updated: 'Jan 15', group: 'week' }
  const made = {
    ...whole, id: ID, title: TITLE, body, touched: Date.now(), revision: 2,
    revisions: [
      { n: 2, who: me, date: 'Jan 15, 2027', time: '9:40 AM', body },
      { n: 1, who: me, date: 'Jan 14, 2027', time: '4:30 PM', body: body.slice(0, 1) },
    ],
    ...doc,
  } as Doc
  update(s => ({ documents: [made, ...others.map(other => ({ ...whole, body: [], ...other }) as Doc), ...s.documents] }))
}

const onPage = (setup: () => void) => page(`/document/${ID}`, { setup })
const onHistory = (setup: () => void) => page(`/document/${ID}?v=history`, { setup })
const historyOf = async (title = TITLE) => within(await screen.findByRole('dialog', { name: 'History for ' + title }))
const settled = async () => {
  await document.fonts.ready
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
}
const textBox = (node: Node) => {
  const range = node.ownerDocument!.createRange()
  range.selectNodeContents(node)
  return range
}
const linesIn = (node: Node) => new Set([...textBox(node).getClientRects()].filter(rect => rect.width > 0).map(rect => Math.round(rect.top))).size
const isInside = (inner: DOMRect, outer: DOMRect) => inner.left >= outer.left - 1 && inner.right <= outer.right + 1

export const HistoryOrdinary: Story = {
  ...onHistory(() => add()),
  name: 'Version history, two versions',
  play: async () => {
    const d = await historyOf()
    await expect(d.getAllByRole('option')).toHaveLength(2)
    await waitFor(() => expect(d.getByText('What version 2 changed from version 1.')).toBeVisible())
  },
}

const HISTORY = 'pages-document-worst-case--history-ordinary'
const historyAt = (width: number): Story => ({
  ...inFrame(HISTORY, width, `Version history at ${width} pixels`),
  name: `Version history can be read and used at ${width} pixels`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, HISTORY, found => !!found.querySelector('.ws-vh-b.wx-p p'))
    await doc.fonts.ready
    const box = (selector: string) => doc.querySelector(selector)!.getBoundingClientRect()
    const shown = box('.ws-vh-body')
    await expect(box('.ws-vh-b.wx-p p').width, 'the text of a version keeps a readable width').toBeGreaterThanOrEqual(200)
    await expect(isInside(box('.ws-vh-bar [role=switch]'), shown), 'the switch for changes is inside the dialog').toBe(true)
    const restore = [...doc.querySelectorAll('.ws-vh-bar button')].find(button => button.textContent === 'Restore version')!
    await expect(isInside(restore.getBoundingClientRect(), shown), 'the button that restores a version is inside the dialog').toBe(true)
  },
})

export const HistoryAt390: Story = historyAt(390)

export const HistoryAt320: Story = historyAt(320)

export const HistoryHeadAt390: Story = {
  ...inFrame(HISTORY, 390, 'The head of the version history at 390 pixels'),
  name: 'The head of the version history stays on one line at 390 pixels',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, HISTORY, found => !!found.querySelector('.ws-vh-head b'))
    await doc.fonts.ready
    const said = [...doc.querySelector('.ws-vh-head')!.childNodes].find(node => node.nodeType === Node.TEXT_NODE)!
    await expect(said.textContent).toBe('History for ')
    await expect(linesIn(said), '“History for” is on one line beside a longer title').toBe(1)
  },
}

const ADDRESS_TITLE = 'Biên bản ' + LONG_WORD

export const HistoryLongWord: Story = {
  ...onHistory(() => add({ title: ADDRESS_TITLE, body: [heading('h', 'Ảnh chụp ' + LONG_WORD), ...ORDINARY.slice(1)] })),
  name: 'A long address in a title and a heading wraps in the version history',
  play: async () => {
    const d = await historyOf(ADDRESS_TITLE)
    await waitFor(() => expect(d.getByRole('heading', { level: 2, name: /^Ảnh chụp/ })).toBeVisible())
    await settled()
    const pane = document.querySelector('.ws-vh-doc')!.getBoundingClientRect()
    for (const el of document.querySelectorAll('.ws-vh-title, .ws-vh-b h2')) {
      await expect(textBox(el).getBoundingClientRect().right, `the ${el.tagName} ends inside the pane`).toBeLessThanOrEqual(pane.right)
    }
  },
}

const AMOUNTS = ['12.450.000.000', '118.900.000.000', '7.315.250.000', '46.080.000.000', '903.775.500.000', '1.088.520.750.000']

export const HistoryTableAmounts: Story = {
  ...onHistory(() => add({ body: [{ id: 't', type: 'table', rows: [
    ['Hạng mục', 'Quý 1', 'Quý 2', 'Quý 3', 'Quý 4', 'Cả năm', 'Lũy kế'],
    ['Thi công kho lạnh và hệ thống chữa cháy', ...AMOUNTS],
    ['Thiết bị', ...AMOUNTS.toReversed()],
  ] }] })),
  name: 'Amounts in a table stay whole in the version history',
  play: async () => {
    const d = await historyOf()
    await waitFor(() => expect(d.getAllByRole('cell', { name: AMOUNTS[0]! })).not.toHaveLength(0))
    await settled()
    for (const amount of AMOUNTS) for (const cell of d.getAllByRole('cell', { name: amount })) await expect(linesIn(cell), `${amount} is on one line`).toBe(1)
  },
}

const LINKED = 'Phụ lục 2: Sơ đồ vị trí cảm biến'

export const HistoryLinkedDocument: Story = {
  ...onHistory(() => add({ body: [...ORDINARY, { id: 'd', type: 'doc', ref: 'phu-luc-2' }] }, [{ id: 'phu-luc-2', title: LINKED }])),
  name: 'A linked document has its title in the version history',
  play: async () => {
    await historyOf()
    await waitFor(() => expect(document.querySelector('.ws-vh-link')).toBeVisible())
    await expect(document.querySelector('.ws-vh-link')).toHaveTextContent(LINKED)
  },
}

const PAGES = [
  'Phụ lục 1: Danh mục thiết bị lạnh, máy phát điện dự phòng và hệ thống báo cháy đã bàn giao cho bên thuê kho, kèm số máy, năm sản xuất, tình trạng khi nhận và tên người kiểm tra của từng thiết bị trong bốn dãy kho',
  'Phụ lục 2: Biên bản đo nhiệt độ từng dãy kệ trong ba ngày chạy thử, có chữ ký của hai bên và ảnh chụp màn hình của từng cảm biến lúc sáu giờ sáng, mười hai giờ trưa và sáu giờ chiều',
  'Ô',
]

export const LongPageTitles: Story = {
  ...onPage(() => add({}, PAGES.map((title, i) => ({ id: `trang-${i}`, title, parent: ID })))),
  name: 'Pages with long titles do not run into each other',
  play: async ({ canvasElement }) => {
    const pages = await within(canvasElement).findByRole('group', { name: 'Pages' })
    await settled()
    const links = within(pages).getAllByRole('link')
    await expect(links).toHaveLength(PAGES.length)
    const words = links.map(link => textBox(link).getBoundingClientRect())
    for (const [i, own] of words.slice(1).entries()) {
      await expect(words[i]!.bottom - own.top, `how far the title of page ${i + 1} runs into the title of page ${i + 2}`).toBeLessThanOrEqual(0)
    }
  },
}

export const ListPastHundred: Story = {
  ...onPage(() => add({ body: Array.from({ length: 120 }, (_, i): Block => ({ id: `m${i}`, type: 'ol', text: `Kiện hàng số ${i + 1} đã kiểm tra.` })) })),
  name: 'A numbered list keeps a gap after its number past one hundred',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    for (const n of [9, 99, 100, 120]) {
      const text = await c.findByText(`Kiện hàng số ${n} đã kiểm tra.`)
      await settled()
      const number = text.closest('.ws-li-row')!.querySelector('.wx-num')!
      await expect(number).toHaveTextContent(`${n}.`)
      const said = document.createRange()
      said.setStart(number.firstChild!, 0)
      said.setEnd(number.childNodes.length > 1 ? number.childNodes[1]! : number.firstChild!, number.childNodes.length > 1 ? 1 : `${n}.`.length)
      await expect(textBox(text).getBoundingClientRect().left - said.getBoundingClientRect().right, `the gap after ${n}.`).toBeGreaterThanOrEqual(3)
    }
  },
}

export const LongEditorName: Story = {
  ...onPage(() => {
    update(s => ({ people: [...s.people, { id: 'long', name: LONG_NAME, initials: 'QA', color: '#68628B', teams: ['mkt'] } as Person] }))
    add({ revisions: [{ n: 1, who: 'long', date: 'Jan 15, 2027', time: '10:40 AM', body: ORDINARY }], revision: 1, saved: '10:40 AM', updatedBy: 'long' } as Partial<Doc>)
  }),
  name: 'The time of the last edit stays whole beside a long name',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: /Document metadata/ }))
    const box = within(await screen.findByRole('dialog', { name: 'Document metadata' }))
    const edit = await box.findByRole('button', { name: /Last edit by/ })
    await settled()
    await expect(edit).toHaveTextContent(LONG_NAME)
    const when = edit.querySelector('small')!
    await expect(when).toHaveTextContent('10:40 AM')
    await expect(when.scrollWidth, 'the date and time are not cut').toBeLessThanOrEqual(when.clientWidth)
  },
}

const PROJECT = 'Nâng cấp chuỗi kho lạnh miền Tây và trung tâm phân phối Bến Sông giai đoạn hai, từ quý một đến quý bốn'

export const LongProjectName: Story = {
  ...onPage(() => {
    update(s => ({ projects: s.projects.map(p => (p.id === 'q1-launch' ? { ...p, name: PROJECT } : p)) }))
    add({ project: 'q1-launch' })
  }),
  name: 'A project name that is cut under the title can be read',
  play: async ({ canvasElement }) => {
    const link = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLElement>('.ws-doc-place')
      if (!found) throw new Error('The project is not under the title yet')
      return found
    })
    await settled()
    const name = link.querySelector('span')!
    await expect(name).toHaveTextContent(PROJECT)
    if (name.scrollWidth <= name.clientWidth) return
    if (link.title === PROJECT || name.title === PROJECT) return
    await userEvent.hover(link)
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(PROJECT))
  },
}

const SAME_START = 'Biên bản đo nhiệt độ từng dãy kệ trong ba ngày chạy thử, có chữ ký của hai bên và ảnh chụp, '

export const LongLinkTitles: Story = {
  ...onPage(() => add({ body: [...ORDINARY, { id: 'd1', type: 'doc', ref: 'day-a' }, { id: 'd2', type: 'doc', ref: 'day-b' }] }, [
    { id: 'day-a', title: SAME_START + 'dãy A' }, { id: 'day-b', title: SAME_START + 'dãy B' },
  ])),
  name: 'Two links with the same long start can be told apart',
  play: async ({ canvasElement }) => {
    const link = (await within(canvasElement).findByText(SAME_START + 'dãy A')).closest('a')!
    await settled()
    const name = link.querySelector('span:last-child') as HTMLElement
    if (name.scrollWidth <= name.clientWidth) return
    if (link.title.endsWith('dãy A') || name.title.endsWith('dãy A')) return
    await userEvent.hover(link)
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('dãy A'))
  },
}

const CLAUSES = 80

export const OutlinePastSixty: Story = {
  ...onPage(() => add({ body: Array.from({ length: CLAUSES }, (_, i) => [heading(`k${i}`, `Điều ${i + 1}`), para(`n${i}`, `Nội dung của điều ${i + 1}.`)]).flat() })),
  name: 'The outline marks where you are past sixty headings',
  play: async ({ canvasElement }) => {
    const rail = await within(canvasElement).findByRole('button', { name: 'Open table of contents' })
    const marked = () => rail.querySelectorAll('.on').length
    await waitFor(() => expect(marked(), 'a mark at the start').toBe(1))
    const last = canvasElement.querySelector<HTMLElement>(`[data-block="n${CLAUSES - 1}"]`)!
    last.scrollIntoView({ block: 'end' })
    await waitFor(() => expect(last).toBeVisible())
    await waitFor(() => expect(marked(), 'a mark at the last heading').toBe(1))
  },
}

const TEXT = { title: 'Cảnh báo nhiệt độ', body: [para('p', 'Gửi thư khi kho ấm lên.')], criteria: [] }

export const RevisionsAYearApart: Story = {
  render: () => <main><RevisionDialog title="Revisions of BP-1284" approved={2} now={null} load={() => Promise.resolve(TEXT)} onClose={fn()}
    revisions={[{ n: 2, at: '2026-12-20T05:00:00Z', note: 'Approved by you' }, { n: 1, at: '2025-12-20T05:00:00Z', note: 'Approved by you' }]} /></main>,
  name: 'Two revisions a year apart have different dates',
  play: async () => {
    const d = within(await screen.findByRole('dialog', { name: 'Revisions of BP-1284' }))
    const [newer, older] = d.getAllByRole('option').map(row => row.querySelector('.ws-vh-note')!.textContent)
    await expect(newer).toContain('Dec 20')
    await expect(older, 'the older revision says that it is from another year').not.toBe(newer)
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
    const label = textBox(canvasElement.querySelector(`label[for="${value.id}"]`)!).getBoundingClientRect()
    const field = value.getBoundingClientRect()
    await expect(label.right <= field.left || label.bottom <= field.top, `the label ends at ${Math.round(label.right)}px, its value starts at ${Math.round(field.left)}px`).toBe(true)
  },
}
