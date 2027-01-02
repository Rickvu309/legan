import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { addCongVan, addDeck } from './storySetups.ts'
import type { Block, Doc, DocAccess, HeadingBlock, Person } from '../../../../../shared/index.ts'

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
const historyAt = (width: number, readable: number): Story => ({
  ...inFrame(HISTORY, width, `Version history at ${width} pixels`),
  name: `Version history can be read and used at ${width} pixels`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, HISTORY, found => !!found.querySelector('.ws-vh-b.wx-p p'))
    await doc.fonts.ready
    const box = (selector: string) => doc.querySelector(selector)!.getBoundingClientRect()
    const shown = box('.ws-vh-body')
    await expect(box('.ws-vh-b.wx-p p').width, 'the text of a version keeps a readable width').toBeGreaterThanOrEqual(readable)
    await expect(isInside(box('.ws-vh-bar [role=switch]'), shown), 'the switch for changes is inside the dialog').toBe(true)
    const restore = [...doc.querySelectorAll('.ws-vh-bar button')].find(button => button.textContent === 'Restore version')!
    await expect(isInside(restore.getBoundingClientRect(), shown), 'the button that restores a version is inside the dialog').toBe(true)
    const [newer, older] = within(doc.body).getAllByRole('option')
    await expect(isInside(newer!.getBoundingClientRect(), shown), 'the list of versions is inside the dialog').toBe(true)
    await expect(box('.ws-vh-rail').top, 'the list is under the text and its bar').toBeGreaterThanOrEqual(box('.ws-vh-bar').bottom - 1)
    await userEvent.click(older!)
    await waitFor(() => expect(within(doc.body).getByRole('region', { name: /^Version 1/ })).toBeVisible())
    older!.focus()
    fireEvent.keyDown(older!, { key: 'ArrowUp' })
    await waitFor(() => expect(newer).toHaveFocus())
    await expect(newer).toHaveAttribute('aria-selected', 'true')
  },
})

export const HistoryAt390: Story = historyAt(390, 200)

export const HistoryAt320: Story = historyAt(320, 190)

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
    const pane = document.querySelector('.ws-vh-doc')!
    await expect(pane.scrollWidth, 'the page of the version does not scroll sideways').toBeLessThanOrEqual(pane.clientWidth)
    const table = d.getByRole('group', { name: 'Table' })
    await expect(table.scrollWidth, 'the table scrolls sideways').toBeGreaterThan(table.clientWidth)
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

export const HistoryLinksOutOfReach: Story = {
  ...onHistory(() => add({ body: [...ORDINARY, { id: 'd', type: 'doc', ref: 'deleted-1' }, { id: 'o', type: 'doc', ref: 'private-1' }, { id: 'i', type: 'issue', ref: 'GONE-1' }] },
    [{ id: 'private-1', title: LINKED, owner: 'someone-else', visibility: 'Only you' }])),
  name: 'A link that this person cannot open says so and keeps its title private',
  play: async () => {
    await historyOf()
    await waitFor(() => expect(document.querySelectorAll('.ws-vh-link')).toHaveLength(3))
    await expect([...document.querySelectorAll('.ws-vh-link')].map(link => link.textContent.trim())).toEqual(['A document you can’t open', 'A document you can’t open', 'An issue you can’t open'])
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
    const startOf = (n: number) => textBox(c.getByText(`Kiện hàng số ${n} đã kiểm tra.`)).getBoundingClientRect().left
    await expect(startOf(99), 'the text of item 99 starts where that of item 9 does').toBeCloseTo(startOf(9), 0)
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

const LONG_PROJECT = 'Tư vấn điều chỉnh chủ trương đầu tư và cấp phép môi trường cho tổ hợp kho lạnh ven sông giai đoạn hai, gồm hồ sơ mời thầu và biên bản nghiệm thu'
const LONG_PERSON = 'Nguyễn Hoàng Phương Uyên Thảo'
const LONG_EMAIL = 'accounts.payable.and.receivable@finance.riverside-cold-storage.example'

const person = (id: string, name: string, email: string): Person => ({ ...getState().people[0]!, id, name, email })

function addShared(shared: number, more: Partial<Doc> = {}) {
  const me = getState().session.me
  const people = [
    person('long', LONG_PERSON, LONG_EMAIL),
    ...Array.from({ length: 60 }, (_, i) => person('guest-' + i, `Trần Văn ${i + 1}`, `guest${i + 1}@clients.example`)),
  ]
  const access: DocAccess[] = [{ person: me, role: 'Owner' }, ...people.slice(1, shared + 1).map((p): DocAccess => ({ person: p.id, role: 'Can view' }))]
  update(s => ({
    people: [...s.people, ...people],
    documents: [{ id: 'shared', title: TITLE, owner: me, visibility: 'Restricted', body: [{ id: 'p', type: 'p', text: 'Kho giữ được âm mười tám độ.' }], access, ...more } as Doc, ...s.documents],
  }))
}

const longPlace = () => {
  const project = getState().projects[0]!.id
  update(s => ({ projects: s.projects.map(p => (p.id === project ? { ...p, name: LONG_PROJECT } : p)) }))
  return project
}

export const FortyPeople: Story = { ...page('/document/shared', { setup: () => addShared(40) }), name: 'A document forty people can open' }
export const FewPeople: Story = { ...page('/document/shared', { setup: () => addShared(2) }), name: 'A document three people can open' }
export const LongPlace: Story = { ...page('/document/shared', { setup: () => addShared(2, { project: longPlace() }) }), name: 'A document in a project with a long name' }
export const LongPlaceDeck: Story = {
  ...page('/document/market-entry-deck', { setup: () => {
    addDeck()
    const project = longPlace()
    update(s => ({ documents: s.documents.map(d => (d.id === 'market-entry-deck' ? { ...d, project } : d)) }))
  } }), name: 'A deck in a project with a long name',
}

const inWindow = (id: string, width: number, height: number, title: string) => ({
  render: () => <iframe title={title} src={`iframe.html?id=pages-document-worst-case--${id}&viewMode=story`} style={{ display: 'block', width, height, border: 0 }} />,
})

const opened = async (canvasElement: HTMLElement, id: string) => {
  const { doc, win } = await frameReady(canvasElement, 'pages-document-worst-case--' + id, found => !!within(found.body).queryByRole('button', { name: 'Share' }))
  const user = userEvent.setup({ document: doc })
  await user.click(within(doc.body).getByRole('button', { name: 'Share' }))
  const dialog = await within(doc.body).findByRole('dialog', { name: 'Share' })
  return { doc, win, user, dialog, d: within(dialog) }
}

const isWhollyIn = (inner: Element, outer: DOMRect) => {
  const box = inner.getBoundingClientRect()
  return box.width > 0 && box.top >= outer.top - 1 && box.bottom <= outer.bottom + 1 && box.left >= outer.left - 1 && box.right <= outer.right + 1
}

const everyoneInReach = (width: number, height: number): Story => ({
  ...inWindow('forty-people', width, height, `Sharing at ${width} by ${height}`),
  name: `Sharing with forty people in a ${width} by ${height} window, the list scrolls and everything stays in reach`,
  play: async ({ canvasElement }) => {
    const { win, dialog, d } = await opened(canvasElement, 'forty-people')
    const screen = new DOMRect(0, 0, win.innerWidth, win.innerHeight)
    const inside = () => dialog.getBoundingClientRect()
    await waitFor(() => expect(isWhollyIn(dialog, screen), 'the window holds the whole box').toBe(true))
    await expect(isWhollyIn(d.getByRole('button', { name: 'Copy link' }), inside()), 'Copy link is in the box').toBe(true)
    await expect(isWhollyIn(d.getByRole('combobox', { name: 'Add people' }), inside()), 'Add people is in the box').toBe(true)
    for (const name of [/^Access for Trần Văn 40\b/, /^Access for anyone in/]) {
      const control = d.getByRole('button', { name })
      control.focus()
      await waitFor(() => expect(isWhollyIn(control, inside()), `${name} comes into the box`).toBe(true))
    }
    await expect(isWhollyIn(d.getByRole('button', { name: 'Copy link' }), inside()), 'Copy link stays').toBe(true)
    await expect(dialog.scrollHeight, 'only the list of people scrolls').toBeLessThanOrEqual(dialog.clientHeight + 1)
  },
})

export const FortyPeopleZoomed: Story = everyoneInReach(720, 450)
export const FortyPeopleOnPhone: Story = everyoneInReach(360, 700)

export const FindPeople: Story = {
  ...inWindow('few-people', 360, 700, 'Finding people'),
  name: 'Adding people finds a name typed without accents, shows it beside a long address and says who is highlighted',
  play: async ({ canvasElement }) => {
    const { win, user, d } = await opened(canvasElement, 'few-people')
    const field = d.getByRole('combobox', { name: 'Add people' })
    await expect(field, 'at rest').toHaveAttribute('aria-expanded', 'false')
    await user.type(field, 'uyen t')
    const found = await d.findByRole('option', { name: new RegExp(LONG_PERSON) })
    const row = found.getBoundingClientRect()
    const name = within(found).getByText(new RegExp(LONG_PERSON)).getBoundingClientRect(), address = within(found).getByText(/@/).getBoundingClientRect()
    await expect(address.top, 'the address stands under the name').toBeGreaterThanOrEqual(name.bottom - 1)
    for (const [what, box] of [['the name', name], ['the address', address]] as const) {
      await expect(box.width, `${what} shows`).toBeGreaterThan(40)
      await expect(box.right, `${what} ends inside its row`).toBeLessThanOrEqual(row.right)
      await expect(box.bottom, `${what} is not cut`).toBeLessThanOrEqual(row.bottom)
    }
    await expect(found.scrollWidth, 'nothing scrolls sideways').toBeLessThanOrEqual(found.clientWidth + 1)

    await user.clear(field)
    await user.type(field, 'tran van')
    const options = await d.findAllByRole('option')
    await expect(options.length).toBeGreaterThan(20)
    const says = (option: HTMLElement, when: string) => {
      expect(field, when).toHaveAttribute('aria-activedescendant', option.id)
      expect(option, when).toHaveAttribute('aria-selected', 'true')
    }
    says(options[0]!, 'opened')
    const at = options[4]!.getBoundingClientRect()
    for (const type of ['mouseover', 'mousemove']) options[4]!.dispatchEvent(new (win as Window & typeof globalThis).MouseEvent(type, { bubbles: true, clientX: at.left + 20, clientY: at.top + 8 }))
    await user.keyboard('{ArrowDown}'.repeat(12))
    await waitFor(() => says(options[12]!, 'twelve down, the pointer at rest'))
    await expect(isWhollyIn(options[12]!, d.getByRole('listbox').getBoundingClientRect()), 'the highlighted person is in view').toBe(true)

    await user.clear(field)
    await user.type(field, 'tran va')
    const list = d.getByRole('listbox')
    list.scrollTop = list.scrollHeight
    await expect(isWhollyIn(d.getAllByRole('option')[0]!, list.getBoundingClientRect()), 'scrolled away from the first person').toBe(false)
    await user.type(field, 'n')
    says(d.getAllByRole('option')[0]!, 'one more letter')
    await expect(isWhollyIn(d.getAllByRole('option')[0]!, list.getBoundingClientRect()), 'one more letter brings the highlighted person back into view').toBe(true)

    await user.clear(field)
    await user.type(field, 'zzz')
    await waitFor(() => expect(d.getByRole('status')).toHaveTextContent('No one found. Type an email to invite.'))
    await expect(field).toHaveAttribute('aria-expanded', 'false')
    await expect(field).not.toHaveAttribute('aria-activedescendant')
  },
}

export const RemoveByKeyboard: Story = {
  ...inWindow('few-people', 720, 450, 'Removing access'),
  name: 'Removing a person by keyboard keeps the focus in the sharing box',
  play: async ({ canvasElement }) => {
    const { doc, user, d } = await opened(canvasElement, 'few-people')
    d.getByRole('button', { name: /^Access for Trần Văn 1\b/ }).focus()
    await user.keyboard('{Enter}')
    const remove = await within(doc.body).findByRole('menuitem', { name: 'Remove access' })
    await user.keyboard('{ArrowUp}')
    await waitFor(() => expect(remove.classList.contains('active') || remove === doc.activeElement || doc.activeElement?.getAttribute('aria-activedescendant') === remove.id).toBe(true))
    await user.keyboard('{Enter}')
    await waitFor(() => expect(d.queryByText('Trần Văn 1')).toBeNull())
    await waitFor(() => expect(d.getByRole('combobox', { name: 'Add people' }), 'the focus goes to the field').toHaveFocus())
  },
}

const headAt = (id: string, what: string): Story => ({
  ...inWindow(id, 1280, 800, `The head of ${what}`),
  name: `The head of ${what} in a project with a long name keeps every button in reach`,
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-document-worst-case--' + id, found => !!found.querySelector('.ws-doc-panel .crumb'))
    await doc.fonts.ready
    const head = doc.querySelector<HTMLElement>('.ws-doc-panel > .panel-head')!, h = within(head)
    const place = head.querySelector<HTMLElement>('.crumb-parent')!, title = head.querySelector<HTMLElement>('.ws-crumb-title')!
    const buttons = [/favorite/i, 'Document options', 'Share', 'Copy link'].map(name => h.getByRole('button', { name }))
    await waitFor(() => { for (const button of buttons) expect(isWhollyIn(button, head.getBoundingClientRect()), button.textContent || button.getAttribute('aria-label')!).toBe(true) })
    await expect(head.getBoundingClientRect().right).toBeLessThanOrEqual(win.innerWidth)
    await expect(place.getBoundingClientRect().right, 'the place ends before the title').toBeLessThanOrEqual(title.getBoundingClientRect().left)
    await expect(title.clientWidth, 'the title keeps its room').toBeGreaterThan(80)
    await expect(place.querySelector('[title]')).toHaveAttribute('title', LONG_PROJECT)
  },
})

export const PlaceHead: Story = headAt('long-place', 'a document')
export const PlaceDeckHead: Story = headAt('long-place-deck', 'a deck')

const GROWTH = 'Doanh thu tháng 1 tăng 4,5 %'
const rows = (name: string) => Array.from({ length: 24 }, (_, i) => para(name + i, `Cửa hàng ${i + 1} gửi số liệu bán hàng trước thứ sáu.`))
const growthIn = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('.ws-editor [data-block]')].find(el => el.textContent.startsWith(GROWTH))

export const LongerThanScreen: Story = {
  ...onPage(() => add({ title: 'Kế hoạch tháng 1', body: [...rows('before'), para('growth', GROWTH + ', chủ yếu nhờ cửa hàng mới ở Quận 3.'), ...rows('after')] })),
  name: 'A document longer than the screen',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(growthIn(canvasElement)).toBeTruthy())
  },
}

const askAtTopEdge = (width: number, height: number): Story => ({
  ...inWindow('longer-than-screen', width, height, `Ask Legan at the top edge at ${width} by ${height}`),
  name: `Ask Legan moves below a sentence that is scrolled to the top edge in a ${width} by ${height} window`,
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-document-worst-case--longer-than-screen', growthIn)
    await doc.fonts.ready
    const sentence = growthIn(doc)!
    let scroller = sentence.parentElement!
    while (!/auto|scroll/.test(win.getComputedStyle(scroller).overflowY) || scroller.scrollHeight <= scroller.clientHeight) scroller = scroller.parentElement!
    const range = doc.createRange()
    range.setStart(sentence.firstChild!, 0)
    range.setEnd(sentence.firstChild!, GROWTH.length)
    const words = () => range.getBoundingClientRect()
    const edge = () => scroller.getBoundingClientRect().top
    const scrollTo = async (gap: number) => {
      const ended = new Promise(done => scroller.addEventListener('scrollend', done, { once: true }))
      scroller.scrollBy({ top: words().top - edge() - gap, behavior: 'instant' })
      await ended
      await expect(Math.abs(words().top - edge() - gap), `the sentence is ${gap}px under the top edge`).toBeLessThanOrEqual(1)
    }
    await scrollTo(200)
    const selection = win.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    const ask = () => {
      const button = doc.querySelector('.ed-ask button')
      expect(button, 'Ask Legan is shown').not.toBeNull()
      return button!.getBoundingClientRect()
    }
    await waitFor(() => expect(ask().bottom, 'the button is above the sentence').toBeLessThanOrEqual(words().top))
    await scrollTo(4)
    await waitFor(() => expect(ask().top, 'the button is below the sentence').toBeGreaterThanOrEqual(words().bottom))
    await expect(selection.toString()).toBe(GROWTH)
  },
})

export const AskAtTopEdgeOnPhone: Story = askAtTopEdge(390, 664)
export const AskAtTopEdgeWide: Story = askAtTopEdge(1280, 800)

const LONG_CHART = 'pages--deck-chart-data-long-labels'
const EIGHT_ROWS = 'pages--deck-table-fits-8'

const deckIn = (id: string, width: number, height: number, title: string) => ({
  render: () => <iframe title={title} src={`iframe.html?id=${id}&viewMode=story`} style={{ display: 'block', width, height, border: 0 }} />,
})

const notesReachable = (id: string, data: string, width: number, height: number): Story => ({
  ...deckIn(id, width, height, `Speaker notes under ${data} at ${width} by ${height}`),
  name: `Speaker notes under ${data} can be reached with a finger in a ${width} by ${height} window`,
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, id, found => !!found.querySelector('.dk-data'))
    await doc.fonts.ready
    const notes = doc.querySelector('.dk-notes')!
    const ancestors = (function* () { for (let at = notes.parentElement; at; at = at.parentElement) yield at })()
    const box = [...ancestors].find(at => at.scrollHeight > at.clientHeight + 1 && win.getComputedStyle(at).overflowY !== 'visible')
    if (box && /auto|scroll/.test(win.getComputedStyle(box).overflowY)) box.scrollTop = box.scrollHeight
    await waitFor(() => {
      const cut = Math.round(notes.getBoundingClientRect().bottom - doc.querySelector('.dk-doc-body')!.getBoundingClientRect().bottom)
      const holding = ['.dk-canvas-wrap', '.dk-data'].filter(part => win.getComputedStyle(doc.querySelector(part)!).overscrollBehaviorY === 'contain')
      const faults = [...(cut > 1 ? [`${cut}px of the speaker notes stay below the screen`] : []), ...holding.map(part => `${part} keeps the scroll of a finger to itself`)]
      expect(faults.join(', '), 'what stops the finger').toBe('')
    })
  },
})

export const NotesUnderChartOnPhone: Story = notesReachable(LONG_CHART, 'chart data', 390, 664)
export const NotesUnderChartSideways: Story = notesReachable(LONG_CHART, 'chart data', 844, 390)
export const NotesUnderTableOnPhone: Story = notesReachable(EIGHT_ROWS, 'a table', 390, 664)

export const NotesUnderChartWide: Story = {
  ...deckIn(LONG_CHART, 1440, 900, 'Speaker notes under chart data on a wide screen'),
  name: 'A slide, its chart data and the speaker notes fill a wide screen without scrolling',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, LONG_CHART, found => !!found.querySelector('.dk-data'))
    await doc.fonts.ready
    const stage = doc.querySelector('.dk-stage')!
    await waitFor(() => expect(stage.scrollHeight, 'nothing is left to scroll to').toBeLessThanOrEqual(stage.clientHeight + 1))
    const end = doc.querySelector('.dk-doc-body')!.getBoundingClientRect().bottom
    await expect(Math.abs(doc.querySelector('.dk-notes')!.getBoundingClientRect().bottom - end), 'the notes end at the bottom of the page').toBeLessThanOrEqual(1)
  },
}
