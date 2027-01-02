import { desktopPointer } from '../../../design-system/testing/pointer.tsx'
import { useRef, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, reset, update } from '../../../lib/store.ts'
import { Button, OverlayHost } from '../../../design-system/index.ts'
import { actions } from '../../../shell/actions.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { DocPage, DocumentSurface } from './index.ts'
import { Editor } from './Editor.tsx'
import { withVersion } from './deckSlides.ts'
import { addCongVan, addDeck } from './storySetups.ts'
import { requestReview } from './runReview.ts'
import { HOUSE_LOOK, TEMPLATE_FORMATS } from './pageFormats.ts'
import type { AgentSession, Block, Doc, SessionRun, DocRevision, DocumentVersion, Slide, SlideTable } from '../../../../../shared/index.ts'

type TextBlock = Extract<Block, { text: string }>
type Canvas = ReturnType<typeof within>
type SurfaceProps = ComponentProps<typeof DocumentSurface>

const leadLine = (text: string | RegExp) => (_: string, el: Element | null) => !!el?.classList?.contains('ws-review-lead-wide') && (typeof text === 'string' ? el!.textContent === text : text.test(el!.textContent!))
const leadState = (lead: Element) => {
  const view = lead.ownerDocument.defaultView!
  const spans = [...lead.querySelectorAll('.ws-review-lead-wide, .ws-review-lead-narrow')].filter(span => view.getComputedStyle(span).display !== 'none')
  if (spans.length !== 1) return { shown: spans.length }
  const box = lead.querySelector('.ws-review-lead-text')!
  const range = lead.ownerDocument.createRange()
  range.selectNodeContents(spans[0]!)
  const style = view.getComputedStyle(box)
  const ends = style.textOverflow === 'ellipsis' && style.overflowX === 'hidden' && style.whiteSpace === 'nowrap' && !/flex|grid/.test(style.display)
  const fit = range.getBoundingClientRect().width <= box.getBoundingClientRect().width + 0.5 ? 'whole' : ends ? 'ellipsis' : 'cut off'
  return { shown: 1, text: spans[0]!.textContent, fit }
}
const expectLead = (lead: Element, sentence: string, n: number, fit: string) => {
  const found = leadState(lead)
  expect(found.shown, 'exactly one lead sentence is shown, and so read').toBe(1)
  expect(found.text, 'the shown lead sentence').toBe(sentence)
  expect(found.text, 'the shown lead keeps its version').toContain('version ' + n)
  if (fit === 'whole') expect(found.fit, 'the lead sentence fits whole').toBe('whole')
  else expect(found.fit, 'the lead sentence fits whole or ends in an ellipsis').not.toBe('cut off')
}

const meta = {
  title: 'Pages/Document surface',
  id: 'pages-document-surface',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const NOTES: [string, ...string[]][] = [
  ['Where the kiosk stands', 'Morning sales held at 410 cups a day through November, with the queue peaking at 7:40.', 'The new oat milk option now makes up one order in five.'],
  ['What changed in December', 'Two school holidays moved the morning peak to 9:15 for most of the month.', 'Card payments passed cash for the first time, at 58 percent of orders.'],
  ['What the regulars told us', 'Most regulars want a loyalty stamp that works on the phone.', 'Several asked for a smaller cup at a lower price before 8:00.'],
  ['Stock and waste', 'Pastry waste fell from 14 to 9 items a day after the later delivery slot.', 'Milk orders now follow the weather forecast instead of a fixed list.'],
  ['Staffing', 'A second barista from 7:00 to 9:30 cut the longest wait from eleven minutes to six.', 'The Friday afternoon shift can drop to one person in January.'],
  ['Next steps', 'Trial the phone stamp card for four weeks starting the second Monday of January.', 'Price the small cup and test it on Tuesdays and Thursdays only.'],
]

function addFieldNotes(id = 'field-notes', notes = NOTES) {
  const me = getState().session.me
  let n = 0
  const block = (type: 'h' | 'p', text: string): TextBlock => ({ id: 'notes-' + ++n, type, text })
  const body = notes.flatMap(([heading, ...lines]) => [block('h', heading), ...lines.map(line => block('p', line))])
  update(s => ({ documents: [{
    id, title: 'Riverside kiosk field notes', owner: me, pinned: false, body, team: 'mkt', visibility: 'Advisory',
    revision: 1, revisions: [{ n: 1, who: me, date: 'Jan 15, 2027', body }], updated: 'Jan 15', group: 'week', touched: Date.now(),
  }, ...s.documents] }))
}

function Start({ setup, bare, children }: { setup?: () => void; bare?: boolean; children: ReactNode }) {
  useState(() => {
    reset()
    update(s => ({ session: { ...s.session, signedIn: true } }))
    setup?.()
  })
  return <div style={{ display: 'flex', gap: 16, padding: bare ? 0 : 24, background: 'var(--shell)', minHeight: '100dvh', boxSizing: 'border-box' }}>{children}</div>
}

const runOn = (id: string, session: string) => update(s => ({ agentSessions: [{ id: session, title: 'Update the notes', document: id, runs: [{ id: session + '-run', state: 'running', startedAt: '2027-01-16T09:00:00.000Z' } as SessionRun], activities: [] } as Partial<AgentSession> as AgentSession, ...s.agentSessions] }))
const endRun = (session: string) => update(s => ({ agentSessions: s.agentSessions.map(x => x.id !== session ? x : { ...x, runs: x.runs.map(r => ({ ...r, state: 'done' as const, endedAt: '2027-01-16T09:04:00.000Z' })) }) }))

function OnPage({ id, setup, query = {} }: { id: string; setup: () => void; query?: ComponentProps<typeof DocPage>['query'] }) {
  return (
    <Start bare setup={setup}>
      <div className="story-page" style={{ display: 'flex', flex: 1, height: '100dvh' }}><DocPage documentId={id} params={{ id }} query={query} /></div>
    </Start>
  )
}

const settle = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))

async function atWidth(canvasElement: HTMLElement, width: number, check: () => unknown) {
  const page = canvasElement.querySelector<HTMLElement>('.story-page')!
  const was = { flex: page.style.flex, minWidth: page.style.minWidth }
  page.style.flex = '0 1 ' + width + 'px'
  page.style.minWidth = '0'
  await settle()
  try {
    await expect(Math.round(page.getBoundingClientRect().width), 'story page width').toBeLessThanOrEqual(width)
    await check()
  } finally {
    Object.assign(page.style, was)
  }
  await settle()
}

function Surface({ id, view: first, mode, onAskAbout, width = 560, ask }: { id: string; view?: SurfaceProps['view']; mode?: SurfaceProps['mode']; onAskAbout?: SurfaceProps['onAskAbout']; width?: number; ask?: boolean }) {
  const [view, setView] = useState(first)
  const [history, setHistory] = useState(false)
  return (
    <div className="story-surface" style={{ display: 'flex', width, height: 640, background: 'var(--panel)', borderRadius: 'var(--r-panel)', boxShadow: 'inset 0 0 0 1px var(--rule)', overflow: 'hidden' }}>
      <DocumentSurface id={id} view={view} onViewChange={setView} history={history} onHistoryChange={setHistory} mode={mode} ask={ask}
        onAskLegan={() => {}} onAskAbout={onAskAbout} onOpenPage={() => {}} />
    </div>
  )
}

export const Reading: Story = {
  render: () => <Start setup={addFieldNotes}><Surface id="field-notes" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Title' })).toHaveValue('Riverside kiosk field notes'))
    await expect(c.getByRole('textbox', { name: 'Title' })).not.toHaveAttribute('readonly')
    await expect(c.getByText('Most regulars want a loyalty stamp that works on the phone.')).toBeVisible()
    const views = c.getByRole('radiogroup', { name: 'View' })
    await expect(within(views).getByRole('radio', { name: 'Reading' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(within(views).getByRole('radio', { name: 'Layout' }))
    await waitFor(() => expect(c.getByRole('group', { name: 'Page controls' })).toBeVisible())
    await userEvent.keyboard('{ArrowLeft}')
    await waitFor(() => expect(c.getByRole('radio', { name: 'Reading' })).toHaveAttribute('aria-checked', 'true'))
    await expect(c.getByRole('radio', { name: 'Reading' })).toHaveFocus()
  },
}

const outline = (canvasElement: HTMLElement) => within(canvasElement).queryByRole('navigation', { name: 'Document outline' })

export const ReadingOneHeading: Story = {
  name: 'Reading, one heading',
  render: () => <Start setup={() => addFieldNotes('one-heading', NOTES.slice(0, 1))}><Surface id="one-heading" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByText('The new oat milk option now makes up one order in five.')).toBeVisible())
    await expect(c.getByText('Where the kiosk stands')).toBeVisible()
    await expect(outline(canvasElement)).toBeNull()
    await expect(c.queryByRole('button', { name: 'Open table of contents' })).toBeNull()
    await expect(canvasElement.querySelector('.dr-rail')).toBeNull()
  },
}

export const ReadingTwoHeadings: Story = {
  name: 'Reading, two headings',
  render: () => <Start setup={() => addFieldNotes('two-headings', NOTES.slice(0, 2))}><Surface id="two-headings" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(outline(canvasElement)).toBeVisible())
    const rail = within(outline(canvasElement)!)
    const trigger = rail.getByRole('button', { name: 'Open table of contents' })
    await expect(trigger.children).toHaveLength(2)
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await userEvent.hover(outline(canvasElement)!)
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'true'))
    await expect(rail.getByRole('button', { name: 'Where the kiosk stands' })).toBeVisible()
    await expect(rail.getByRole('button', { name: 'What changed in December' })).toBeVisible()
    await userEvent.unhover(outline(canvasElement)!)
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'))
    trigger.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(rail.getByRole('button', { name: 'Where the kiosk stands' })).toHaveFocus())
    await userEvent.keyboard('{ArrowDown}')
    await expect(rail.getByRole('button', { name: 'What changed in December' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(trigger).toHaveFocus())
    await expect(c.queryByRole('button', { name: 'What changed in December' })).toBeNull()
  },
}

export const ReadingRailAtPhoneWidth: Story = {
  name: 'Reading, outline rail hides where the page leaves no margin',
  render: () => <OnPage id="rail-narrow" setup={() => addFieldNotes('rail-narrow', NOTES.slice(0, 2))} />,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(outline(canvasElement)).toBeVisible())
    for (const width of [320, 390]) {
      await atWidth(canvasElement, width, async () => {
        await waitFor(() => expect(outline(canvasElement)).toBeNull())
        await expect(within(canvasElement).queryByRole('button', { name: 'Open table of contents' })).toBeNull()
        await expect(within(canvasElement).getByText('What changed in December')).toBeVisible()
      })
      await waitFor(() => expect(outline(canvasElement)).toBeVisible())
    }
  },
}

export const ReadingFactsWrap: Story = {
  name: 'Reading, the project, date and version start on one edge when they wrap',
  render: () => <OnPage id="facts-narrow" setup={() => addFieldNotes('facts-narrow', NOTES.slice(0, 2))} />,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.ws-doc-by')).not.toBeNull())
    await atWidth(canvasElement, 240, async () => {
      const facts = [...canvasElement.querySelectorAll<HTMLElement>('.ws-doc-by > .ws-doc-meta')]
      const first = facts[0]!.getBoundingClientRect()
      const inset = (el: HTMLElement) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft)
      const wrapped = facts.filter(el => el.getBoundingClientRect().top > first.top + 4 && el.getBoundingClientRect().left <= first.left + 4)
      await expect(wrapped.length, 'a fact wraps').toBeGreaterThan(0)
      for (const el of wrapped) await expect(Math.abs(inset(el) - inset(facts[0]!))).toBeLessThanOrEqual(1)
    })
  },
}

export const ReadingRailWide: Story = {
  name: 'Reading, outline rail stays on a wide page',
  render: () => <OnPage id="rail-wide" setup={() => addFieldNotes('rail-wide', NOTES.slice(0, 2))} />,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(outline(canvasElement)).toBeVisible())
    const rail = outline(canvasElement)!
    const trigger = within(rail).getByRole('button', { name: 'Open table of contents' })
    await expect(trigger.children).toHaveLength(2)
    await userEvent.hover(rail)
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'true'))
    await expect(within(rail).getByRole('button', { name: 'What changed in December' })).toBeVisible()
  },
}

export const Layout: Story = {
  render: () => <Start setup={addFieldNotes}><Surface id="field-notes" view="layout" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('group', { name: 'Page controls' })).toBeVisible())
    await expect(c.getByRole('region', { name: /^Page 1 of/ })).toBeVisible()
    await expect(c.getByRole('radio', { name: 'Layout' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(c.getByRole('radio', { name: 'Reading' }))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Title' })).toBeVisible())
    await expect(c.queryByRole('group', { name: 'Page controls' })).toBeNull()
  },
}

const pageBox = (page: HTMLElement) => {
  const style = page.ownerDocument.defaultView!.getComputedStyle(page)
  return { font: style.fontFamily, left: parseFloat(style.paddingLeft), right: parseFloat(style.paddingRight) }
}
const mmPx = (mm: number) => mm * 96 / 25.4

const VN_REPORT = 'vn-report'
const VN_PARAGRAPH = 'Thị trường cà phê đóng chai tại TP. Hồ Chí Minh tăng khoảng 18% so với cùng kỳ năm trước. Nhu cầu tập trung ở nhóm nhân viên văn phòng từ 22 đến 35 tuổi, mua tại cửa hàng tiện lợi trong khung giờ 7:00 đến 9:30 sáng. Chúng tôi khuyến nghị khách hàng vào kênh cửa hàng tiện lợi trước, với hai dòng sản phẩm chủ lực.'
function addReport(id: string, sections: number, address?: string) {
  addFieldNotes(id)
  const body: Block[] = [
    ...(address ? [{ id: 'to', type: 'p', text: address } as Block] : []),
    ...Array.from({ length: sections }, (_, i): Block[] => [{ id: `s${i}`, type: 'h', level: 1, text: `${i + 1}. Bối cảnh và khuyến nghị` }, { id: `p${i}`, type: 'p', text: VN_PARAGRAPH }]).flat(),
    { id: 't', type: 'table', text: '', rows: [['Khoản mục', 'Quý II', 'Quý III'], ['Doanh thu (triệu đồng)', '4.200', '11.800'], ['Tổng cộng', '1.300', '4.100']] } as Block,
  ]
  update(s => ({ documents: s.documents.map(d => (d.id === id ? { ...d, title: 'Báo cáo thẩm định thị trường cà phê đóng chai', body } : d)) }))
}

export const LayoutMatchesExport: Story = {
  name: 'Layout shows the page the Word export makes',
  render: () => <Start setup={() => { addReport(VN_REPORT, 2); addCongVan() }}><Surface id={VN_REPORT} view="layout" /><Surface id="cong-van-gia-han" view="layout" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getAllByRole('region', { name: /^Page 1 of/ })).toHaveLength(2))
    const [house, letter] = c.getAllByRole('region', { name: /^Page 1 of/ }) as [HTMLElement, HTMLElement]
    await expect(house, 'no running header the file does not have').not.toHaveTextContent(getState().workspace.name)
    await expect(within(house).getByLabelText('Page number 1')).toHaveTextContent(/^1$/)
    await expect(pageBox(house).font.replaceAll('"', '').startsWith(HOUSE_LOOK.font), pageBox(house).font).toBe(true)
    await expect(Math.round(pageBox(house).left)).toBe(Math.round(mmPx(HOUSE_LOOK.margins.left)))
    const total = within(house).getByRole('cell', { name: '1.300' })
    await expect(getComputedStyle(total).textAlign, 'numbers line up on the right').toBe('right')
    await expect(getComputedStyle(total).fontWeight, 'the total row is bold').toBe('700')
    const format = TEMPLATE_FORMATS['cong-van']
    await expect(pageBox(letter).font.replaceAll('"', '').startsWith(format.font), pageBox(letter).font).toBe(true)
    await expect(Math.round(pageBox(letter).left)).toBe(Math.round(mmPx(format.margins.left)))
    await expect(Math.round(pageBox(letter).right)).toBe(Math.round(mmPx(format.margins.right)))
    await expect(within(letter).getByText('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM'), 'the letterhead is on the page').toBeVisible()
    await expect(within(letter).queryByLabelText('Page number 1')).toBeNull()
  },
}

export const LayoutFirstPage: Story = {
  name: 'Layout, a report opens with who it is for and its text on the first page',
  render: () => <OnPage id="vn-long" setup={() => addReport('vn-long', 14, 'Kính gửi: Ban Giám đốc Công ty Cà phê Mây Đồng')} query={{ view: 'layout' }} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const first = await c.findByRole('region', { name: /^Page 1 of/ })
    const title = within(first).getByRole('heading', { name: 'Báo cáo thẩm định thị trường cà phê đóng chai' })
    const address = within(first).getByText('Kính gửi: Ban Giám đốc Công ty Cà phê Mây Đồng')
    const text = within(first).getAllByText(VN_PARAGRAPH)[0]!
    await expect(address.getBoundingClientRect().top, 'the address sits under the title').toBeGreaterThanOrEqual(title.getBoundingClientRect().bottom)
    await expect(text.getBoundingClientRect().top, 'the text starts on the same page').toBeGreaterThan(address.getBoundingClientRect().bottom)
    await expect(getComputedStyle(address.closest('[data-block]')!).borderBottomStyle, 'a rule closes the opening block').toBe('solid')
    await expect(within(first).getByLabelText('Page number 1')).toHaveTextContent(/^1$/)
    const second = c.getByRole('region', { name: /^Page 2 of/ })
    await expect(within(second).getByText('Báo cáo thẩm định thị trường cà phê đóng chai'), 'the title runs along the top').toBeInTheDocument()
    await expect(within(second).queryByText(/^Kính gửi/)).toBeNull()
  },
}

const onSheets = (root: HTMLElement) => root.querySelectorAll<HTMLElement>('.dl-page')
const expectInsideSheets = async (root: HTMLElement) => {
  for (const [n, sheet] of [...onSheets(root)].entries()) {
    const scale = sheet.getBoundingClientRect().width / sheet.offsetWidth
    const floor = sheet.getBoundingClientRect().bottom - (parseFloat(getComputedStyle(sheet).paddingBottom) - 6) * scale
    for (const block of sheet.querySelectorAll('[data-block]')) await expect(block.getBoundingClientRect().bottom, `page ${n + 1} holds its text`).toBeLessThanOrEqual(floor)
  }
}
const patchDoc = (id: string, changes: object) => update(s => ({ documents: s.documents.map(d => (d.id === id ? { ...d, ...changes } : d)) }))
const LONG_HEADER = Array(120).fill('Điều khoản áp dụng cho toàn bộ kỳ báo cáo và các phụ lục kèm theo.').join(' ')

export const LayoutLongTableHeader: Story = {
  name: 'Layout, a table header longer than a page is drawn once and every row stays on a sheet',
  render: () => <OnPage id="long-header" query={{ view: 'layout' }} setup={() => {
    addFieldNotes('long-header')
    patchDoc('long-header', { body: [{ id: 'big', type: 'table', text: '', rows: [['Mục', LONG_HEADER], ...Array.from({ length: 60 }, (_, i) => [`Mục ${i + 1}`, `Nội dung ${i + 1}`])] }] })
  }} />,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('region', { name: /^Page 1 of/ })
    await expectInsideSheets(canvasElement)
    const text = [...onSheets(canvasElement)].flatMap(sheet => [...sheet.querySelectorAll('.dl-table tr')].map(row => row.lastElementChild!.textContent))
    await expect(text.filter(cell => /^Nội dung \d+$/.test(cell)), 'all 60 rows').toHaveLength(60)
    await expect(text.filter(cell => cell.startsWith('Điều khoản')).join('').length, 'the header is not repeated').toBeLessThanOrEqual(LONG_HEADER.length)
  },
}

const BOLD = Array(90).fill('Điều khoản áp dụng cho toàn bộ kỳ báo cáo và các phụ lục kèm theo.').join(' ')

export const LayoutBoldAcrossPages: Story = {
  name: 'Layout, bold text that runs over pages stays on the sheets, in a paragraph and in a table',
  render: () => <OnPage id="long-bold" query={{ view: 'layout' }} setup={() => {
    addFieldNotes('long-bold')
    patchDoc('long-bold', { body: [
      { id: 'text', type: 'p', text: BOLD, html: `<b>${BOLD}</b>` },
      { id: 'cells', type: 'table', text: '', rows: [['Mục', 'Nội dung'], ['Phụ lục', BOLD]], cellHtml: [[null, null], [null, `<b>${BOLD}</b>`]] },
    ] })
  }} />,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('region', { name: /^Page 1 of/ })
    await expect(onSheets(canvasElement).length, 'the text needs more than one page').toBeGreaterThan(2)
    await expectInsideSheets(canvasElement)
    const bold = [...canvasElement.querySelectorAll('.dl-page [data-block] b')].map(part => part.textContent).join('')
    await expect(bold.replace(/\s/g, ''), 'no word is lost at a page break').toBe((BOLD + BOLD).replace(/\s/g, ''))
  },
}

export const EnterWhileComposing: Story = {
  name: 'Enter ends a composed word and only then starts a paragraph',
  render: () => <Start setup={addFieldNotes}><Surface id="field-notes" /></Start>,
  play: async ({ canvasElement }) => {
    const first = await within(canvasElement).findByText(NOTES[0]![1]!)
    const field = first.closest<HTMLElement>('[contenteditable]')!
    const blocks = () => canvasElement.querySelectorAll('[data-block]').length
    const before = blocks()
    await userEvent.click(field)
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true })
    fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 })
    await settle()
    await expect(blocks()).toBe(before)
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(blocks()).toBe(before + 1))
  },
}

export const LayoutManyRecipients: Story = {
  name: 'Layout, a công văn to 80 offices shows every one',
  render: () => <OnPage id="cong-van-gia-han" query={{ view: 'layout' }} setup={() => {
    addCongVan()
    const letter = getState().documents.find(d => d.id === 'cong-van-gia-han')!
    patchDoc(letter.id, { fields: { ...letter.fields, recipient: Array.from({ length: 80 }, (_, i) => `Chi cục Thuế khu vực số ${i + 1}`).join('\n') } })
  }} />,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('region', { name: /^Page 1 of/ })
    await expectInsideSheets(canvasElement)
    const shown = [...canvasElement.querySelectorAll('.dl-grid p')].map(p => p.textContent).filter(line => /Chi cục Thuế khu vực số \d+/.test(line))
    await expect(shown).toHaveLength(80)
  },
}

async function printing(canvasElement: HTMLElement, fonts: Promise<unknown>, during: (print: ReturnType<typeof fn>) => Promise<void>) {
  const print = fn(), was = window.print
  Object.defineProperty(document.fonts, 'ready', { configurable: true, get: () => fonts })
  window.print = print
  try {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Document options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Download' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /^Print or save as PDF/ }))
    await during(print)
  } finally {
    window.print = was
    delete (document.fonts as { ready?: unknown }).ready
  }
}

export const PrintWaitsForFonts: Story = {
  name: 'Layout, printing waits for the page font',
  render: () => <OnPage id="print-fonts" setup={() => addFieldNotes('print-fonts')} />,
  play: async ({ canvasElement }) => {
    let arrive = () => {}
    await printing(canvasElement, new Promise<void>(done => { arrive = done }), async print => {
      await within(canvasElement).findByRole('region', { name: /^Page 1 of/ })
      await new Promise(done => setTimeout(done, 400))
      await expect(print, 'the font is still on its way').not.toHaveBeenCalled()
      arrive()
      await waitFor(() => expect(print).toHaveBeenCalledTimes(1))
    })
  },
}

export const PrintGivesUpOnFonts: Story = {
  name: 'Layout, printing goes ahead when the page font never arrives',
  render: () => <OnPage id="print-no-fonts" setup={() => addFieldNotes('print-no-fonts')} />,
  play: async ({ canvasElement }) => {
    await printing(canvasElement, new Promise(() => {}), async print => {
      await waitFor(() => expect(print).toHaveBeenCalledTimes(1), { timeout: 8000 })
    })
  },
}

const SOURCES: Block = { id: 'sources', type: 'table', text: '', rows: [['Hãng', 'Tăng trưởng', 'Nguồn'], ['Sao Mai', '18%', 'Xem nguồn'], ['Bến Lức', '12%', 'Xem nguồn']],
  cellHtml: [[null, null, null], ['<b>Sao Mai</b>', null, '<a href="https://example.com/1">Xem nguồn</a>'], [null, null, '<a href="https://example.com/2">Xem nguồn</a>']] } as Block
const addSources = (id: string) => () => { addFieldNotes(id); patchDoc(id, { body: [SOURCES] }) }
const linksIn = (root: ParentNode) => [...root.querySelectorAll('a[href^="https://example.com"]')].map(a => a.getAttribute('href'))

export const TableCellsKeepLinks: Story = {
  name: 'A table keeps its links and bold text through an edit, a new row and a new column',
  render: () => <OnPage id="cell-links" setup={addSources('cell-links')} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const cell = (row: number, column: number) => c.getByRole('textbox', { name: `Row ${row}, column ${column}` })
    await waitFor(() => expect(cell(2, 1).querySelector('b')).toHaveTextContent('Sao Mai'))
    await expect(linksIn(canvasElement)).toEqual(['https://example.com/1', 'https://example.com/2'])
    await userEvent.type(cell(3, 1), ' 2')
    await userEvent.click(c.getByRole('button', { name: 'Add row' }))
    await userEvent.click(c.getByRole('button', { name: 'Add column' }))
    await waitFor(() => {
      const table = getState().documents.find(d => d.id === 'cell-links')!.body![0] as { rows: string[][]; cellHtml?: (string | null)[][] }
      expect(table.rows[2]![0]).toContain('2')
      expect(table.cellHtml!.map(row => row.length), 'both grids grew together').toEqual(table.rows.map(row => row.length))
    }, { timeout: 4000 })
    await expect(linksIn(canvasElement), 'both links are still there').toEqual(['https://example.com/1', 'https://example.com/2'])
    await expect(cell(2, 1).querySelector('b')).toHaveTextContent('Sao Mai')
  },
}

export const TableCellsPasteFromSheet: Story = {
  name: 'Cells pasted from a spreadsheet fill the table from the cursor, and undo brings the old ones back',
  render: () => <OnPage id="cell-paste" setup={addSources('cell-paste')} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const grid = () => [...canvasElement.querySelectorAll('.ed-table tr')].map(row => [...row.querySelectorAll('.ed-cell')].map(cell => cell.textContent))
    const cell = await c.findByRole('textbox', { name: 'Row 3, column 2' })
    await userEvent.click(cell)
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/html', '<table><tbody><tr><td>21%</td><td><a href="https://example.com/3">Báo cáo</a></td></tr><tr><td>9%</td><td></td></tr></tbody></table>')
    clipboardData.setData('text/plain', '21%\tBáo cáo\n9%\t')
    cell.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
    await waitFor(() => expect(grid()).toEqual([['Hãng', 'Tăng trưởng', 'Nguồn'], ['Sao Mai', '18%', 'Xem nguồn'], ['Bến Lức', '21%', 'Báo cáo'], ['', '9%', '']]))
    await expect(linksIn(canvasElement)).toEqual(['https://example.com/1', 'https://example.com/3'])
    await expect(c.getByRole('textbox', { name: 'Row 4, column 3' })).toHaveFocus()
    await userEvent.keyboard('{Control>}z{/Control}')
    await waitFor(() => expect(grid()).toHaveLength(3))
    await expect(linksIn(canvasElement)).toEqual(['https://example.com/1', 'https://example.com/2'])
  },
}

export const LayoutTableLinks: Story = {
  name: 'Layout, a table shows the links and bold text of its cells',
  render: () => <OnPage id="cell-layout" setup={addSources('cell-layout')} query={{ view: 'layout' }} />,
  play: async ({ canvasElement }) => {
    const page = await within(canvasElement).findByRole('region', { name: /^Page 1 of/ })
    await expect(linksIn(page)).toEqual(['https://example.com/1', 'https://example.com/2'])
    await expect(page.querySelector('td b')).toHaveTextContent('Sao Mai')
  },
}

const addAutosavedDeck = () => {
  addDeck()
  const me = getState().session.me
  update(s => ({ documents: s.documents.map(d => {
    if (d.id !== 'market-entry-deck') return d
    const slides = d.slides!.map((slide, i) => i === 0 ? { ...slide, title: slide.title + ', bản cho hội đồng' } : slide)
    return { ...d, slides, versions: [{ n: 3, at: '2026-12-16T12:40:00', by: me, note: '', kept: false, slides }, ...d.versions!] }
  }) }))
}

const REPORT = 'report-autosaved'
const addAutosavedReport = (id: string) => () => {
  addFieldNotes(id)
  update(s => ({ documents: s.documents.map(d => {
    if (d.id !== id) return d
    const body = (d.body as TextBlock[]).map(b => b.id === 'notes-2' ? { ...b, text: b.text + ' The queue now clears by 8:05.' } : b)
    return { ...d, body, revision: 2, revisions: [{ n: 2, who: s.session.me, date: 'Jan 16, 2027', time: '12:40 PM', reason: 'saved' as string, kept: false, body } as DocRevision, ...d.revisions!] }
  }) }))
}
const reportBar = (canvasElement: HTMLElement) => canvasElement.querySelector('.dk-save-controls')!.parentElement!
const oneRow = (bar: Element) => {
  const tops = [...bar.children].filter(el => el.getClientRects().length).map(el => Math.round(el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2))
  return Math.max(...tops) - Math.min(...tops)
}

export const ReportAutosaveSaveVersion: Story = {
  name: 'Report, an autosave caught every edit, Save version keeps it',
  render: () => <OnPage id={REPORT} setup={addAutosavedReport(REPORT)} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const save = await c.findByRole('button', { name: 'Save version' })
    await expect(save).toBeEnabled()
    await expect(canvasElement.querySelector('.dk-save-state')).toHaveTextContent(/^Saved$/)
    await expect(c.queryByText(/Version \d saved|autosaved/)).toBeNull()
    await userEvent.click(save)
    await waitFor(() => expect(canvasElement.querySelector('.dk-save-state')).toHaveTextContent('Version 2 saved'))
    await expect(c.queryByRole('button', { name: 'Save version' })).toBeNull()
    const revisions = getState().documents.find(d => d.id === REPORT)!.revisions!
    await expect(revisions.map(r => r.n)).toEqual([2, 1])
    await expect(revisions[0]).toMatchObject({ n: 2, kept: true })
  },
}

export const ReportAutosaveAt320: Story = {
  name: 'Report bar with Save version at 320px',
  render: () => <OnPage id="report-autosaved-narrow" setup={addAutosavedReport('report-autosaved-narrow')} />,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', { name: 'Save version' })
    await atWidth(canvasElement, 320, async () => {
      const save = within(canvasElement).getByRole('button', { name: 'Save version' })
      await expect(save).toBeVisible()
      await expect(save).toHaveAttribute('title', 'Save version')
      await expect(canvasElement.querySelector('.dk-save-state')).not.toBeVisible()
      const bar = reportBar(canvasElement)
      await expect(oneRow(bar)).toBeLessThanOrEqual(1)
      await expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth)
      const panel = canvasElement.querySelector('.ws-doc-panel')!
      await expect(save.getBoundingClientRect().right).toBeLessThanOrEqual(panel.getBoundingClientRect().right + 0.5)
    })
  },
}

export const DeckAutosavedNarrow: Story = {
  name: 'Deck, an autosave caught every edit, in a narrow pane',
  render: () => <Start setup={addAutosavedDeck}><Surface id="market-entry-deck" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('button', { name: 'Save version' })).toBeVisible())
    await expect(canvasElement.querySelector('.dk-save-state')).toHaveTextContent('Saved')
    await expect(canvasElement.querySelector('.dk-save-state')).not.toBeVisible()
  },
}

export const Deck: Story = {
  render: () => <Start setup={addDeck}><Surface id="market-entry-deck" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 2,/ }))
    await expect(c.getByRole('button', { name: 'Layout: Action title' })).toBeVisible()
    await expect(c.getByRole('radio', { name: 'Layout' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(c.getByRole('radio', { name: 'Reading' }))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Slide 2 title' })).toBeVisible())
    await expect(c.queryByRole('listbox', { name: 'Slides' })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Open slide 4 in Layout' }))
    await waitFor(() => expect(c.getByRole('option', { name: /^Slide 4,/ })).toHaveAttribute('aria-selected', 'true'))
    await expect(c.getByRole('radio', { name: 'Layout' })).toHaveAttribute('aria-checked', 'true')
  },
}

export const OpenTwice: Story = {
  name: 'Open twice, second is read-only',
  render: () => <Start setup={addFieldNotes}><Surface id="field-notes" /><Surface id="field-notes" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByText('Read-only here. It’s open for editing elsewhere on this page.')).toBeVisible())
    const [editing, reading] = c.getAllByRole('textbox', { name: 'Title' })
    await expect(editing).not.toHaveAttribute('readonly')
    await expect(reading).toHaveAttribute('readonly')
    await expect(c.getAllByText(/^Read-only here/)).toHaveLength(1)
    await userEvent.type(editing!, ', week 2')
    await waitFor(() => expect(reading).toHaveValue('Riverside kiosk field notes, week 2'))
    const [typed] = c.getAllByText('Most regulars want a loyalty stamp that works on the phone.')
    await userEvent.type(typed!, ' Ask them again in January.')
    await waitFor(() => expect(c.getAllByText(/Ask them again in January\.$/)).toHaveLength(2))
  },
}

const LINE = 'Card payments passed cash for the first time, at 58 percent of orders.'

function sendServerEdit() {
  update(s => ({ documents: s.documents.map(d => d.id !== 'field-notes' ? d : {
    ...d,
    title: 'Riverside kiosk field notes, January',
    body: [
      ...(d.body as TextBlock[]).map(b => b.text === LINE ? { ...b, text: LINE + ' Legan checked this against the till reports.' }
        : b.text.startsWith('Pastry waste') ? { ...b, text: 'Pastry waste fell from 14 to 8 items a day after the later delivery slot.' } : b),
      { id: 'notes-legan-1', type: 'p' as const, text: 'Legan added a summary of the January trial at the end.', by: 'legan' },
    ],
  }) }))
}

export const ServerUpdate: Story = {
  name: 'Server update arrives',
  render: () => <Start setup={addFieldNotes}><Surface id="field-notes" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const line = await c.findByText(LINE)
    const scroller = line.closest('.ds-body')!
    line.scrollIntoView({ block: 'center' })
    await waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(0))
    const top = scroller.scrollTop
    line.focus()
    getSelection()!.setBaseAndExtent(line.firstChild!, 5, line.firstChild!, 13)
    await expect(getSelection()!.toString()).toBe('payments')
    sendServerEdit()
    await waitFor(() => expect(c.getByText(/Legan checked this against the till reports\.$/)).toBeVisible())
    await expect(c.getByText('Legan added a summary of the January trial at the end.')).toBeVisible()
    await expect(c.getByText(/^Pastry waste fell from 14 to 8/)).toBeVisible()
    await expect(c.getByRole('textbox', { name: 'Title' })).toHaveValue('Riverside kiosk field notes, January')
    await expect(c.getByText(/Legan checked this against the till reports\.$/)).toBe(line)
    await expect(line).toHaveFocus()
    await expect(getSelection()!.toString()).toBe('payments')
    await expect(Math.abs(scroller.scrollTop - top)).toBeLessThanOrEqual(1)
  },
}

export const UpdateDuringPress: Story = {
  ...page('/document/field-notes', { setup: () => { addFieldNotes('field-notes', [['Stock', 'Shelf seven.']]); return '/document/field-notes' } }),
  name: 'Text that arrives while the person presses is there before the caret is placed',
  play: async ({ canvasElement }) => {
    const line = await within(canvasElement).findByText('Shelf seven.', { selector: '[contenteditable]' })
    const arrive = () => update(s => ({ documents: s.documents.map(d => (d.id === 'field-notes' ? { ...d, body: d.body!.map(b => ('text' in b && b.text === 'Shelf seven.' ? { ...b, text: 'Shelf seven. Restored.' } : b)) } : d)) }))
    line.addEventListener('pointerdown', arrive, { once: true })
    line.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await new Promise<void>(resolve => queueMicrotask(() => queueMicrotask(() => queueMicrotask(resolve))))
    await expect(canvasElement.querySelector('.ws-doc-body')!.textContent).toContain('Shelf seven. Restored.')
  },
}

export const UpdateKeepsCaretInLink: Story = {
  ...page('/document/field-notes', { setup: () => { addFieldNotes('field-notes', [['Stock', 'See the price list today.']]); return '/document/field-notes' } }),
  name: 'Text that arrives before a pressed link leaves the caret at the pressed word',
  play: async ({ canvasElement }) => {
    const html = 'See the <a href="https://example.com">price list</a> today.'
    const write = (text: string, inner: string) => update(s => ({ documents: s.documents.map(d => (d.id === 'field-notes' ? { ...d, body: d.body!.map(b => (b.type === 'p' ? { ...b, text, html: inner } : b)) as Block[] } : d)) }))
    await within(canvasElement).findByText('See the price list today.')
    write('See the price list today.', html)
    await waitFor(() => expect(canvasElement.querySelector('.ws-doc-body a')).toBeVisible())
    const link = canvasElement.querySelector<HTMLElement>('.ws-doc-body a')!
    link.closest<HTMLElement>('[contenteditable]')!.focus()
    getSelection()!.collapse(link.firstChild, 'price '.length)
    write('Unsaved words first. See the price list today. More.', `Unsaved words first. ${html} More.`)
    await within(canvasElement).findByText(/^Unsaved words first\./)
    const caret = getSelection()!
    const field = canvasElement.querySelector<HTMLElement>('.ws-doc-body a')!.closest<HTMLElement>('[contenteditable]')!
    await expect(field).toHaveFocus()
    const range = document.createRange()
    range.selectNodeContents(field)
    range.setEnd(caret.focusNode!, caret.focusOffset)
    await expect(range.toString()).toBe('Unsaved words first. See the price ')
  },
}

function PressedLine() {
  const [incoming, setIncoming] = useState<Block[]>()
  const pressed = useRef(true)
  return <>
    <Editor initial={[{ id: 'tea', type: 'p', text: 'tea tea tea.' }, { id: 'next', type: 'p', text: 'Next line.' }]} incoming={incoming} pressed={pressed} />
    <Button onMouseDown={e => e.preventDefault()} onClick={() => setIncoming([{ id: 'tea', type: 'p', text: 'tea tea tea tea.' }, { id: 'next', type: 'p', text: 'Next line.' }])}>Bring back</Button>
  </>
}

export const UncertainPressGoesToEnd: Story = {
  name: 'A press whose place is not certain goes to the end of that line, and letters stay in the text',
  render: () => <PressedLine />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const field = (await c.findByText('tea tea tea.')).closest<HTMLElement>('[contenteditable]')!
    field.focus()
    getSelection()!.collapse(field.firstChild, 4)
    await userEvent.click(c.getByRole('button', { name: 'Bring back' }))
    await waitFor(() => expect(field).toHaveTextContent('tea tea tea tea.'))
    await expect(field).toHaveFocus()
    await userEvent.keyboard('cups')
    await expect(field).toHaveTextContent('tea tea tea tea.cups')
  },
}

const reviewedKey = (id: string) => 'legan.reviewed.' + id
const forget = (id: string) => () => { localStorage.removeItem(reviewedKey(id)) }
const RUN_LINE = 'Card payments passed cash for the first time, at 61 percent of orders.'
const RUN_ADDED = 'The phone stamp card trial starts on the second Monday of January, at both counters.'
const RUN_REMOVED = 'The Friday afternoon shift can drop to one person in January.'
const summary = (id: string, n: number, extra?: Partial<DocumentVersion>) => ({ id: `ver_${id}_${n}`, document: id, n, rev: n, at: `2027-01-1${n}T09:00:00.000Z`, applied: true, bytes: 1200, restoredFrom: null, reason: 'edit', by: getState().session.me, ...extra }) as DocumentVersion

function addRunNotes(id: string) {
  addFieldNotes(id)
  update(s => ({
    documents: s.documents.map(d => {
      if (d.id !== id) return d
      const after: Block[] = [...(d.body as TextBlock[]).filter(b => b.text !== RUN_REMOVED).map(b => (b.text === LINE ? { ...b, text: RUN_LINE } : b)), { id: 'notes-run-1', type: 'p', text: RUN_ADDED }]
      return { ...d, body: after, revision: 2, revisions: [{ n: 2, who: 'legan', date: 'Jan 16, 2027', body: after }, ...d.revisions!] }
    }),
    documentVersions: [summary(id, 1), summary(id, 2, { reason: 'agent', run: 'run-notes-1', by: 'legan' })],
  }))
}

const marks = (canvasElement: Element) => canvasElement.querySelectorAll('.ws-editor [data-changed]')
const lineX = (el: Element, pseudo: string) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el, pseudo).left)
const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs)
const changesGroup = (c: Canvas) => c.findByRole('group', { name: 'Changes from Legan' })

export const ChangesAfterRun: Story = {
  name: 'Changes after a run, reviewed',
  beforeEach: forget('notes-reviewed'),
  render: () => <Start setup={() => addRunNotes('notes-reviewed')}><Surface id="notes-reviewed" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const group = await changesGroup(c)
    await expect(group).toHaveTextContent('3 changes')
    await waitFor(() => expect(marks(canvasElement)).toHaveLength(2))
    await expect(canvasElement.querySelector('.ws-marks-new')).toBeNull()
    await expect(c.getByText(RUN_LINE).closest('[data-changed]')).not.toBeNull()
    await expect(c.getByText(RUN_LINE)).toHaveAttribute('aria-description', 'Changed by Legan')
    await expect(c.getByText(RUN_ADDED).closest('[data-changed]')).not.toBeNull()
    await expect(spread([...marks(canvasElement)].map(el => lineX(el, '::after')))).toBeLessThanOrEqual(0.5)
    await expect(c.getByText('Most regulars want a loyalty stamp that works on the phone.').closest('[data-changed]')).toBeNull()
    await userEvent.click(within(group).getByRole('button', { name: /^Review \d+ changes?$/ }))
    const bar = await c.findByRole('toolbar', { name: 'Review changes' })
    await waitFor(() => expect(bar).toHaveTextContent('1 of 3'))
    await expect(c.getByText(leadLine('What Legan changed since version 1'))).toBeVisible()
    await expect(c.getByText(RUN_LINE).closest('[data-changed]')).not.toBeNull()
    await expect(c.getByText(RUN_ADDED).closest('[data-changed]')).not.toBeNull()
    await expect(c.queryByText(RUN_REMOVED)).toBeNull()
    const gone = c.getByRole('button', { name: `Removed: ${RUN_REMOVED}` })
    await expect(gone.getBoundingClientRect().height).toBeLessThanOrEqual(16)
    await expect([...CSS.highlights.get('ws-review-ins')!].map(range => range.toString()), 'new words and new paragraphs are both highlighted').toEqual(['61', RUN_ADDED])
    const active = () => canvasElement.querySelector('.ws-review-active')
    await waitFor(() => expect(active()).not.toBeNull())
    await expect(Math.abs(active()!.getBoundingClientRect().left - lineX(c.getByText(RUN_LINE).closest('[data-changed]')!, '::after'))).toBeLessThanOrEqual(0.5)
    const next = within(bar).getByRole('button', { name: 'Next change' })
    await userEvent.click(next)
    await waitFor(() => expect(bar).toHaveTextContent('2 of 3'))
    await expect(gone).toHaveAttribute('data-active')
    await expect(active()).toBeNull()
    await userEvent.click(next)
    await waitFor(() => expect(bar).toHaveTextContent('3 of 3'))
    await expect(next).toBeDisabled()
    await userEvent.click(within(bar).getByRole('button', { name: 'Previous change' }))
    await waitFor(() => expect(bar).toHaveTextContent('2 of 3'))
    await expect(within(bar).getByRole('button', { name: 'Restore previous version' })).toBeEnabled()
    await userEvent.click(within(bar).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Title' })).toBeVisible())
    await expect(c.queryByRole('toolbar', { name: 'Review changes' })).toBeNull()
    await expect(c.queryByRole('group', { name: 'Changes from Legan' })).toBeNull()
    await expect(marks(canvasElement)).toHaveLength(0)
    await expect(c.getByText(RUN_LINE)).not.toHaveAttribute('aria-description')
    await waitFor(() => expect(c.getByRole('radio', { name: 'Reading' })).toHaveFocus())
  },
}

const GROWN = 'grown-callout'
const CALLOUT = 'Số liệu lấy từ khảo sát 1.200 người tiêu dùng tại ba quận.'
const CALLOUT_MORE = 'Legan đã đối chiếu lại với sổ bán hàng.'
function addGrownCallout() {
  addFieldNotes(GROWN)
  update(s => ({
    documents: s.documents.map(d => {
      if (d.id !== GROWN) return d
      const callout = { id: 'notes-callout', type: 'callout' as const, text: CALLOUT }
      const before: Block[] = [d.body![0]!, d.body![1]!, callout, ...d.body!.slice(3)]
      const after: Block[] = [d.body![0]!, { ...callout, text: `${CALLOUT} ${CALLOUT_MORE}` }, ...d.body!.slice(3)]
      return { ...d, body: after, revision: 2, revisions: [{ n: 2, who: 'legan', date: 'Jan 16, 2027', body: after }, { ...d.revisions![0]!, body: before }] }
    }),
    documentVersions: [summary(GROWN, 1), summary(GROWN, 2, { reason: 'agent', run: 'run-grown-1', by: 'legan' })],
  }))
  requestReview(GROWN, 2)
}

export const ReviewGrownCallout: Story = {
  name: 'Changes after a run, a callout that grew is one change',
  beforeEach: forget(GROWN),
  render: () => <Start setup={addGrownCallout}><Surface id={GROWN} /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const bar = await c.findByRole('toolbar', { name: 'Review changes' })
    await waitFor(() => expect(bar, 'one removed paragraph and one longer callout').toHaveTextContent('1 of 2'))
    await expect(c.queryByRole('button', { name: new RegExp('^Removed: Số liệu') }), 'the callout is not shown as removed').toBeNull()
    await expect([...CSS.highlights.get('ws-review-ins')!].map(range => range.toString())).toEqual([CALLOUT_MORE])
  },
}

const COSTS = 'costs-table'
const costs = (chairs: string): Block => ({ id: 'costs', type: 'table', rows: [['Mục', 'Số tiền'], ['Bàn', '4.200.000 đ'], ['Ghế', chairs]] })
function addCosts() {
  addFieldNotes(COSTS)
  update(s => ({
    documents: s.documents.map(d => d.id !== COSTS ? d : {
      ...d, body: [costs('8.200.000 đ')], revision: 2,
      revisions: [{ n: 2, who: 'legan', date: 'Jan 16, 2027', body: [costs('8.200.000 đ')] }, { ...d.revisions![0]!, body: [costs('7.500.000 đ')] }],
    }),
    documentVersions: [summary(COSTS, 1), summary(COSTS, 2, { reason: 'agent', run: 'run-costs-1', by: 'legan' })],
  }))
  requestReview(COSTS, 2)
}

export const ReviewTableAmount: Story = {
  name: 'Changes after a run, one new amount in a table is one change and is lit in its cell',
  beforeEach: forget(COSTS),
  render: () => <Start setup={addCosts}><Surface id={COSTS} /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const bar = await c.findByRole('toolbar', { name: 'Review changes' })
    await waitFor(() => expect(bar).toHaveTextContent('1 of 1'))
    await expect(c.queryByRole('button', { name: /^Removed/ }), 'the table is not shown as removed').toBeNull()
    await expect([...CSS.highlights.get('ws-review-ins')!].map(range => range.toString())).toEqual(['8.200.000'])
  },
}

const LONG_TITLE = 'Báo cáo thẩm định thị trường cà phê đóng chai tại TP. Hồ Chí Minh quý I năm 2027'
export const LongTitleFillsColumn: Story = {
  name: 'Reading, a long title runs the full width of the text',
  render: () => <OnPage id="long-title" setup={() => {
    addFieldNotes('long-title')
    update(s => ({ documents: s.documents.map(d => (d.id === 'long-title' ? { ...d, title: LONG_TITLE } : d)) }))
  }} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const title = await c.findByRole('textbox', { name: 'Title' })
    await expect(title).toHaveValue(LONG_TITLE)
    const column = canvasElement.querySelector('.ws-doc-col')!.getBoundingClientRect()
    await expect(Math.abs(title.getBoundingClientRect().width - column.width), 'the title is as wide as the text under it').toBeLessThanOrEqual(1)
    await expect(c.getByRole('button', { name: 'Add page' }).getBoundingClientRect().top, 'Add page sits under the title').toBeGreaterThanOrEqual(title.getBoundingClientRect().bottom)
  },
}

const charactersPerLine = (block: HTMLElement) => {
  const text = block.firstChild as Text, range = document.createRange(), lines: number[] = []
  let top: number | undefined
  for (let i = 0; i < text.length; i++) {
    range.setStart(text, i)
    range.setEnd(text, i + 1)
    const at = range.getClientRects()[0]?.top
    if (at === undefined) continue
    if (top === undefined || Math.abs(at - top) > 8) lines.push(0)
    lines[lines.length - 1]! += 1
    top = at
  }
  return lines.slice(0, -1)
}

export const ReadingMeasure: Story = {
  decorators: [desktopPointer],
  name: 'Reading, lines hold 60 to 80 characters and a wide table runs past them',
  render: () => <OnPage id="reading-measure" setup={() => {
    addReport('reading-measure', 2)
    update(s => ({ documents: s.documents.map(d => (d.id === 'reading-measure' ? { ...d, project: 'q1-launch', body: [...d.body!, { id: 'wide', type: 'table', text: '', rows: [['Quận', 'Điểm bán', 'Doanh thu', 'Ghi chú'], ['Quận 1', '100', '1.200', 'Đạt kế hoạch']] } as Block, { id: 'after-wide', type: 'p', text: VN_PARAGRAPH.slice(0, 80) } as Block] } : d)) }))
  }} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const text = (await c.findAllByText(VN_PARAGRAPH))[0]!
    const lines = charactersPerLine(text)
    await expect(Math.max(...lines), 'the longest line').toBeLessThanOrEqual(80)
    await expect(lines.reduce((sum, n) => sum + n, 0) / lines.length, 'the average line').toBeGreaterThanOrEqual(60)
    const table = canvasElement.querySelector<HTMLElement>('[data-block="wide"]')!.getBoundingClientRect(), column = text.getBoundingClientRect()
    await expect(table.width, 'a four-column table is wider than the text').toBeGreaterThan(column.width + 100)
    await expect(Math.abs((table.left + table.right) - (column.left + column.right)), 'and stays centred on it').toBeLessThanOrEqual(2)
    const cell = (row: number, column: number) => getComputedStyle(within(canvasElement.querySelector<HTMLElement>('[data-block="wide"]')!).getByRole('textbox', { name: `Row ${row}, column ${column}` })).textAlign
    await expect([cell(1, 1), cell(1, 3), cell(2, 3), cell(2, 4)], 'figures and their heading line up on the right, words on the left').toEqual(['start', 'right', 'right', 'start'])
    const after = canvasElement.querySelector('[data-block="after-wide"]')!.getBoundingClientRect(), tools = canvasElement.querySelector('[data-block="wide"] .ed-table-tools')!
    await expect(after.top - tools.getBoundingClientRect().bottom, 'the table tools leave the next paragraph some room').toBeGreaterThanOrEqual(8)
    await waitFor(() => expect(getComputedStyle(tools).opacity, 'and hide until the table is in use').toBe('0'))
    const byline = canvasElement.querySelector<HTMLElement>('.ws-doc-by')!
    const project = getState().projects.find(p => p.id === 'q1-launch')!.name
    await expect(within(byline).getByRole('link', { name: project })).toBeVisible()
    await expect(within(byline).getByText(/^Updated/)).toBeVisible()
    await expect(within(byline).getByRole('link', { name: 'Open history of Version 1' })).toBeVisible()
    const rail = canvasElement.querySelector('.dr-trigger span')!.getBoundingClientRect()
    await expect(rail.right, 'the outline stays clear of the widest block').toBeLessThan(table.left)
  },
}

export const ChangesRestored: Story = {
  name: 'Changes after a run, previous version restored',
  beforeEach: forget('notes-restored'),
  render: () => <Start setup={() => addRunNotes('notes-restored')}><Surface id="notes-restored" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(within(await changesGroup(c)).getByRole('button', { name: /^Review \d+ changes?$/ }))
    const bar = await c.findByRole('toolbar', { name: 'Review changes' })
    await waitFor(() => expect(bar).toHaveTextContent('1 of 3'))
    await userEvent.click(within(bar).getByRole('button', { name: 'Restore previous version' }))
    await waitFor(() => expect(c.getByText(RUN_REMOVED)).toBeVisible())
    await expect(c.getByText(LINE)).toBeVisible()
    await expect(c.queryByText(RUN_LINE)).toBeNull()
    await expect(c.queryByText(RUN_ADDED)).toBeNull()
    await expect(c.queryByRole('group', { name: 'Changes from Legan' })).toBeNull()
    await expect(marks(canvasElement)).toHaveLength(0)
    await expect((getState().documents.find(d => d.id === 'notes-restored')!.body as TextBlock[]).some(b => b.text === RUN_REMOVED)).toBe(true)
  },
}

export const ChangesClearOnTyping: Story = {
  name: 'Changes after a run, cleared by typing',
  beforeEach: forget('notes-typed'),
  render: () => <Start setup={() => addRunNotes('notes-typed')}><Surface id="notes-typed" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await changesGroup(c)
    await waitFor(() => expect(marks(canvasElement)).toHaveLength(2))
    await userEvent.type(c.getByText('Most regulars want a loyalty stamp that works on the phone.'), ' Ask them again.')
    await waitFor(() => expect(marks(canvasElement)).toHaveLength(0))
    await expect(c.queryByRole('group', { name: 'Changes from Legan' })).toBeNull()
    await expect(c.getByText(/Ask them again\.$/)).toBeVisible()
  },
}

function Reloadable({ id, view }: { id: string; view?: SurfaceProps['view'] }) {
  const [round, setRound] = useState(0)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'flex-start' }}>
      <Button size="sm" onClick={() => setRound(n => n + 1)}>Reload</Button>
      <Surface key={round} id={id} view={view} />
    </div>
  )
}

export const ChangesDismissedStayDismissed: Story = {
  name: 'Changes after a run, dismissed then reloaded',
  beforeEach: forget('notes-dismissed'),
  render: () => <Start setup={() => addRunNotes('notes-dismissed')}><Reloadable id="notes-dismissed" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const group = await changesGroup(c)
    await waitFor(() => expect(marks(canvasElement)).toHaveLength(2))
    await userEvent.click(within(group).getByRole('button', { name: 'Dismiss changes' }))
    await waitFor(() => expect(marks(canvasElement)).toHaveLength(0))
    await expect(c.queryByRole('group', { name: 'Changes from Legan' })).toBeNull()
    await expect(localStorage.getItem(reviewedKey('notes-dismissed'))).toBe('2')
    const title = c.getByRole('textbox', { name: 'Title' })
    await userEvent.click(c.getByRole('button', { name: 'Reload' }))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Title' })).not.toBe(title))
    await new Promise(resolve => setTimeout(resolve, 300))
    await expect(c.queryByRole('group', { name: 'Changes from Legan' })).toBeNull()
    await expect(marks(canvasElement)).toHaveLength(0)
  },
}

const askNothing = () => {}
const markRight = (el: Element, pseudo: string) => lineX(el, pseudo) + parseFloat(getComputedStyle(el, pseudo).width)

const DECK = 'market-entry-deck'

function addRunDeck(id = DECK) {
  addDeck()
  update(s => ({
    documents: s.documents.map(d => {
      if (d.id !== DECK) return d
      const edited = new Set([1, 2, 3].map(i => d.slides![i]?.id))
      const kept = d.slides!.slice(0, -1).map(slide => (edited.has(slide.id) ? { ...slide, title: slide.title + ', checked against the 2026 filings' } : slide))
      const added = [1, 2, 3].map(n => ({ id: 'run-new-' + n, layout: 'action' as const, title: `New evidence slide ${n}`, body: n === 3 ? '' : 'Pharmacy count by province\nLicensing time by province', source: '', notes: '' }))
      const next = { ...d, id, slides: [...kept, ...added] }
      return { ...next, ...withVersion(next, { note: 'Legan checked the numbers', by: 'legan', at: '2026-12-16T10:10:00' }) }
    }),
    documentVersions: [summary(id, 1, { kind: 'deck' }), summary(id, 2, { kind: 'deck' }), summary(id, 3, { kind: 'deck', reason: 'agent', run: 'run-deck-1', by: 'legan' })],
  }))
}

function addSlide3Deck(id: string) {
  addDeck()
  update(s => ({
    documents: s.documents.map(d => {
      if (d.id !== DECK) return d
      const next = { ...d, id, slides: d.slides!.map((slide, i) => (i === 2 ? { ...slide, title: slide.title + ', checked against the 2026 filings' } : slide)) }
      return { ...next, ...withVersion(next, { note: 'Legan checked slide 3', by: 'legan', at: '2026-12-16T10:10:00' }) }
    }),
    documentVersions: [summary(id, 1, { kind: 'deck' }), summary(id, 2, { kind: 'deck' }), summary(id, 3, { kind: 'deck', reason: 'agent', run: 'run-deck-1', by: 'legan' })],
  }))
}
const LONG_LAST = 'Price the small cup and test it on Tuesdays and Thursdays only, from the third week of January.'
function addLongRunNotes(id: string, { everyLine = false } = {}) {
  const me = getState().session.me
  let n = 0
  const block = (type: 'h' | 'p', text: string): TextBlock => ({ id: 'long-' + ++n, type, text })
  const before = [1, 2, 3].flatMap(round => NOTES.flatMap(([heading, ...lines]) => [block('h', `${heading}, week ${round}`), ...lines.map(line => block('p', line))]))
  const after = everyLine
    ? before.map(b => (b.type === 'p' ? { ...b, text: b.text + ' Checked again.' } : b))
    : [...before.slice(0, -1), { ...before.at(-1)!, text: LONG_LAST }]
  update(s => ({
    documents: [{
      id, title: 'Riverside kiosk field notes', owner: me, pinned: false, body: after, team: 'mkt', visibility: 'Advisory',
      revision: 2, revisions: [{ n: 2, who: 'legan', date: 'Jan 16, 2027', body: after }, { n: 1, who: me, date: 'Jan 15, 2027', body: before }], updated: 'Jan 16', group: 'week', touched: Date.now(),
    }, ...s.documents],
    documentVersions: [summary(id, 1), summary(id, 2, { reason: 'agent', run: 'run-notes-1', by: 'legan' })],
  }))
}
const stepBar = (c: Canvas) => c.findByRole('toolbar', { name: 'Review changes' })
async function markClearOfBar(canvasElement: HTMLElement, label: string) {
  const bar = await stepBar(within(canvasElement))
  const mark = await waitFor(() => {
    const found = canvasElement.querySelector('.ws-reviewing [data-changed]')
    expect(found).not.toBeNull()
    return found!
  })
  await scrollSettled(mark.closest('.ds-body, .panel-body')!)
  const top = bar.getBoundingClientRect().top
  await expect(mark.getBoundingClientRect().bottom, 'marked block above the step bar ' + label).toBeLessThanOrEqual(top)
  await expect(mark.getBoundingClientRect().top, 'marked block in view ' + label).toBeGreaterThanOrEqual(mark.closest('.ds-body, .panel-body')!.getBoundingClientRect().top)
}
async function endClearOfBar(canvasElement: HTMLElement, label: string) {
  const bar = await stepBar(within(canvasElement))
  const box = bar.closest('.ds-body, .panel-body')!
  box.scrollTop = box.scrollHeight
  await scrollSettled(box)
  const blocks = [...canvasElement.querySelectorAll('.ws-reviewing :is(.dr-slide, .ws-editor [data-block])')]
  const last = blocks.at(-1)!
  const below = box.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom
  await expect(last.getBoundingClientRect().bottom, 'last block clear of the step bar ' + label).toBeLessThanOrEqual(bar.getBoundingClientRect().top)
  await expect(bar.getBoundingClientRect().top - last.getBoundingClientRect().bottom, `room above the step bar at the end, at least its ${Math.round(below)}px below, ${label}`).toBeGreaterThanOrEqual(below - 0.5)
}

const LONG_SLIDE = Array.from({ length: 14 }, (_, i) => `Province ${i + 1}: pharmacy count, licensing time and rent per square metre`).join('\n')
function addLastSlideDeck(id: string, { long = false } = {}) {
  addDeck()
  update(s => ({
    documents: s.documents.map(d => {
      if (d.id !== DECK) return d
      const added = { id: 'run-last-slide', layout: 'action' as const, title: 'What the 2026 filings add', body: long ? LONG_SLIDE : 'Pharmacy count by province\nLicensing time by province', source: '', notes: '' }
      const next = { ...d, id, slides: [...d.slides!, added] }
      return { ...next, ...withVersion(next, { note: 'Legan added a slide', by: 'legan', at: '2026-12-16T10:10:00' }) }
    }),
    documentVersions: [summary(id, 1, { kind: 'deck' }), summary(id, 2, { kind: 'deck' }), summary(id, 3, { kind: 'deck', reason: 'agent', run: 'run-deck-1', by: 'legan' })],
  }))
}
async function addedSlideClearOfBar(canvasElement: HTMLElement, { long }: { long: boolean }) {
  const bar = await stepBar(within(canvasElement))
  const slide = await waitFor(() => {
    const found = canvasElement.querySelector('.ws-reviewing .dr-slide[data-slide="run-last-slide"]')
    expect(found).not.toBeNull()
    expect(found).toHaveAttribute('data-changed')
    return found!
  })
  const box = slide.closest('.ds-body, .panel-body')!
  await scrollSettled(box)
  const barTop = () => bar.getBoundingClientRect().top
  const margin = parseFloat(getComputedStyle(slide).scrollMarginTop)
  if (long) {
    await expect(slide.getBoundingClientRect().height, 'the long slide is taller than the room above the bar').toBeGreaterThan(barTop() - box.getBoundingClientRect().top)
    await expect(Math.abs(slide.getBoundingClientRect().top - box.getBoundingClientRect().top - margin), 'the long slide starts at its margin').toBeLessThanOrEqual(1)
  } else {
    await expect(slide.getBoundingClientRect().top, 'the added slide starts in view').toBeGreaterThanOrEqual(box.getBoundingClientRect().top)
    await expect(slide.getBoundingClientRect().bottom, 'the whole added slide above the step bar').toBeLessThanOrEqual(barTop())
  }
  box.scrollTop = box.scrollHeight
  await scrollSettled(box)
  await expect(slide.getBoundingClientRect().bottom, 'the added slide clears the step bar at the end').toBeLessThanOrEqual(barTop())
}

export const ReviewBarClearOfAddedLastSlideInPane: Story = {
  name: 'Review step bar clear of an added last slide, pane width',
  beforeEach: forget('deck-added-last'),
  render: () => <Start setup={() => { addLastSlideDeck('deck-added-last'); requestReview('deck-added-last', 3) }}><Surface id="deck-added-last" view="reading" width={420} ask={false} /></Start>,
  play: ({ canvasElement }) => addedSlideClearOfBar(canvasElement, { long: false }),
}

export const ReviewBarClearOfLongAddedSlideInPane: Story = {
  name: 'Review step bar and a long added last slide, pane width',
  beforeEach: forget('deck-added-long'),
  render: () => <Start setup={() => { addLastSlideDeck('deck-added-long', { long: true }); requestReview('deck-added-long', 3) }}><Surface id="deck-added-long" view="reading" width={420} ask={false} /></Start>,
  play: ({ canvasElement }) => addedSlideClearOfBar(canvasElement, { long: true }),
}

export const ReviewBarClearOfSlide3InPane: Story = {
  name: 'Review step bar clear of the only changed slide, pane width',
  beforeEach: forget('deck-slide3-pane'),
  render: () => <Start setup={() => { addSlide3Deck('deck-slide3-pane'); requestReview('deck-slide3-pane', 3) }}><Surface id="deck-slide3-pane" view="reading" width={420} ask={false} /></Start>,
  play: async ({ canvasElement }) => {
    await markClearOfBar(canvasElement, 'at 420px')
    await endClearOfBar(canvasElement, 'at 420px')
  },
}

export const ReviewBarClearOfSlide3OnPage: Story = {
  name: 'Review step bar clear of the only changed slide on the page',
  beforeEach: forget('deck-slide3-page'),
  render: () => <OnPage id="deck-slide3-page" setup={() => { addSlide3Deck('deck-slide3-page'); requestReview('deck-slide3-page', 3) }} />,
  play: async ({ canvasElement }) => {
    await markClearOfBar(canvasElement, 'on the page')
    await endClearOfBar(canvasElement, 'on the page')
  },
}

export const ReviewBarClearOfLastLine: Story = {
  name: 'Review step bar clear of a change at the end of a long document',
  beforeEach: forget('notes-long-review'),
  render: () => <OnPage id="notes-long-review" setup={() => { addLongRunNotes('notes-long-review'); requestReview('notes-long-review', 2) }} />,
  play: async ({ canvasElement }) => {
    await markClearOfBar(canvasElement, 'on a long document')
    await endClearOfBar(canvasElement, 'on a long document')
  },
}

export const ReviewBarClearOfLastLineInPane: Story = {
  name: 'Review step bar clear of a change at the end of a long document, pane width',
  beforeEach: forget('notes-long-pane'),
  render: () => <Start setup={() => { addLongRunNotes('notes-long-pane'); requestReview('notes-long-pane', 2) }}><Surface id="notes-long-pane" width={420} ask={false} /></Start>,
  play: async ({ canvasElement }) => {
    await markClearOfBar(canvasElement, 'at 420px')
    await endClearOfBar(canvasElement, 'at 420px')
  },
}

async function nextToLastClearOfBar(canvasElement: HTMLElement, label: string) {
  const bar = await stepBar(within(canvasElement))
  const step = () => bar.textContent!.match(/(\d+) of (\d+)/)
  await waitFor(() => expect(step(), 'the step count shows').not.toBeNull())
  const total = Number(step()![2])
  const next = within(bar).getByRole('button', { name: 'Next change' })
  for (let n = Number(step()![1]) + 1; n <= total; n++) {
    await userEvent.click(next)
    await waitFor(() => expect(bar).toHaveTextContent(`${n} of ${total}`))
  }
  await expect(next, 'Next stops at the last change ' + label).toBeDisabled()
  const box = bar.closest('.ds-body, .panel-body')!
  const target = () => canvasElement.querySelector('.ws-review-gone[data-active]') ?? [...canvasElement.querySelectorAll('.ws-reviewing [data-changed]')].at(-1)
  await waitFor(() => {
    const block = target()!.getBoundingClientRect()
    const below = box.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom
    expect(block.top, `the last change is in view after Next ${label}`).toBeGreaterThanOrEqual(box.getBoundingClientRect().top)
    expect(bar.getBoundingClientRect().top - block.bottom, `the last change clears the step bar by its ${Math.round(below)}px below, after Next ${label}`).toBeGreaterThanOrEqual(below - 0.5)
  }, { timeout: 3000 })
  await scrollSettled(box)
}

export const ReviewNextToLastDeckAt320: Story = {
  name: 'Review Next reaches the last change of a deck clear of the step bar at 320px',
  beforeEach: forget('deck-next-320'),
  render: () => <OnPage id="deck-next-320" setup={() => { addRunDeck('deck-next-320'); requestReview('deck-next-320', 3) }} />,
  play: ({ canvasElement }) => atWidth(canvasElement, 320, () => nextToLastClearOfBar(canvasElement, 'on the page at 320px')),
}

export const ReviewNextClearOfFade: Story = {
  name: 'Review Next shows every change of a long report above the fade',
  beforeEach: forget('notes-next-fade'),
  render: () => <OnPage id="notes-next-fade" setup={() => { addLongRunNotes('notes-next-fade', { everyLine: true }); requestReview('notes-next-fade', 2) }} />,
  play: async ({ canvasElement }) => {
    const bar = await stepBar(within(canvasElement))
    const box = bar.closest('.ds-body, .panel-body')!
    await waitFor(() => expect(bar).toHaveTextContent(/1 of \d+/))
    const fade = parseFloat(getComputedStyle(box).getPropertyValue('--scroll-fade-end'))
    await expect(fade, 'the report ends in a fade').toBeGreaterThan(0)
    const changed = [...canvasElement.querySelectorAll('.ws-reviewing [data-changed]')]
    const next = within(bar).getByRole('button', { name: 'Next change' })
    let checked = 0
    for (let n = 2; n <= changed.length; n++) {
      await userEvent.click(next)
      await waitFor(() => expect(bar).toHaveTextContent(`${n} of ${changed.length}`))
      await scrollSettled(box)
      if (box.scrollTop >= box.scrollHeight - box.clientHeight - 1) break
      await expect(changed[n - 1]!.getBoundingClientRect().bottom, `change ${n} ends above the fade`).toBeLessThanOrEqual(box.getBoundingClientRect().bottom - fade + 0.5)
      checked++
    }
    await expect(checked, 'changes stepped to before the end of the report').toBeGreaterThan(3)
  },
}

export const ReviewNextToLastReportAt320: Story = {
  name: 'Review Next reaches the last change of a long report clear of the step bar at 320px',
  beforeEach: forget('notes-next-320'),
  render: () => <OnPage id="notes-next-320" setup={() => { addLongRunNotes('notes-next-320'); requestReview('notes-next-320', 2) }} />,
  play: ({ canvasElement }) => atWidth(canvasElement, 320, () => nextToLastClearOfBar(canvasElement, 'on the page at 320px')),
}

export const ReviewBarClearOfDeckEndAt320: Story = {
  name: 'Review step bar clear of the end of a deck on the page at 320px',
  beforeEach: forget('deck-end-320'),
  render: () => <OnPage id="deck-end-320" setup={() => { addSlide3Deck('deck-end-320'); requestReview('deck-end-320', 3) }} />,
  play: ({ canvasElement }) => atWidth(canvasElement, 320, () => endClearOfBar(canvasElement, 'on the page at 320px')),
}

export const ReviewBarClearOfReportEndAt320: Story = {
  name: 'Review step bar clear of the end of a report on the page at 320px',
  beforeEach: forget('notes-end-320'),
  render: () => <OnPage id="notes-end-320" setup={() => { addLongRunNotes('notes-end-320'); requestReview('notes-end-320', 2) }} />,
  play: ({ canvasElement }) => atWidth(canvasElement, 320, () => endClearOfBar(canvasElement, 'on the page at 320px')),
}

const leadOf = (canvasElement: Element) => canvasElement.querySelector('.ws-review-lead')
async function leadBothWidths(canvasElement: HTMLElement, n: number) {
  await waitFor(() => {
    expect(leadOf(canvasElement), 'the review lead line shows').not.toBeNull()
    expectLead(leadOf(canvasElement)!, 'What Legan changed since version ' + n, n, 'whole')
  })
  await atWidth(canvasElement, 320, () => waitFor(() => expectLead(leadOf(canvasElement)!, 'Changed since version ' + n, n, 'whole')))
}

export const ReviewLeadDeck: Story = {
  name: 'Review lead line of a deck on the page, one sentence wide and whole at 320px',
  beforeEach: forget('deck-lead-320'),
  render: () => <OnPage id="deck-lead-320" setup={() => { addRunDeck('deck-lead-320'); requestReview('deck-lead-320', 3) }} />,
  play: ({ canvasElement }) => leadBothWidths(canvasElement, 2),
}

export const ReviewLeadReport: Story = {
  name: 'Review lead line of a report on the page, one sentence wide and whole at 320px',
  beforeEach: forget('notes-lead-320'),
  render: () => <OnPage id="notes-lead-320" setup={() => { addLongRunNotes('notes-lead-320'); requestReview('notes-lead-320', 2) }} />,
  play: ({ canvasElement }) => leadBothWidths(canvasElement, 1),
}

export const DeckChangesAfterRun: Story = {
  name: 'Deck changes after a run',
  beforeEach: forget(DECK),
  render: () => <Start setup={() => addRunDeck()}><Surface id={DECK} view="reading" onAskAbout={askNothing} /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const group = await changesGroup(c)
    await expect(group).toHaveTextContent('7 changes')
    await waitFor(() => expect(canvasElement.querySelectorAll('.dr-slide[data-changed]')).toHaveLength(6))
    await expect(canvasElement.querySelectorAll('.dr-slide[aria-description="Changed by Legan"]')).toHaveLength(6)
    const slide = canvasElement.querySelector<HTMLElement>('.dr-slide[data-changed]')!
    const ask = within(slide).getByRole('button', { name: /^Ask Legan about slide/ })
    await expect(ask.getBoundingClientRect().left).toBeGreaterThan(markRight(slide, '::before') + 2)
    await userEvent.click(within(group).getByRole('button', { name: /^Review \d+ changes?$/ }))
    const bar = await c.findByRole('toolbar', { name: 'Review changes' })
    await waitFor(() => expect(bar).toHaveTextContent('1 of 7'))
    await expect(c.getByRole('button', { name: /^Removed: / })).toBeInTheDocument()
    const next = within(bar).getByRole('button', { name: 'Next change' })
    const clearOfBar = () => waitFor(() => expect(canvasElement.querySelector('.ws-review-active')!.getBoundingClientRect().bottom).toBeLessThanOrEqual(bar.getBoundingClientRect().top))
    for (let i = 2; i <= 7; i++) {
      await userEvent.click(next)
      await waitFor(() => expect(bar).toHaveTextContent(`${i} of 7`))
    }
    await clearOfBar()
    const last = canvasElement.querySelector('[data-slide="run-new-3"]')!
    await expect(Math.abs(canvasElement.querySelector('.ws-review-active')!.getBoundingClientRect().top - last.getBoundingClientRect().top - parseFloat(getComputedStyle(last, '::before').top))).toBeLessThanOrEqual(1)
    await userEvent.click(within(bar).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(c.queryByRole('toolbar', { name: 'Review changes' })).toBeNull())
    await expect(canvasElement.querySelectorAll('.dr-slide[data-changed]')).toHaveLength(0)
  },
}

const COVER_NOTES = 'Open with the answer.\nThank the board for the extra week.\nAsk for questions at the end, not during the numbers.'
const coverNotes = (slides: Slide[]) => slides.map((slide, i) => i === 0 ? { ...slide, notes: COVER_NOTES } : slide)
const withCoverNotes = (id: string) => update(s => ({
  documents: s.documents.map(d => d.id !== id ? d : { ...d, slides: coverNotes(d.slides!), versions: d.versions?.map(v => ({ ...v, slides: coverNotes(v.slides) })) }),
}))

export const DeckReviewStepsClearOfBar: Story = {
  name: 'Deck review scrolls step 1 clear of the bar on entry',
  beforeEach: forget('deck-review-steps'),
  render: () => <Start setup={() => { addRunDeck('deck-review-steps'); withCoverNotes('deck-review-steps'); requestReview('deck-review-steps', 3) }}><Surface id="deck-review-steps" view="reading" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const bar = await c.findByRole('toolbar', { name: 'Review changes' })
    await waitFor(() => expect(bar).toHaveTextContent('1 of 7'))
    await waitFor(() => expect(canvasElement.querySelector('.ws-review-active')!.getBoundingClientRect().bottom).toBeLessThanOrEqual(bar.getBoundingClientRect().top))
    await expect(bar.closest('.ds-body')!.scrollTop).toBeGreaterThan(0)
  },
}

const PROMPTS = ['Add a source', 'Add a point', 'Add notes for the presenter', 'Heading', 'One-line takeaway', 'What this section proves', 'Client, purpose and date', 'Write the message of this slide', 'Deck title', 'Section name']
const shown = (f: Element) => f.checkVisibility({ visibilityProperty: true })
const seen = (f: Element) => shown(f) && getComputedStyle(f, '::placeholder').color !== 'rgba(0, 0, 0, 0)'
const prompts = (el: Element) => [...el.querySelectorAll<HTMLInputElement>('.dr [placeholder]')].filter(f => f.value === '' && seen(f)).map(f => f.getAttribute('placeholder')).filter(p => PROMPTS.includes(p!))
const empty = (el: Element, prompt: string) => [...el.querySelectorAll<HTMLInputElement>(`.dr [placeholder="${prompt}"]`)].find(f => f.value === '')
const STARTER_TEXT = ['Source: name the data and the year', 'Purpose of the meeting', 'What this section proves', 'One-line takeaway']
const starters = (el: Element) => [...el.querySelectorAll<HTMLInputElement>('.dr :is(textarea, input, p, li, h3)')].filter(shown).flatMap(f => (typeof f.value === 'string' ? f.value : f.textContent!).split('\n')).filter(line => STARTER_TEXT.includes(line))

export const DeckReviewNoEmptyPrompts: Story = {
  name: 'Deck review shows no empty prompts',
  beforeEach: forget('deck-review-quiet'),
  render: () => <Start setup={() => { addRunDeck('deck-review-quiet'); requestReview('deck-review-quiet', 3) }}><Surface id="deck-review-quiet" view="reading" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const bar = await c.findByRole('toolbar', { name: 'Review changes' })
    await waitFor(() => expect(bar).toHaveTextContent('1 of 7'))
    await expect(prompts(canvasElement)).toEqual([])
    await expect(starters(canvasElement)).toEqual([])
    await expect(c.queryByRole('button', { name: 'Add slide' })).toBeNull()
    await expect(canvasElement.querySelectorAll('.dr-slide[data-changed]')).toHaveLength(6)
    await expect(c.queryAllByText('Pharmacy count by province').length + c.queryAllByDisplayValue('Pharmacy count by province').length).toBeGreaterThan(0)
    await userEvent.click(within(bar).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(c.queryByRole('toolbar', { name: 'Review changes' })).toBeNull())
    await waitFor(() => expect(empty(canvasElement, 'Add a point')).toBeTruthy())
    await expect(prompts(canvasElement)).toEqual([])
    empty(canvasElement, 'Add a point')!.focus()
    await waitFor(() => expect(prompts(canvasElement)).toEqual(['Add a point']))
    await expect(starters(canvasElement)).toEqual([])
  },
}

export const DeckReadingShowsEmptyPrompts: Story = {
  name: 'Deck reading outside review shows an empty prompt on focus',
  beforeEach: forget('deck-review-off'),
  render: () => <Start setup={() => addRunDeck('deck-review-off')}><Surface id="deck-review-off" view="reading" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(empty(canvasElement, 'Add a point')).toBeTruthy())
    await expect(prompts(canvasElement)).toEqual([])
    empty(canvasElement, 'Add a point')!.focus()
    await waitFor(() => expect(prompts(canvasElement)).toEqual(['Add a point']))
    await expect(c.queryByRole('toolbar', { name: 'Review changes' })).toBeNull()
    await expect(c.getByRole('button', { name: 'Add slide' })).toBeVisible()
  },
}

const QUIET = 'deck-quiet-prompts'

function addColumnsDeck() {
  addDeck()
  update(s => ({
    documents: s.documents.map(d => d.id !== DECK ? d : {
      ...d, id: QUIET,
      slides: d.slides!.map((slide, i) => i === 2 ? { ...slide, title: '' } : i !== 1 ? slide : { ...slide, layout: 'twoColumn' as const, title: 'Buying a chain beats building one', body: '', source: '', columns: [{ heading: '', text: 'Open in 18 months\nLow licensing risk' }, { heading: '', text: 'Three years to build\nEvery licence from scratch' }] }),
    }),
  }))
}

const top = (el: Element, n: number) => el.querySelectorAll('.dr-slide')[n - 1]!.getBoundingClientRect().top
const emptyOutside = (el: Element, n: number) => [...el.querySelectorAll('.dr-slide')].filter((_, i) => i !== n - 1).flatMap(slide => [...slide.querySelectorAll<HTMLInputElement>('[placeholder]')]).filter(f => f.value === '' && shown(f))

export const DeckReadingQuietPrompts: Story = {
  name: 'Deck reading hides empty prompts until a field is focused',
  render: () => <Start setup={addColumnsDeck}><Surface id={QUIET} view="reading" /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const heading = await c.findByRole('textbox', { name: 'Slide 2 column 1 heading' })
    const other = c.getByRole('textbox', { name: 'Slide 2 column 2 heading' })
    await expect(heading).toHaveValue('')
    await expect(prompts(canvasElement)).toEqual([])
    await expect(getComputedStyle(heading, '::placeholder').color).toBe('rgba(0, 0, 0, 0)')
    const before = [top(canvasElement, 2), top(canvasElement, 3)]
    heading.focus()
    await waitFor(() => expect(getComputedStyle(heading, '::placeholder').color).not.toBe('rgba(0, 0, 0, 0)'))
    await expect(getComputedStyle(other, '::placeholder').color).not.toBe('rgba(0, 0, 0, 0)')
    await expect(prompts(canvasElement)).toEqual(['Heading', 'Heading'])
    await expect([top(canvasElement, 2), top(canvasElement, 3)]).toEqual(before)
    heading.blur()
    await waitFor(() => expect(prompts(canvasElement)).toEqual([]))
    const elsewhere = emptyOutside(canvasElement, 2)
    await expect(elsewhere.length).toBeGreaterThan(0)
    const title = c.getByRole('textbox', { name: 'Slide 2 title' })
    await expect(title).toHaveValue('Buying a chain beats building one')
    title.focus()
    await waitFor(() => expect(getComputedStyle(heading, '::placeholder').color).not.toBe('rgba(0, 0, 0, 0)'))
    await expect(getComputedStyle(other, '::placeholder').color).not.toBe('rgba(0, 0, 0, 0)')
    for (const field of elsewhere) await expect(getComputedStyle(field, '::placeholder').color).toBe('rgba(0, 0, 0, 0)')
    await expect([top(canvasElement, 2), top(canvasElement, 3)]).toEqual(before)
    title.blur()
    await waitFor(() => expect(getComputedStyle(heading, '::placeholder').color).toBe('rgba(0, 0, 0, 0)'))
    await expect(getComputedStyle(other, '::placeholder').color).toBe('rgba(0, 0, 0, 0)')
    await expect(prompts(canvasElement)).toEqual([])
  },
}

const ARRIVING = 'notes-arriving'

function addWorkingNotes() {
  addFieldNotes(ARRIVING)
  update(s => ({
    documentVersions: [summary(ARRIVING, 1)],
    agentSessions: [{ id: 'notes-session', title: 'Update the field notes', document: ARRIVING, runs: [{ id: 'run-notes-1', state: 'running', startedAt: '2027-01-16T09:00:00.000Z' } as SessionRun], activities: [] } as Partial<AgentSession> as AgentSession, ...s.agentSessions],
  }))
}

function finishRun() {
  update(s => ({
    documents: s.documents.map(d => {
      if (d.id !== ARRIVING) return d
      const after: Block[] = [...(d.body as TextBlock[]).map(b => (b.text === LINE ? { ...b, text: RUN_LINE } : b)), { id: 'notes-run-1', type: 'p', text: RUN_ADDED }]
      return { ...d, body: after, revision: 2, revisions: [{ n: 2, who: 'legan', date: 'Jan 16, 2027', body: after }, ...d.revisions!] }
    }),
    documentVersions: [...s.documentVersions!, summary(ARRIVING, 2, { reason: 'agent', run: 'run-notes-1', by: 'legan' })],
    agentSessions: s.agentSessions.map(x => x.id !== 'notes-session' ? x : { ...x, runs: x.runs.map(r => ({ ...r, state: 'done' as const, endedAt: '2027-01-16T09:04:00.000Z' })) }),
  }))
}

export const ChangesArriveWhileOpen: Story = {
  name: 'Changes arrive while the document is open',
  beforeEach: forget(ARRIVING),
  render: () => <Start setup={addWorkingNotes}><Surface id={ARRIVING} /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByTitle('Legan is working on this')).toBeVisible())
    await expect(c.queryByRole('group', { name: 'Changes from Legan' })).toBeNull()
    const line = c.getByText(LINE)
    const scroller = line.closest('.ds-body')!
    line.scrollIntoView({ block: 'center' })
    await waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(0))
    const top = line.getBoundingClientRect().top
    finishRun()
    await expect(await changesGroup(c)).toHaveTextContent('2 changes')
    await waitFor(() => expect(marks(canvasElement)).toHaveLength(2))
    await expect(canvasElement.querySelector('.ws-editor.ws-marks-new')).not.toBeNull()
    await expect(c.getByText(RUN_LINE)).toBe(line)
    await expect(scroller.scrollTop).toBeGreaterThan(0)
    await expect(Math.abs(line.getBoundingClientRect().top - top)).toBeLessThanOrEqual(1)
  },
}

const BELOW = 'notes-below-fold'

export const ChangesArriveBelowFold: Story = {
  name: 'Changes that arrive below the fold scroll into view',
  beforeEach: forget(BELOW),
  render: () => <Start setup={() => {
    addFieldNotes(BELOW)
    update(s => ({
      documentVersions: [summary(BELOW, 1)],
      agentSessions: [{ id: 'below-session', title: 'Add a next step', document: BELOW, runs: [{ id: 'run-below-1', state: 'running', startedAt: '2027-01-16T09:00:00.000Z' } as SessionRun], activities: [] } as Partial<AgentSession> as AgentSession, ...s.agentSessions],
    }))
  }}><Surface id={BELOW} /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByText('Legan is working on this')).toBeVisible())
    const scroller = canvasElement.querySelector('.ds-body')!
    await expect(scroller.scrollTop).toBe(0)
    update(s => ({
      documents: s.documents.map(d => {
        if (d.id !== BELOW) return d
        const after: Block[] = [...d.body!, { id: 'below-run-1', type: 'p', text: RUN_ADDED }]
        return { ...d, body: after, revision: 2, revisions: [{ n: 2, who: 'legan', date: 'Jan 16, 2027', body: after }, ...d.revisions!] }
      }),
      documentVersions: [...s.documentVersions!, summary(BELOW, 2, { reason: 'agent', run: 'run-below-1', by: 'legan' })],
      agentSessions: s.agentSessions.map(x => x.id !== 'below-session' ? x : { ...x, runs: x.runs.map(r => ({ ...r, state: 'done' as const, endedAt: '2027-01-16T09:04:00.000Z' })) }),
    }))
    await changesGroup(c)
    const added = c.getByText(RUN_ADDED)
    await waitFor(() => {
      const view = scroller.getBoundingClientRect(), box = added.getBoundingClientRect()
      expect(box.top).toBeGreaterThanOrEqual(view.top)
      expect(box.bottom).toBeLessThanOrEqual(view.bottom)
    })
  },
}

export const ChangesWithAskSelection: Story = {
  name: 'Changes after a run, Ask Legan beside a marked block',
  beforeEach: forget('notes-ask'),
  render: () => <Start setup={() => addRunNotes('notes-ask')}><Surface id="notes-ask" onAskAbout={askNothing} /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await changesGroup(c)
    await waitFor(() => expect(marks(canvasElement)).toHaveLength(2))
    const block = c.getByText(RUN_LINE)
    const marked = block.closest('[data-changed]')
    const text = [...block.childNodes].find(n => n.nodeType === Node.TEXT_NODE) as Text
    block.focus()
    getSelection()!.setBaseAndExtent(text, 0, text, text.data.length)
    const button = await waitFor(() => {
      const found = block.closest('.ws-editor')!.querySelector('.ed-ask button')
      expect(found).not.toBeNull()
      return found!
    })
    await waitFor(() => expect(button).toBeVisible())
    await expect(button.getBoundingClientRect().left).toBeGreaterThanOrEqual(markRight(marked!, '::after') + 2)
    await expect(marks(canvasElement)).toHaveLength(2)
  },
}

const firstMark = (root: Element) => root.querySelector('[data-changed]')
const titleOf = (root: Element) => root.querySelector('.type-title')
const docY = (el: Element) => el.getBoundingClientRect().top + (el.closest('.ds-body')?.scrollTop ?? 0)
const place = (root: Element, mark: Element) => ({ title: docY(titleOf(root)!), mark: docY(mark) })
const samePlace = async (now: ReturnType<typeof place>, then: ReturnType<typeof place>) => {
  await expect(Math.abs(now.title - then.title)).toBeLessThanOrEqual(1)
  await expect(Math.abs(now.mark - then.mark)).toBeLessThanOrEqual(1)
}

async function keepsPlace(canvasElement: HTMLElement, count: number) {
  const c = within(canvasElement)
  const review = async () => {
    await userEvent.click(within(await changesGroup(c)).getByRole('button', { name: /^Review \d+ changes?$/ }))
    const bar = await c.findByRole('toolbar', { name: 'Review changes' })
    await waitFor(() => expect(bar).toHaveTextContent(`of ${count}`))
    return bar
  }
  await changesGroup(c)
  await waitFor(() => expect(firstMark(canvasElement)).not.toBeNull())
  await review()
  await expect(c.getByRole('radio', { name: 'Reading' })).toBeChecked()
  await userEvent.click(c.getByRole('radio', { name: 'Layout' }))
  await waitFor(() => expect(c.queryByRole('toolbar', { name: 'Review changes' })).toBeNull())
  await expect(c.getByRole('radio', { name: 'Layout' })).toBeChecked()
  await userEvent.click(c.getByRole('radio', { name: 'Reading' }))
  await waitFor(() => expect(firstMark(canvasElement)).not.toBeNull())
  const mark = firstMark(canvasElement)!
  const rest = place(canvasElement, mark)
  await review()
  await expect(c.getByText(leadLine(/^What Legan changed since version \d+$/))).toBeVisible()
  await samePlace(place(canvasElement, mark), rest)
  const toggle = within(await changesGroup(c)).getByRole('button', { name: /^Review \d+ changes?$/ })
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(toggle)
  await waitFor(() => expect(c.queryByRole('toolbar', { name: 'Review changes' })).toBeNull())
  await samePlace(place(canvasElement, mark), rest)
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await userEvent.click(toggle)
  await within(await c.findByRole('toolbar', { name: 'Review changes' })).findByRole('button', { name: 'Done' })
  await samePlace(place(canvasElement, mark), rest)
  await userEvent.click(within(c.getByRole('toolbar', { name: 'Review changes' })).getByRole('button', { name: 'Done' }))
  await waitFor(() => expect(c.queryByRole('toolbar', { name: 'Review changes' })).toBeNull())
  await samePlace(place(canvasElement, mark), rest)
}

export const ReviewKeepsPlace: Story = {
  name: 'Review keeps the page in place',
  beforeEach: forget('notes-in-place'),
  render: () => <Start setup={() => addRunNotes('notes-in-place')}><Surface id="notes-in-place" /></Start>,
  play: ({ canvasElement }) => keepsPlace(canvasElement, 3),
}

const CHART_DECK = 'deck-chart-narrow'
const CHART_NAME = 'Doanh thu (million VND)'
const UNIT_CHART_NAME = 'Doanh thu tháng hai (million VND)'
const spoken = (text: string) => new RegExp('^' + text.replaceAll('.', '\\.').replace('\u00a0', '\\s+') + '$')
const LONG_VALUES: [string, number, string][] = [['Quý 1 năm 2026, đã kiểm toán', 128.05, '128,05\u00a0million VND'], ['Quý 2', 1234.5, '1.234,5\u00a0million VND'], ['Quý 3', 96.4, '96,4\u00a0million VND']]

function addChartDeck() {
  addDeck()
  update(s => ({
    documentView: { ...s.documentView, deck: 'reading' },
    documents: s.documents.map(d => d.id !== DECK ? d : {
      ...d, id: CHART_DECK,
      slides: d.slides!.map((slide, i) => i !== 0 ? slide : { ...d.slides![3]!, id: slide.id, title: 'Doanh thu vượt kế hoạch cả ba quý', chart: { label: 'Doanh thu', unit: 'million VND', series: LONG_VALUES.map(([label, value]) => ({ label, value })) } }),
    }),
  }))
}

const breaksInsideWord = (cell: Element) => {
  const text = cell.firstChild as Text
  const range = document.createRange()
  let top: number | null = null
  for (let i = 0; i < text.length; i++) {
    range.setStart(text, i)
    range.setEnd(text, i + 1)
    const at = range.getClientRects()[0]?.top
    if (at === undefined) continue
    if (top !== null && at > top + 1 && text.data[i - 1] !== ' ') return true
    top = at
  }
  return false
}

async function chartFits(canvasElement: HTMLElement) {
  const table = await within(canvasElement).findByRole('table', { name: CHART_NAME })
  const scroll = table.parentElement!
  const column = canvasElement.querySelector('.dr')!.getBoundingClientRect()
  await expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth)
  for (const cell of [...table.querySelectorAll('th, td')].filter(el => el.getClientRects().length)) {
    await expect(cell.getBoundingClientRect().right).toBeLessThanOrEqual(column.right + 0.5)
    await expect(cell.scrollWidth).toBeLessThanOrEqual(cell.clientWidth)
  }
  const bars = [...table.querySelectorAll('.dr-chart-bar')]
  await expect(bars).toHaveLength(LONG_VALUES.length)
  for (const bar of bars) {
    await expect(bar).toBeVisible()
    await expect(bar.querySelector('span')!.getBoundingClientRect().width).toBeGreaterThan(0)
  }
  const t = within(table)
  await expect(table).toHaveAttribute('role', 'table')
  const rows = t.getAllByRole('row')
  await expect(rows).toHaveLength(LONG_VALUES.length)
  for (const [i, [label, , text]] of LONG_VALUES.entries()) {
    const row = within(rows[i]!)
    await expect(rows[i]).toHaveAttribute('role', 'row')
    await expect(row.getByRole('rowheader', { name: label })).toHaveAttribute('role', 'rowheader')
    await expect(row.getByRole('cell', { name: spoken(text) })).toHaveAttribute('role', 'cell')
  }
  for (const [label, , text] of LONG_VALUES) {
    await expect(t.getByRole('rowheader', { name: label })).toBeVisible()
    await expect(breaksInsideWord(t.getByRole('rowheader', { name: label }))).toBe(false)
    const cell = t.getByRole('cell', { name: spoken(text) })
    await expect(cell).toBeVisible()
    await expect(cell.textContent, 'the value keeps its unit for a copy').toBe(text)
    await expect(cell.firstChild!.textContent, 'the value shows its number alone').toBe(text.split('\u00a0')[0])
    await expect(linesOf(cell.firstChild!), 'the number stays on one line').toBe(1)
  }
}

export const DeckReadingChartAt320: Story = {
  name: 'Deck reading, a chart with long values fits at 320px',
  render: () => <OnPage id={CHART_DECK} setup={addChartDeck} />,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('table', { name: CHART_NAME })
    await atWidth(canvasElement, 320, () => chartFits(canvasElement))
  },
}

export const DeckReadingChartAt390: Story = {
  name: 'Deck reading, a chart with long values fits at 390px',
  render: () => <OnPage id={CHART_DECK} setup={addChartDeck} />,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('table', { name: CHART_NAME })
    await atWidth(canvasElement, 390, () => chartFits(canvasElement))
  },
}

export const DeckReadingChartWide: Story = {
  name: 'Deck reading, a chart keeps its bars on a wide page',
  render: () => <OnPage id={CHART_DECK} setup={addChartDeck} />,
  play: async ({ canvasElement }) => {
    const table = await within(canvasElement).findByRole('table', { name: CHART_NAME })
    const bars = [...table.querySelectorAll('.dr-chart-bar')]
    await expect(bars).toHaveLength(3)
    for (const bar of bars) await expect(bar.getBoundingClientRect().width).toBeGreaterThan(0)
    await chartFits(canvasElement)
  },
}

const UNIT_DECK = 'deck-unit-narrow'
const WIDE_DECK = 'deck-wide-table'
const UNIT_TABLE: SlideTable = { columns: ['Tháng', 'Doanh thu'], rows: [['February', '128,05 million VND'], ['March', '1.234.567,05 million VND']] }
const WIDE_TABLE: SlideTable = {
  columns: ['Tỉnh hoặc thành phố theo báo cáo đã kiểm toán của công ty mẹ', 'Doanh thu năm 2026', 'Tăng trưởng', 'Nhà phân phối', 'Điểm bán', 'Doanh thu tháng', 'Q1', 'Q2', 'Q3', 'Q4', 'Biên lợi nhuận', 'Ghi chú'],
  rows: [
    ['Hà Nội', '9.999.999.999', '-12,5%', 'Phânphốidượcphẩmtoànquốc2027', '214', '128,05 million VND', '1.250', '980', '1.410', '1.602', '18,2%', 'Đang đàm phán'],
    ['Thành phố Hồ Chí Minh', '1.234.567', '8,4%', 'Dược Sài Gòn', '1.032', '96,4 million VND', '2.100', '2.340', '2.515', '2.790', '-3,1%', 'Đã ký hợp đồng ba năm'],
  ],
}

function addTableDeck(id: string, slides: Partial<Slide>[], viewer = false) {
  addDeck()
  update(s => ({
    documentView: { ...s.documentView, deck: 'reading' },
    documents: s.documents.map(d => d.id !== DECK ? d : {
      ...d, id, slides: d.slides!.map((slide, i) => slides[i] ? { ...d.slides![3]!, id: slide.id, ...slides[i] } : slide),
      ...(viewer ? { owner: 'someone-else', access: [{ person: s.session.me, role: 'Can view' as const }] } : {}),
    }),
  }))
}

const unitSlides: Partial<Slide>[] = [
  { title: 'Doanh thu tháng hai', chart: { label: 'Doanh thu tháng hai', unit: 'million VND', series: [{ label: 'February', value: 128.05 }, { label: 'March', value: 1234567.05 }] } },
  { layout: 'table', title: 'Doanh thu tháng hai theo bảng', chart: undefined, table: UNIT_TABLE },
]
const addUnitDeck = () => addTableDeck(UNIT_DECK, unitSlides)
const viewUnitDeck = () => addTableDeck(UNIT_DECK, unitSlides, true)
const wideSlides: Partial<Slide>[] = [{ layout: 'table', title: 'Kết quả theo tỉnh', chart: undefined, table: WIDE_TABLE }]
const addWideDeck = () => addTableDeck(WIDE_DECK, wideSlides)
const viewWideDeck = () => addTableDeck(WIDE_DECK, wideSlides, true)

const textOf = (cell: Node) => cell instanceof Element ? cell.querySelector<HTMLTextAreaElement>('textarea, input') : null
const rangeOver = (node: Node, from = 0, to = node.textContent!.length) => {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let seen = 0, started = false
  for (let t = node instanceof Text ? node : walker.nextNode(); t; t = walker.nextNode()) {
    const end = seen + (t as Text).length
    if (!started && from <= end) { range.setStart(t, from - seen); started = true }
    if (started && to <= end) { range.setEnd(t, to - seen); return range }
    seen = end
  }
  return range
}
const linesOf = (cell: Node) => {
  const field = textOf(cell)
  if (field) {
    const css = getComputedStyle(field)
    return Math.round((field.scrollHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom)) / parseFloat(css.lineHeight))
  }
  return new Set([...rangeOver(cell).getClientRects()].filter(r => r.width).map(r => Math.round(r.top))).size
}
const textRight = (cell: Node) => {
  const field = textOf(cell)
  if (field) return field.getBoundingClientRect().left + field.scrollWidth
  return Math.max(...[...rangeOver(cell).getClientRects()].map(r => r.right))
}
const valueOf = (cell: Element) => textOf(cell)?.value ?? cell.textContent!
const fieldWidth = (field: Element) => {
  const css = getComputedStyle(field)
  return field.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)
}
const measure = (field: Element, text: string) => {
  const pen = document.createElement('canvas').getContext('2d')!
  const css = getComputedStyle(field)
  pen.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`
  pen.letterSpacing = css.letterSpacing
  return pen.measureText(text).width
}
async function keepsTogether(cell: Element, group: string) {
  const text = valueOf(cell).replace(/\u00a0/g, ' ')
  const at = text.indexOf(group)
  await expect(at, `"${group}" is in "${text}"`).toBeGreaterThanOrEqual(0)
  const field = textOf(cell)
  if (field) return expect(fieldWidth(field), `the field holds "${group}" on one line`).toBeGreaterThanOrEqual(measure(field, group) - 0.5)
  const tops = new Set([...rangeOver(cell, at, at + group.length).getClientRects()].filter(r => r.width).map(r => Math.round(r.top)))
  await expect(tops.size, `"${group}" stays on one line`).toBe(1)
}

async function unitFits(canvasElement: HTMLElement) {
  const tables = await waitFor(() => {
    const found = [...canvasElement.querySelectorAll('.dr-table')]
    if (found.length < 2) throw new Error('two tables')
    return found
  })
  const values = [...tables[0]!.querySelectorAll('td.num'), ...tables[1]!.querySelectorAll('tbody td:last-child')]
  await expect(values).toHaveLength(4)
  for (const cell of values) {
    const table = cell.closest('table')!
    const box = table.parentElement!
    const kind = table.classList.contains('dr-chart') ? 'chart' : 'table'
    const shown = kind === 'chart' ? cell.firstChild! : cell
    const value = valueOf(cell).replace(/\u00a0/g, ' ')
    await expect(box.scrollWidth, `the ${kind} card fits its column`).toBeLessThanOrEqual(box.clientWidth)
    await expect(box, `a fitting ${kind} is not a tab stop`).not.toHaveAttribute('tabindex')
    await expect(box, `a fitting ${kind} is not a region`).not.toHaveAttribute('role')
    const inner = table.getBoundingClientRect().right - parseFloat(getComputedStyle(table).borderRightWidth)
    await expect(textRight(shown), `the ${kind} value ${value} ends inside the card (${Math.round(inner)})`).toBeLessThanOrEqual(inner + 0.5)
    await expect(textRight(shown), `the ${kind} value ${value} ends inside its cell (${Math.round(cell.getBoundingClientRect().right)})`).toBeLessThanOrEqual(cell.getBoundingClientRect().right + 0.5)
    if (kind === 'chart') await expect(linesOf(shown), `the number of ${value} stays on one line`).toBe(1)
    else await keepsTogether(cell, value.replace(/ VND$/, ''))
  }
}

export const DeckReadingUnitValueAt320: Story = {
  name: 'Deck reading, a value with a unit stays inside its card at 320px',
  render: () => <OnPage id={UNIT_DECK} setup={addUnitDeck} />,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('table', { name: UNIT_CHART_NAME })
    await atWidth(canvasElement, 320, () => unitFits(canvasElement))
  },
}

export const DeckReadingUnitValueAt390: Story = {
  name: 'Deck reading, a value with a unit stays inside its card at 390px',
  render: () => <OnPage id={UNIT_DECK} setup={addUnitDeck} />,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('table', { name: UNIT_CHART_NAME })
    await atWidth(canvasElement, 390, () => unitFits(canvasElement))
  },
}

export const DeckReadingUnitValueViewingAt320: Story = {
  name: 'Deck reading, a viewer sees a value with a unit inside its card at 320px',
  render: () => <OnPage id={UNIT_DECK} setup={viewUnitDeck} />,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('table', { name: UNIT_CHART_NAME })
    await expect(canvasElement.querySelector('.dr-table textarea'), 'a viewer reads plain cells').toBeNull()
    await atWidth(canvasElement, 320, () => unitFits(canvasElement))
  },
}

async function wideTableFits(canvasElement: HTMLElement) {
  const table = await waitFor(() => {
    const found = canvasElement.querySelector<HTMLElement>('.dr-table')
    if (!found) throw new Error('a table')
    return found
  })
  for (let el = table.parentElement!.parentElement; el && el !== canvasElement; el = el.parentElement) {
    if (!/auto|scroll/.test(getComputedStyle(el).overflowX)) continue
    await expect(el.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(el.clientWidth)
  }
  const box = table.parentElement!
  await expect(!!table.querySelector('textarea'), 'cells are fields only for an editor').toBe(!!canvasElement.querySelector('.dr-add'))
  const heads = [...table.querySelectorAll('thead th')]
  const cells = [...table.querySelectorAll('tbody td')]
  for (const cell of [...heads, ...cells]) {
    const field = textOf(cell)
    if (field) await expect(field.scrollWidth, `"${valueOf(cell)}" is not cut inside its field`).toBeLessThanOrEqual(field.clientWidth)
    await expect(textRight(cell), `"${valueOf(cell)}" ends inside its cell`).toBeLessThanOrEqual(cell.getBoundingClientRect().right + 0.5)
  }
  for (const cell of cells.filter(c => c.classList.contains('num'))) await expect(linesOf(cell), `the number ${valueOf(cell)} stays on one line`).toBe(1)
  const word = cells.find(c => valueOf(c) === 'Phânphốidượcphẩmtoànquốc2027')
  await expect(linesOf(word!), 'a long word is not chopped').toBe(1)
  await expect(linesOf(heads[0]!), 'a long heading wraps to a few lines, not one word a line').toBeLessThanOrEqual(4)
  const room = canvasElement.querySelector('.dr')!.getBoundingClientRect().width
  await expect(heads[0]!.getBoundingClientRect().width, 'a long heading leaves room for the next column').toBeLessThanOrEqual(room * 0.66 + 22.5)
  const ch = measure(table, '0'.repeat(24))
  await expect(heads[6]!.getBoundingClientRect().width, `a short heading is not forced to 24ch (${Math.round(ch)})`).toBeLessThan(ch)
  for (const cell of heads.filter(textOf)) await expect(textOf(cell)!.getBoundingClientRect().width, 'a heading field fills its cell').toBeGreaterThanOrEqual(cell.clientWidth - 22.5)
  if (!textOf(table)) {
    await expect(box.scrollWidth, 'the twelve-column table overflows its box').toBeGreaterThan(box.clientWidth)
    await waitFor(() => expect(within(canvasElement).getByRole('region', { name: 'Slide 1 table' }), 'a viewer can scroll the table from the keyboard').toHaveAttribute('tabindex', '0'))
    const t = within(table)
    for (const heading of WIDE_TABLE.columns) await expect(t.getByRole('columnheader', { name: heading })).toBeVisible()
    for (const value of WIDE_TABLE.rows.flat()) await expect(t.getByRole('cell', { name: value })).toBeInTheDocument()
  }
  for (const cell of cells.filter(c => /million/.test(valueOf(c)))) await keepsTogether(cell, valueOf(cell).replace(/\u00a0/g, ' ').replace(/ VND$/, ''))
  box.scrollLeft = box.scrollWidth
  await settle()
  try {
    await expect(heads.at(-1)!.getBoundingClientRect().right, 'the last column can be scrolled into view').toBeLessThanOrEqual(box.getBoundingClientRect().right + 0.5)
  } finally {
    box.scrollLeft = 0
  }
}

export const DeckReadingWideTableEditingAt320: Story = {
  name: 'Deck reading, an editor\'s twelve-column table keeps numbers and words whole at 320px',
  render: () => <OnPage id={WIDE_DECK} setup={addWideDeck} />,
  play: async ({ canvasElement }) => atWidth(canvasElement, 320, () => wideTableFits(canvasElement)),
}

export const DeckReadingWideTableAt320: Story = {
  name: 'Deck reading, a twelve-column table keeps numbers and words whole at 320px',
  render: () => <OnPage id={WIDE_DECK} setup={viewWideDeck} />,
  play: async ({ canvasElement }) => atWidth(canvasElement, 320, () => wideTableFits(canvasElement)),
}

export const DeckReadingWideTable: Story = {
  name: 'Deck reading, a twelve-column table keeps numbers and words whole on a wide page',
  render: () => <OnPage id={WIDE_DECK} setup={viewWideDeck} />,
  play: async ({ canvasElement }) => wideTableFits(canvasElement),
}

const TEXT_DECK = 'deck-text-table'
const TEXT_TABLE: SlideTable = {
  columns: ['Quầy', 'Ghi chú'],
  rows: [['Riverside', 'Hàng chờ dài nhất lúc 7:40 sáng, nhất là thứ hai'], ['Old Quarter', 'Cần thêm ly nhỏ trước 8 giờ cho khách quen']],
}
const textSlides: Partial<Slide>[] = [{ layout: 'table', title: 'Ghi chú theo quầy', chart: undefined, table: TEXT_TABLE }]
const addTextDeck = () => addTableDeck(TEXT_DECK, textSlides)
const viewTextDeck = () => addTableDeck(TEXT_DECK, textSlides, true)

const readingTable = (canvasElement: HTMLElement) => waitFor(() => {
  const found = canvasElement.querySelector<HTMLElement>('.dr-table')
  if (!found) throw new Error('a table')
  return found
})
const contentOf = (cell: Element) => {
  const inner = cell.querySelector('.dr-cell, textarea')
  if (inner) return inner.getBoundingClientRect().width - (textOf(cell) ? parseFloat(getComputedStyle(inner).paddingLeft) + parseFloat(getComputedStyle(inner).paddingRight) : 0)
  const css = getComputedStyle(cell)
  return cell.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)
}

async function bodyCellsWiden(canvasElement: HTMLElement) {
  const table = await readingTable(canvasElement)
  const box = table.parentElement!
  await waitFor(() => expect(box.scrollWidth, 'the twelve-column table scrolls in its box').toBeGreaterThan(box.clientWidth))
  const room = canvasElement.querySelector('.dr')!.getBoundingClientRect().width
  const cap = Math.min(measure(table, '0'.repeat(24)), room * 0.66)
  const texts = [...table.querySelectorAll('tbody td:not(.num)')].filter(cell => valueOf(cell) !== 'Phânphốidượcphẩmtoànquốc2027')
  await expect(texts.length, 'the table has text cells').toBeGreaterThan(4)
  await waitFor(async () => {
    for (const cell of texts) {
      const text = valueOf(cell)
      const want = Math.min(measure(table, text), cap)
      await expect(contentOf(cell), `"${text}" gets its text's width up to ${Math.round(cap)}px, not the column's 90px minimum`).toBeGreaterThanOrEqual(want - 1)
      await expect(contentOf(cell), `"${text}" is capped like a heading`).toBeLessThanOrEqual(Math.max(cap, cell.clientWidth) + 1)
      await expect(textRight(cell), `"${text}" ends inside its cell`).toBeLessThanOrEqual(cell.getBoundingClientRect().right + 0.5)
    }
  })
  const short = texts.find(cell => valueOf(cell) === 'Hà Nội')
  if (!textOf(short!)) await expect(short!.querySelector('.dr-cell')!.getBoundingClientRect().width, 'a short cell is as wide as its text').toBeLessThanOrEqual(measure(table, 'Hà Nội') + 1)
  for (const cell of texts.filter(textOf)) await expect(textOf(cell)!.getBoundingClientRect().width, 'a field fills its cell').toBeGreaterThanOrEqual(cell.clientWidth - 22.5)
  const t = within(table)
  for (const value of WIDE_TABLE.rows.flat()) await expect(t.getByRole('cell', { name: value })).toBeInTheDocument()
}

async function textTableFits(canvasElement: HTMLElement) {
  const table = await readingTable(canvasElement)
  const box = table.parentElement!
  await settle()
  await expect(box.scrollWidth, 'a text table that fits by wrapping still fits').toBeLessThanOrEqual(box.clientWidth)
  await expect(box, 'a fitting table is not a region').not.toHaveAttribute('role')
  for (const cell of table.querySelectorAll('tbody td')) await expect(textRight(cell), `"${valueOf(cell)}" ends inside its cell`).toBeLessThanOrEqual(cell.getBoundingClientRect().right + 0.5)
}

export const DeckReadingWideTableBodyAt320: Story = {
  name: 'Deck reading, body text in a scrolling table takes its width up to 24ch at 320px',
  render: () => <OnPage id={WIDE_DECK} setup={viewWideDeck} />,
  play: async ({ canvasElement }) => atWidth(canvasElement, 320, () => bodyCellsWiden(canvasElement)),
}

export const DeckReadingWideTableBodyEditingAt320: Story = {
  name: 'Deck reading, an editor\'s body fields in a scrolling table take their width up to 24ch at 320px',
  render: () => <OnPage id={WIDE_DECK} setup={addWideDeck} />,
  play: async ({ canvasElement }) => atWidth(canvasElement, 320, () => bodyCellsWiden(canvasElement)),
}

export const DeckReadingWideTableBody: Story = {
  name: 'Deck reading, body text in a scrolling table takes its width up to 24ch on a wide page',
  render: () => <OnPage id={WIDE_DECK} setup={viewWideDeck} />,
  play: async ({ canvasElement }) => bodyCellsWiden(canvasElement),
}

export const DeckReadingTextTableFitsAt320: Story = {
  name: 'Deck reading, a text table that fits by wrapping does not start scrolling at 320px',
  render: () => <OnPage id={TEXT_DECK} setup={viewTextDeck} />,
  play: async ({ canvasElement }) => atWidth(canvasElement, 320, () => textTableFits(canvasElement)),
}

export const DeckReadingTextTableFitsEditingAt320: Story = {
  name: 'Deck reading, an editor\'s text table that fits by wrapping does not start scrolling at 320px',
  render: () => <OnPage id={TEXT_DECK} setup={addTextDeck} />,
  play: async ({ canvasElement }) => atWidth(canvasElement, 320, () => textTableFits(canvasElement)),
}

const REPORT_TABLE = 'report-table'
const REPORT_ROWS = [['Kiosk', 'Cups a day', 'Revenue (million VND)'], ['Riverside', '1,240', '128.05'], ['Old Quarter', '980', '96.4']]
const LONG_HEAD = 'Doanhthutheonhàphânphối2027'
const LONG_ROWS = [['Kiosk', LONG_HEAD, 'Revenue (million VND)'], ['Riverside', '1,240', '128.05'], ['Old Quarter', '980', '96.4']]
const FIVE_ROWS = [['Kiosk', 'Cups a day', 'Revenue (million VND)', 'Staff', 'Opened'], ['Riverside', '1,240', '128.05', '4', '2024'], ['Old Quarter', '980', '96.4', '3', '2025']]

const inkOf = (field: Element, text: string) => {
  const pen = document.createElement('canvas').getContext('2d')!
  const css = getComputedStyle(field)
  pen.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`
  pen.letterSpacing = css.letterSpacing
  return pen.measureText(text).width
}
const roomOf = (field: Element) => {
  const css = getComputedStyle(field)
  return field.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)
}
const columnWidths = (table: Element) => [...table.querySelector('tr')!.querySelectorAll('.ed-cell')].map(field => field.getBoundingClientRect().width)

const addReportTable = (rows = REPORT_ROWS) => () => {
  addFieldNotes(REPORT_TABLE)
  update(s => ({ documents: s.documents.map(d => d.id !== REPORT_TABLE ? d : { ...d, body: [d.body![0]!, { id: 'notes-table', type: 'table' as const, rows }, ...d.body!.slice(1)] }) }))
}

const tableIn = (canvasElement: HTMLElement) => waitFor(() => {
  const found = canvasElement.querySelector<HTMLElement>('.ed-table')
  if (!found) throw new Error('a table')
  return found
})

async function columnsEven(table: Element) {
  const widths = columnWidths(table)
  await expect(Math.max(...widths) - Math.min(...widths), `the columns give their fields even widths (${widths.map(Math.round).join(', ')})`).toBeLessThanOrEqual(1)
}

async function reportTableFits(canvasElement: HTMLElement, { rows = REPORT_ROWS, breaks = [] }: { rows?: string[][]; breaks?: string[] } = {}) {
  const table = await tableIn(canvasElement)
  const cells = [...table.querySelectorAll('td')]
  await expect(cells).toHaveLength(rows.length * rows[0]!.length)
  for (const cell of cells) {
    const field = cell.querySelector('.ed-cell')!.getBoundingClientRect()
    const box = cell.getBoundingClientRect()
    await expect(field.right, `"${cell.querySelector('.ed-cell')!.textContent}" stays inside its cell (${Math.round(box.right)}; table ${Math.round(table.getBoundingClientRect().width)} in a ${table.parentElement!.clientWidth} box, cell ${Math.round(box.width)}, field ${Math.round(field.width)})`).toBeLessThanOrEqual(box.right + 0.5)
    await expect(field.left, `"${cell.querySelector('.ed-cell')!.textContent}" starts inside its cell`).toBeGreaterThanOrEqual(box.left - 0.5)
  }
  for (const cell of cells) {
    const field = cell.querySelector('.ed-cell')!
    await expect(field.scrollWidth, `"${field.textContent}" is not cut sideways`).toBeLessThanOrEqual(field.clientWidth)
    await expect(field.scrollHeight, `"${field.textContent}" is not cut below`).toBeLessThanOrEqual(field.clientHeight + 1)
    const words = field.textContent.split(' ').filter(w => !breaks.includes(w))
    if (words.length) await expect(roomOf(field), `"${field.textContent}" wraps only between words`).toBeGreaterThanOrEqual(Math.max(...words.map(w => inkOf(field, w))) - 0.5)
  }
  const scroll = table.parentElement!
  let panel: Element | null = null
  for (let el = scroll.parentElement; el && el !== canvasElement; el = el.parentElement) {
    if (!/auto|scroll/.test(getComputedStyle(el).overflowX + getComputedStyle(el).overflowY)) continue
    panel ??= el
    await expect(el.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(el.clientWidth)
  }
  await expect(scroll.getBoundingClientRect().right, `the table box ends inside the panel (${Math.round(panel!.getBoundingClientRect().right)})`).toBeLessThanOrEqual(panel!.getBoundingClientRect().right + 0.5)
  scroll.scrollLeft = scroll.scrollWidth
  await settle()
  try {
    await expect(cells[rows[0]!.length - 1]!.querySelector('.ed-cell')!.getBoundingClientRect().right, 'the last column can be scrolled into view').toBeLessThanOrEqual(scroll.getBoundingClientRect().right + 0.5)
  } finally {
    scroll.scrollLeft = 0
  }
  return table
}

export const ReportTableAt320: Story = {
  name: 'Report, a three-column table keeps each field in its cell at 320px',
  render: () => <OnPage id={REPORT_TABLE} setup={addReportTable()} />,
  play: async ({ canvasElement }) => atWidth(canvasElement, 320, async () => columnsEven(await reportTableFits(canvasElement))),
}

export const ReportTableWide: Story = {
  name: 'Report, a three-column table fits a wide page',
  render: () => <OnPage id={REPORT_TABLE} setup={addReportTable()} />,
  play: async ({ canvasElement }) => {
    await columnsEven(await reportTableFits(canvasElement))
    const scroll = canvasElement.querySelector('.ed-table-scroll')!
    await expect(scroll.scrollWidth, 'a wide page shows the whole table').toBeLessThanOrEqual(scroll.clientWidth)
  },
}

export const ReportTableLongHeadingAt320: Story = {
  name: 'Report, a long one-word heading keeps the columns even at 320px',
  render: () => <OnPage id={REPORT_TABLE} setup={addReportTable(LONG_ROWS)} />,
  play: async ({ canvasElement }) => atWidth(canvasElement, 320, async () => columnsEven(await reportTableFits(canvasElement, { rows: LONG_ROWS, breaks: [LONG_HEAD] }))),
}

export const ReportTableLongHeadingWide: Story = {
  name: 'Report, a long one-word heading keeps the columns even on a wide page',
  render: () => <OnPage id={REPORT_TABLE} setup={addReportTable(LONG_ROWS)} />,
  play: async ({ canvasElement }) => columnsEven(await reportTableFits(canvasElement, { rows: LONG_ROWS, breaks: [LONG_HEAD] })),
}

async function typingKeepsWidths(canvasElement: HTMLElement, typed: string, value: string, slack = 0.5) {
  const table = await tableIn(canvasElement)
  const before = columnWidths(table)
  const field = within(table).getByRole('textbox', { name: 'Row 2, column 1' })
  await userEvent.click(field)
  await userEvent.keyboard('{End}' + typed)
  await settle()
  await expect(field).toHaveTextContent(value)
  const after = columnWidths(table)
  for (const [i, width] of after.entries()) await expect(Math.abs(width - before[i]!), `column ${i + 1} keeps its width while typing (${Math.round(before[i]!)} to ${Math.round(width)})`).toBeLessThanOrEqual(slack)
}

export const ReportTableTypingAt320: Story = {
  name: 'Report, typing in a cell keeps the column widths at 320px',
  render: () => <OnPage id={REPORT_TABLE} setup={addReportTable()} />,
  play: async ({ canvasElement }) => atWidth(canvasElement, 320, () => typingKeepsWidths(canvasElement, ' by the riverside market', 'Riverside by the riverside market')),
}

const LONG_WORD = 'Riversidemarketsupplierconsolidationsummary'

export const ReportTableTypingLongWordAt320: Story = {
  name: 'Report, typing one long unbreakable word in a cell keeps the column widths at 320px',
  render: () => <OnPage id={REPORT_TABLE} setup={addReportTable()} />,
  play: async ({ canvasElement }) => atWidth(canvasElement, 320, () => typingKeepsWidths(canvasElement, ' ' + LONG_WORD, 'Riverside ' + LONG_WORD, 1)),
}

export const ReportTableTypingLongWordWide: Story = {
  name: 'Report, typing one long unbreakable word in a cell keeps the column widths on a wide page',
  render: () => <OnPage id={REPORT_TABLE} setup={addReportTable()} />,
  play: async ({ canvasElement }) => typingKeepsWidths(canvasElement, ' ' + LONG_WORD, 'Riverside ' + LONG_WORD, 1),
}

export const ReportTableFiveColumnsAt320: Story = {
  name: 'Report, a five-column table scrolls inside its box at 320px',
  render: () => <OnPage id={REPORT_TABLE} setup={addReportTable(FIVE_ROWS)} />,
  play: async ({ canvasElement }) => atWidth(canvasElement, 320, async () => {
    const table = await reportTableFits(canvasElement, { rows: FIVE_ROWS })
    const scroll = table.parentElement!
    await expect(scroll.scrollWidth, 'the table box scrolls sideways').toBeGreaterThan(scroll.clientWidth)
  }),
}

const DECK_IN_PLACE = 'deck-in-place'

const scrollerOf = (root: Element) => root.querySelector('.dr')!.closest('.ds-body')!
const topBlock = (root: Element) => {
  const edge = scrollerOf(root).getBoundingClientRect().top
  return [...root.querySelectorAll('.dr-meta')].find(m => m.getBoundingClientRect().top >= edge - 0.5)
}
const scrollTo = (scroller: Element, top: number) => new Promise<Event | void>(resolve => {
  const from = scroller.scrollTop
  scroller.addEventListener('scroll', resolve, { once: true })
  scroller.scrollTop = top
  if (scroller.scrollTop === from) {
    scroller.removeEventListener('scroll', resolve)
    resolve()
  }
})
const holds = async (root: Element, act: () => Promise<unknown>) => {
  const block = topBlock(root)!
  const top = block.getBoundingClientRect().top
  await act()
  await waitFor(() => expect(Math.abs(block.getBoundingClientRect().top - top)).toBeLessThanOrEqual(1))
}

async function keepsScreenPlace(canvasElement: HTMLElement, count: number) {
  const c = within(canvasElement)
  const bar = () => c.queryByRole('toolbar', { name: 'Review changes' })
  const toggle = async () => userEvent.click(within(await changesGroup(c)).getByRole('button', { name: /^Review \d+ changes?$/ }))
  const on = () => holds(canvasElement, async () => { await toggle(); await waitFor(() => expect(bar()).toHaveTextContent(`of ${count}`)) })
  const off = () => holds(canvasElement, async () => { await toggle(); await waitFor(() => expect(bar()).toBeNull()) })
  await changesGroup(c)
  await waitFor(() => expect(firstMark(canvasElement)).not.toBeNull())
  await on()
  await expect(c.getByRole('radio', { name: 'Reading' })).toBeChecked()
  await userEvent.click(c.getByRole('radio', { name: 'Layout' }))
  await waitFor(() => expect(bar()).toBeNull())
  await userEvent.click(c.getByRole('radio', { name: 'Reading' }))
  await waitFor(() => expect(firstMark(canvasElement)).not.toBeNull())
  const scroller = scrollerOf(canvasElement)
  await scrollTo(scroller, 0)
  await on()
  await off()
  const mark = firstMark(canvasElement)!
  await scrollTo(scroller, scroller.scrollTop + mark.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 40)
  await waitFor(() => expect(topBlock(canvasElement)!.closest('.dr-slide')).toBe(mark))
  await on()
  await off()
  await on()
  await holds(canvasElement, async () => {
    await userEvent.click(within(bar()!).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(bar()).toBeNull())
  })
}

export const DeckReviewKeepsPlace: Story = {
  name: 'Deck review keeps the page in place',
  beforeEach: forget(DECK_IN_PLACE),
  render: () => <Start setup={() => addRunDeck(DECK_IN_PLACE)}><Surface id={DECK_IN_PLACE} view="reading" /></Start>,
  play: ({ canvasElement }) => keepsScreenPlace(canvasElement, 7),
}

export const ReviewOpen: Story = {
  name: 'Review open on a document',
  beforeEach: forget('notes-review-open'),
  render: () => <Start setup={() => { addRunNotes('notes-review-open'); requestReview('notes-review-open', 2) }}><Surface id="notes-review-open" /></Start>,
  play: async ({ canvasElement }) => {
    const bar = await within(canvasElement).findByRole('toolbar', { name: 'Review changes' })
    await waitFor(() => expect(bar).toHaveTextContent('of 3'))
  },
}

const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
async function clearAtRest(strip: Element, root: Element) {
  const marks = [...root.querySelectorAll('.ws-doc-icon, .ws-doc-title, .dk-title, .dk-thumb')].filter(el => el.getBoundingClientRect().height > 0)
  await expect(marks.length).toBeGreaterThan(0)
  for (const el of marks) await expect(overlaps(strip.getBoundingClientRect(), el.getBoundingClientRect()), el.className).toBe(false)
}

const NARROW = 'notes-narrow-working'
async function expectWorkingStrip(line: HTMLElement, names = ['Stop', 'Edit anyway']) {
  const tools = line.parentElement!
  const views = tools.querySelector('[role=radiogroup]')
  const width = tools.clientWidth - parseFloat(getComputedStyle(tools).paddingLeft) - parseFloat(getComputedStyle(tools).paddingRight)
  await expect(Math.abs(line.getBoundingClientRect().width - width)).toBeLessThanOrEqual(1)
  if (views) await expect(line.getBoundingClientRect().top).toBeGreaterThanOrEqual(views.getBoundingClientRect().bottom)
  const buttons = within(line).getAllByRole('button')
  await expect(buttons.map(b => b.textContent)).toEqual(names)
  for (const button of buttons) await expect(button).toHaveClass('secondary')
  await clearAtRest(line, tools.parentElement!)
}

const shownText = (line: Element) => [...line.querySelectorAll('.ds-working-text > span')].find(el => getComputedStyle(el).visibility !== 'hidden')

export const WorkingLineAt320: Story = {
  name: 'Working line on the document page at 320px',
  render: () => <OnPage id={NARROW} setup={() => { addFieldNotes(NARROW); runOn(NARROW, 'narrow-session') }} />,
  play: ({ canvasElement }) => atWidth(canvasElement, 320, async () => {
    const line = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLElement>('.ds-working')
      expect(found).not.toBeNull()
      return found!
    })
    const panel = canvasElement.querySelector('.ws-doc-panel')!
    await expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth)
    await expect(line.getBoundingClientRect().right).toBeLessThanOrEqual(panel.getBoundingClientRect().right + 0.5)
    const text = shownText(line)!
    await expect(text).toHaveTextContent(/^Legan is working$/)
    await expect(text.scrollWidth).toBeLessThanOrEqual(text.clientWidth)
    await expectWorkingStrip(line)
  }),
}

export const WorkingLineWide: Story = {
  name: 'Working line where the full sentence fits',
  render: () => <OnPage id="notes-wide-working" setup={() => { addFieldNotes('notes-wide-working'); runOn('notes-wide-working', 'wide-session') }} />,
  play: async ({ canvasElement }) => {
    const line = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLElement>('.ds-working')
      expect(found).not.toBeNull()
      return found!
    })
    const text = shownText(line)!
    await expect(text).toHaveTextContent(/^Legan is working on this$/)
    await expect(text.scrollWidth).toBeLessThanOrEqual(text.clientWidth)
    await expectWorkingStrip(line)
  },
}

const stripOf = (root: Element) => root.querySelector<HTMLElement>('.ds-working:not([data-leaving])')

const keptWhileWorking = (id: string) => () => {
  addFieldNotes(id)
  runOn(id, id + '-session')
  update(s => ({ keptEdits: { ...s.keptEdits, [id]: 2 } }))
}
async function stripClearOfKept(canvasElement: HTMLElement, width?: number) {
  const check = async () => {
    const strip = await waitFor(() => {
      const found = stripOf(canvasElement)
      expect(found).not.toBeNull()
      return found!
    })
    const note = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLElement>('.ws-kept .banner')
      expect(found).not.toBeNull()
      return found!
    })
    await settle()
    await expect(overlaps(strip.getBoundingClientRect(), note.getBoundingClientRect()), 'strip over the kept note').toBe(false)
    await clearAtRest(strip, canvasElement)
    const body = canvasElement.querySelector('.panel-body')!
    body.scrollTop = 400
    await settle()
    await expect(overlaps(strip.getBoundingClientRect(), note.getBoundingClientRect()), 'strip over the kept note, scrolled').toBe(false)
    body.scrollTop = 0
    await userEvent.click(within(note).getByRole('button', { name: 'Dismiss note' }))
    await waitFor(() => expect(canvasElement.querySelector('.ws-kept')).toBeNull())
  }
  if (width) await atWidth(canvasElement, width, check)
  else await check()
}

export const WorkingStripClearOfKeptNoteWide: Story = {
  name: 'Working strip leaves the kept-edits note clear',
  render: () => <OnPage id="kept-working-wide" setup={keptWhileWorking('kept-working-wide')} />,
  play: ({ canvasElement }) => stripClearOfKept(canvasElement),
}

export const WorkingStripClearOfKeptNoteAt320: Story = {
  name: 'Working strip leaves the kept-edits note clear at 320px',
  render: () => <OnPage id="kept-working-320" setup={keptWhileWorking('kept-working-320')} />,
  play: ({ canvasElement }) => stripClearOfKept(canvasElement, 320),
}

async function holdsPlace(canvasElement: HTMLElement, id: string) {
  const c = within(canvasElement)
  const firstBlock = await c.findByText(NOTES[0]![0])
  const scroller = firstBlock.closest('.panel-body, .ds-body')!
  const pass = async (session: string, block: Element) => {
    const top = () => block.getBoundingClientRect().top
    const before = top()
    runOn(id, session)
    const strip = await waitFor(() => {
      const found = stripOf(canvasElement)
      expect(found).not.toBeNull()
      return found!
    })
    await expect(Math.abs(top() - before)).toBeLessThanOrEqual(1)
    if (scroller.scrollTop === 0) await clearAtRest(strip, canvasElement)
    endRun(session)
    await waitFor(() => expect(canvasElement.querySelector('.ds-working')).toBeNull())
    await expect(Math.abs(top() - before)).toBeLessThanOrEqual(1)
  }
  await expect(scroller.scrollTop).toBe(0)
  await pass(id + '-first', firstBlock)
  const middle = c.getByText(NOTES[3]![1]!)
  middle.scrollIntoView({ block: 'center' })
  await waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(0))
  await pass(id + '-second', middle)
}

export const WorkingStripHoldsPlaceAt320: Story = {
  name: 'Working strip leaves the page in place at 320px',
  render: () => <OnPage id="notes-hold-narrow" setup={() => addFieldNotes('notes-hold-narrow')} />,
  play: ({ canvasElement }) => atWidth(canvasElement, 320, () => holdsPlace(canvasElement, 'notes-hold-narrow')),
}

export const WorkingStripHoldsPlaceWide: Story = {
  name: 'Working strip leaves the page in place when wide',
  render: () => <OnPage id="notes-hold-wide" setup={() => addFieldNotes('notes-hold-wide')} />,
  play: ({ canvasElement }) => holdsPlace(canvasElement, 'notes-hold-wide'),
}

export const WorkingStopOnThePage: Story = {
  name: 'Stop on the document page while Legan works',
  beforeEach: () => {
    const was = actions.stopWork
    actions.stopWork = fn()
    return () => { actions.stopWork = was }
  },
  render: () => <OnPage id="notes-stop-page" setup={() => { addFieldNotes('notes-stop-page'); runOn('notes-stop-page', 'stop-page-session') }} />,
  play: async ({ canvasElement }) => {
    const strip = await waitFor(() => {
      const found = stripOf(canvasElement)
      expect(found).not.toBeNull()
      return found!
    })
    await userEvent.click(within(strip).getByRole('button', { name: 'Stop' }))
    await expect(actions.stopWork).toHaveBeenCalledWith('stop-page-session')
  },
}

async function deckClearAtRest(canvasElement: HTMLElement) {
  const c = within(canvasElement)
  for (const view of ['Layout', 'Reading']) {
    await userEvent.click(await c.findByRole('radio', { name: view }))
    await waitFor(() => expect(c.getByRole('radio', { name: view })).toBeChecked())
    const strip = await waitFor(() => {
      const found = stripOf(canvasElement)
      expect(found).not.toBeNull()
      return found!
    })
    await settle()
    await clearAtRest(strip, canvasElement)
    await expect(strip.getBoundingClientRect().height, 'strip on one row in ' + view).toBeLessThanOrEqual(strip.querySelector('.btn')!.getBoundingClientRect().height + 1)
    const title = canvasElement.querySelector('.dk-title')
    if (title) await expect(title.getBoundingClientRect().top - strip.getBoundingClientRect().bottom, 'room above the deck title').toBeGreaterThanOrEqual(4)
  }
}

const workingDeck = (id: string) => () => { addRunDeck(id); runOn(id, id + '-session') }

export const WorkingStripClearOfDeckAt320: Story = {
  name: 'Working strip clear of a deck title at 320px',
  beforeEach: forget('deck-strip-narrow'),
  render: () => <OnPage id="deck-strip-narrow" setup={workingDeck('deck-strip-narrow')} />,
  play: ({ canvasElement }) => atWidth(canvasElement, 320, () => deckClearAtRest(canvasElement)),
}

export const WorkingStripClearOfDeckInPane: Story = {
  name: 'Working strip clear of a deck title at pane width',
  beforeEach: forget('deck-strip-pane'),
  render: () => <Start setup={workingDeck('deck-strip-pane')}><Surface id="deck-strip-pane" width={420} ask={false} /></Start>,
  play: ({ canvasElement }) => deckClearAtRest(canvasElement),
}

export const WorkingStripClearOfDeckWide: Story = {
  name: 'Working strip clear of a deck title when wide',
  beforeEach: forget('deck-strip-wide'),
  render: () => <OnPage id="deck-strip-wide" setup={workingDeck('deck-strip-wide')} />,
  play: ({ canvasElement }) => deckClearAtRest(canvasElement),
}

const keptDeckWhileWorking = (id: string) => () => {
  workingDeck(id)()
  update(s => ({ keptEdits: { ...s.keptEdits, [id]: 3 } }))
}
async function deckStripClearOfKept(canvasElement: HTMLElement) {
  const c = within(canvasElement)
  for (const view of ['Layout', 'Reading']) {
    await userEvent.click(await c.findByRole('radio', { name: view }))
    await waitFor(() => expect(c.getByRole('radio', { name: view })).toBeChecked())
    const strip = await waitFor(() => {
      const found = stripOf(canvasElement)
      expect(found).not.toBeNull()
      return found!
    })
    const note = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLElement>('.ws-kept .banner')
      expect(found).not.toBeNull()
      return found!
    })
    await settle()
    await expect(overlaps(strip.getBoundingClientRect(), note.getBoundingClientRect()), 'strip over the kept note in ' + view).toBe(false)
    await clearAtRest(strip, canvasElement)
    await expect(strip.getBoundingClientRect().height, 'strip on one row in ' + view).toBeLessThanOrEqual(strip.querySelector('.btn')!.getBoundingClientRect().height + 1)
    const text = note.querySelector('.banner-text')!.getBoundingClientRect(), box = note.getBoundingClientRect()
    await expect(text.top >= box.top - 0.5 && text.bottom <= box.bottom + 0.5, 'kept note text inside its banner in ' + view).toBe(true)
  }
  await userEvent.click(within(canvasElement.querySelector<HTMLElement>('.ws-kept')!).getByRole('button', { name: 'Dismiss note' }))
  await waitFor(() => expect(canvasElement.querySelector('.ws-kept')).toBeNull())
}

export const WorkingStripClearOfDeckKeptNoteWide: Story = {
  name: 'Working strip leaves a deck’s kept-edits note clear',
  beforeEach: forget('deck-kept-wide'),
  render: () => <OnPage id="deck-kept-wide" setup={keptDeckWhileWorking('deck-kept-wide')} />,
  play: ({ canvasElement }) => deckStripClearOfKept(canvasElement),
}

export const WorkingStripClearOfDeckKeptNoteAt320: Story = {
  name: 'Working strip leaves a deck’s kept-edits note clear at 320px',
  beforeEach: forget('deck-kept-320'),
  render: () => <OnPage id="deck-kept-320" setup={keptDeckWhileWorking('deck-kept-320')} />,
  play: ({ canvasElement }) => atWidth(canvasElement, 320, () => deckStripClearOfKept(canvasElement)),
}

const middle = (el: Element) => {
  const rect = el.getBoundingClientRect()
  return rect.top + rect.height / 2
}
const rowSpread = (els: Element[]) => {
  const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs)
  return Math.min(spread(els.map(el => el.getBoundingClientRect().top)), spread(els.map(middle)))
}
const barControls = (tools: Element): Element[] => [...tools.children].flatMap(el => {
  const style = getComputedStyle(el)
  if (style.display === 'contents') return barControls(el)
  return style.display !== 'none' && style.position !== 'absolute' && !el.classList.contains('spacer') && el.getBoundingClientRect().width > 0 ? [el] : []
})
const insideBar = (tools: Element) => {
  const edge = tools.getBoundingClientRect().right
  return Math.max(...barControls(tools).map(el => el.getBoundingClientRect().right)) - edge
}

async function reachable(c: Canvas, names: string[]) {
  const more = c.queryByRole('button', { name: 'More' })
  const shown = names.filter(name => c.queryByRole('button', { name })?.checkVisibility())
  for (const name of shown) await expect(c.getByRole('button', { name })).toBeVisible()
  const folded = names.filter(name => !shown.includes(name))
  if (!folded.length) return
  await expect(more, 'More holds ' + folded.join(', ')).not.toBeNull()
  await userEvent.click(more!)
  const menu = within(await waitFor(() => document.querySelector<HTMLElement>('[role=menu]')!))
  for (const name of folded) await waitFor(() => expect(menu.getByRole('menuitem', { name })).toBeVisible())
  await userEvent.keyboard('{Escape}')
}
async function historyNotAlone(c: Canvas, label: string) {
  if (c.queryByRole('button', { name: 'Version history' })?.checkVisibility()) return
  const more = c.queryByRole('button', { name: 'More' })
  if (!more?.checkVisibility()) return
  await userEvent.click(more)
  const menu = await waitFor(() => document.querySelector<HTMLElement>('[role=menu]')!)
  const items = within(menu).getAllByRole('menuitem').map(item => item.textContent)
  await userEvent.keyboard('{Escape}')
  await expect(items, `More holds more than Version history ${label}`).not.toEqual(['Version history'])
}
async function endsAtEdge(tools: HTMLElement, label: string) {
  const controls = barControls(tools)
  const end = tools.getBoundingClientRect().right - parseFloat(getComputedStyle(tools).paddingRight)
  const parts = controls.map(el => `${el.className || el.tagName}:${Math.round(el.getBoundingClientRect().left)}-${Math.round(el.getBoundingClientRect().right)}`).join(' ')
  const spacer = tools.querySelector(':scope .spacer')?.getBoundingClientRect().width
  await expect(Math.abs(controls.at(-1)!.getBoundingClientRect().right - end), `the last control sits at the bar's end ${label} (end ${Math.round(end)}, fit ${tools.dataset['fit']}, spacer ${spacer}, ${parts})`).toBeLessThanOrEqual(1)
}
export const DeckBarNoDownloadLocally: Story = {
  name: 'Deck bar has no PowerPoint download in local mode',
  render: () => <Start setup={() => addDeck()}><Surface id={DECK} view="layout" width={1000} ask={false} /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('button', { name: 'Present' })
    await expect(c.queryByRole('button', { name: /^Download/ })).toBeNull()
    const tools = canvasElement.querySelector('.ds-tools')!
    const box = canvasElement.querySelector<HTMLElement>('.story-surface')!
    box.style.width = '320px'
    await settle()
    await settle()
    await expect(rowSpread(barControls(tools)), 'bar rows at 320px').toBeLessThanOrEqual(1)
    await expect(c.queryByRole('button', { name: /^Download/ })).toBeNull()
    await reachable(c, ['Version history', 'Present'])
    const more = c.queryByRole('button', { name: 'More' })
    if (!more) return
    await userEvent.click(more)
    const menu = within(await waitFor(() => document.querySelector<HTMLElement>('[role=menu]')!))
    await expect(menu.queryByRole('menuitem', { name: /^Download/ })).toBeNull()
    await userEvent.keyboard('{Escape}')
  },
}

export const DocLayoutBarOneRow: Story = {
  name: 'Document Layout bar keeps one row, history on the right',
  render: () => <OnPage id="notes-layout-bar" setup={() => addFieldNotes('notes-layout-bar')} query={{ view: 'layout' }} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('group', { name: 'Page controls' })
    for (const width of [1000, 768, 560, 320]) {
      await atWidth(canvasElement, width, async () => {
        await settle()
        const tools = canvasElement.querySelector('.panel-tools')!
        await expect(rowSpread(barControls(tools)), `bar rows at ${width}px`).toBeLessThanOrEqual(1)
        await expect(insideBar(tools), `bar overflow at ${width}px`).toBeLessThanOrEqual(0.5)
        await historyNotAlone(c, `at ${width}px`)
      })
    }
  },
}

const LINKING = 'notes-linking', LINKED = 'notes-linked'
const saveDoc = (id: string, fields: Partial<Doc>) => update(s => ({ documents: s.documents.map(d => (d.id === id ? { ...d, ...fields } : d)) }))
export const LayoutKeepsPagesOnSave: Story = {
  name: 'A save of another document keeps the pages of the open one',
  render: () => <OnPage id={LINKING} query={{ view: 'layout' }} setup={() => {
    addFieldNotes(LINKED)
    addFieldNotes(LINKING)
    saveDoc(LINKING, { body: [...getState().documents.find(d => d.id === LINKING)!.body!, { id: 'notes-link', type: 'doc', ref: LINKED }] })
  }} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const pages = await c.findByRole('region', { name: 'Pages' })
    await waitFor(() => expect(pages.querySelector('[data-block=notes-link]')).toHaveTextContent('Riverside kiosk field notes'))
    await document.fonts.ready
    await settle()
    let measured = 0
    const watch = new MutationObserver(() => { measured += 1 })
    watch.observe(canvasElement.querySelector('.dl-probe')!, { childList: true, subtree: true, characterData: true })
    try {
      saveDoc(LINKED, { touched: 1, updated: 'Jan 16' })
      await settle()
      await expect(measured, 'the pages are not measured again after a save of the linked document').toBe(0)
      saveDoc(LINKING, { touched: 2, updated: 'Jan 16' })
      await settle()
      await expect(measured, 'the pages are not measured again after a save that keeps the text').toBe(0)
      saveDoc(LINKED, { title: 'Harbour kiosk field notes' })
      await waitFor(() => expect(pages.querySelector('[data-block=notes-link]')).toHaveTextContent('Harbour kiosk field notes'))
      await expect(measured, 'the pages are measured again after a new title').toBeGreaterThan(0)
    } finally {
      watch.disconnect()
    }
  },
}

export const DocReviewOneExit: Story = {
  name: 'Review has one exit: the pressed toggle or Done',
  beforeEach: forget('notes-one-exit'),
  render: () => <Start setup={() => { addRunNotes('notes-one-exit'); requestReview('notes-one-exit', 2) }}><Surface id="notes-one-exit" width={720} /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const bar = await c.findByRole('toolbar', { name: 'Review changes' })
    await expect(within(bar).getByRole('button', { name: 'Done' })).toBeVisible()
    await expect(await c.findByRole('button', { name: /^Review \d+ changes?$/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(c.queryByRole('button', { name: 'Dismiss changes' })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: /^Review \d+ changes?$/ }))
    await waitFor(() => expect(c.queryByRole('toolbar', { name: 'Review changes' })).toBeNull())
    await expect(c.getByRole('button', { name: 'Dismiss changes' })).toBeVisible()
    await historyNotAlone(c, 'after Review')
  },
}

export const DeckBarOneRowInReview: Story = {
  name: 'Deck bar keeps one row with Review on, pane width to wide',
  beforeEach: forget('deck-bar-row'),
  render: () => <Start setup={() => { addRunDeck('deck-bar-row'); requestReview('deck-bar-row', 3) }}><Surface id="deck-bar-row" view="reading" width={420} ask={false} /></Start>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('toolbar', { name: 'Review changes' })
    const box = canvasElement.querySelector<HTMLElement>('.story-surface')!
    const tools = canvasElement.querySelector('.ds-tools')!
    for (const width of [420, 480, 560, 640, 720, 840, 1392]) {
      box.style.width = width + 'px'
      await settle()
      await expect(rowSpread(barControls(tools)), `bar rows at ${width}px`).toBeLessThanOrEqual(1)
      await expect(c.getByRole('button', { name: /^Review \d+ changes?$/ })).toBeVisible()
      await expect(c.queryByRole('button', { name: 'Dismiss changes' }), 'one exit from Review').toBeNull()
      await expect(c.getByRole('radio', { name: 'Layout' })).toBeVisible()
      await expect(c.getByRole('button', { name: 'Present' })).toBeVisible()
    }
    await expect(c.getByRole('button', { name: 'Present' })).toHaveTextContent('Present')
    const saved = tools.querySelector('.dk-save-state')
    if (saved?.textContent) await expect(saved).toBeVisible()
    box.style.width = '420px'
    await settle()
    const scroller = canvasElement.querySelector('.ds-body')!
    scroller.scrollTop = 160
    await settle()
    await expect(scroller.scrollTop).toBeGreaterThan(0)
    const body = scroller.getBoundingClientRect().top
    for (const el of barControls(tools)) await expect(el.getBoundingClientRect().bottom, 'bar over the body: ' + el.className).toBeLessThanOrEqual(body)
    await userEvent.click(c.getByRole('button', { name: /^Review \d+ changes?$/ }))
    await waitFor(() => expect(c.queryByRole('toolbar', { name: 'Review changes' })).toBeNull())
    await userEvent.click(c.getByRole('button', { name: 'Version history' }))
    await settle()
    await expect(rowSpread(barControls(canvasElement.querySelector('.ds-tools')!)), 'bar rows with history open').toBeLessThanOrEqual(1)
  },
}

const reviewedDeckPage = (id: string) => () => { addRunDeck(id); requestReview(id, 3) }

const unsavedReviewedDeck = (id: string) => () => {
  addRunDeck(id)
  requestReview(id, 3)
  update(s => ({ documents: s.documents.map(d => d.id !== id ? d : { ...d, slides: d.slides!.map((slide, i) => (i === 1 ? { ...slide, notes: 'Open with the pharmacy count.' } : slide)) }) }))
}

async function thumbOnChecked(canvasElement: HTMLElement, label: string) {
  const group = canvasElement.querySelector('.ds-views')!
  await waitFor(() => {
    const thumb = group.querySelector('.segment-thumb')
    const checked = group.querySelector('[role=radio][aria-checked=true]')
    expect(thumb, `${label}: the pill is drawn`).not.toBeNull()
    const t = thumb!.getBoundingClientRect()
    const r = checked!.getBoundingClientRect()
    expect(Math.abs(t.width - r.width), `${label}: the pill is as wide as ${checked!.textContent}`).toBeLessThanOrEqual(1)
    expect(Math.abs(t.left - r.left), `${label}: the pill sits on ${checked!.textContent}`).toBeLessThanOrEqual(1)
  })
}

export const DeckPageViewPillFollowsFold: Story = {
  name: 'Deck page view pill stays on the chosen view as the bar folds',
  beforeEach: forget('deck-page-pill'),
  render: () => <OnPage id="deck-page-pill" setup={reviewedDeckPage('deck-page-pill')} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('toolbar', { name: 'Review changes' })
    const page = canvasElement.querySelector<HTMLElement>('.story-page')!
    const was = page.style.flex
    try {
      for (const width of [320, 1392, 320]) {
        page.style.flex = '0 0 ' + width + 'px'
        await settle()
        await settle()
        await thumbOnChecked(canvasElement, `at ${width}px`)
      }
      await userEvent.click(c.getByRole('radio', { name: 'Layout' }))
      await waitFor(() => expect(c.getByRole('radio', { name: 'Layout' })).toHaveAttribute('aria-checked', 'true'))
      await thumbOnChecked(canvasElement, 'after choosing Layout at 320px')
    } finally {
      page.style.flex = was
    }
  },
}

const unsavedReviewedReport = (id: string) => () => {
  addRunNotes(id)
  requestReview(id, 2)
  update(s => ({ documents: s.documents.map(d => d.id !== id ? d : { ...d, body: (d.body as TextBlock[]).map((block, i) => (i === 1 ? { ...block, text: block.text + ' Both counters agreed.' } : block)) }) }))
}

type Kind = 'deck' | 'report'
type SaveKind = { setup: (id: string) => () => void; view: SurfaceProps['view']; saved: (c: Canvas) => Promise<unknown> }

const SAVE_KINDS: Record<Kind, SaveKind> = {
  deck: {
    setup: unsavedReviewedDeck,
    view: 'reading',
    saved: async () => {
      const dialog = await screen.findByRole('dialog', { name: 'Save version' })
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Save version' })).toBeNull())
    },
  },
  report: {
    setup: unsavedReviewedReport,
    view: undefined,
    saved: async c => waitFor(() => expect(c.queryByRole('button', { name: 'Save version' })).toBeNull()),
  },
}

async function evenAroundSave(canvasElement: HTMLElement, tools: HTMLElement, label: string) {
  const save = within(tools).getByRole('button', { name: 'Save version' }).getBoundingClientRect()
  const controls = barControls(tools)
  const at = controls.findIndex(el => el.classList.contains('dk-save-controls'))
  const gap = parseFloat(getComputedStyle(tools).columnGap)
  await expect(save.left - controls[at - 1]!.getBoundingClientRect().right, `the gap before Save version ${label}`).toBeCloseTo(gap, 0)
  await expect(controls[at + 1]!.getBoundingClientRect().left - save.right, `the gap after Save version ${label}`).toBeCloseTo(gap, 0)
}

async function saveVersionOnOneRow(canvasElement: HTMLElement, bar: string, kind: Kind, label: string) {
  const c = within(canvasElement)
  await c.findByRole('toolbar', { name: 'Review changes' })
  const save = await c.findByRole('button', { name: 'Save version' })
  await settle()
  await settle()
  const tools = canvasElement.querySelector(bar)!
  await expect(rowSpread(barControls(tools)), `bar rows ${label}`).toBeLessThanOrEqual(1)
  await expect(insideBar(tools), `bar overflow ${label}`).toBeLessThanOrEqual(0.5)
  await expect(save).toBeVisible()
  await expect(c.getByRole('button', { name: /^Review \d+ changes?$/ })).toBeVisible()
  await expect(c.queryByRole('button', { name: 'Dismiss changes' }), 'one exit from Review').toBeNull()
  await historyNotAlone(c, label)
  await userEvent.click(save)
  await SAVE_KINDS[kind].saved(c)
  await expect(rowSpread(barControls(tools)), `bar rows after saving ${label}`).toBeLessThanOrEqual(1)
}

const savePageAt320 = (kind: Kind): Story => ({
  name: `${kind === 'deck' ? 'Deck' : 'Report'} page bar with unsaved edits, Review and Ask keeps one row at 320px`,
  beforeEach: forget(`${kind}-page-save-320`),
  render: () => <OverlayHost><OnPage id={`${kind}-page-save-320`} setup={SAVE_KINDS[kind].setup(`${kind}-page-save-320`)} /></OverlayHost>,
  play: ({ canvasElement }) => atWidth(canvasElement, 320, async () => {
    const c = within(canvasElement)
    await c.findByRole('toolbar', { name: 'Review changes' })
    await c.findByRole('button', { name: 'Save version' })
    await settle()
    await settle()
    await expect(c.getByRole('button', { name: /^(Ask Legan|Agent)$/ })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Document options' })).toBeVisible()
    const more = c.queryByRole('button', { name: 'More' })
    if (more) {
      more.focus()
      await userEvent.keyboard('{Shift>}{Tab}{/Shift}{Tab}')
      await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(/^More$/))
      more.blur()
    }
    await evenAroundSave(canvasElement, canvasElement.querySelector<HTMLElement>('.panel-tools')!, 'on the page at 320px')
    await endsAtEdge(canvasElement.querySelector<HTMLElement>('.panel-tools')!, 'in Review on the page at 320px')
    await saveVersionOnOneRow(canvasElement, '.panel-tools', kind, 'on the page at 320px')
  }),
})

const savePaneAt420 = (kind: Kind): Story => ({
  name: `${kind === 'deck' ? 'Deck' : 'Report'} pane bar with unsaved edits and Review keeps one row at 420px`,
  beforeEach: forget(`${kind}-pane-save-420`),
  render: () => <OverlayHost><Start setup={SAVE_KINDS[kind].setup(`${kind}-pane-save-420`)}><Surface id={`${kind}-pane-save-420`} view={SAVE_KINDS[kind].view} width={420} ask={false} /></Start></OverlayHost>,
  play: ({ canvasElement }) => saveVersionOnOneRow(canvasElement, '.ds-tools', kind, 'in the pane at 420px'),
})

export const DeckPageSaveVersionAt320: Story = savePageAt320('deck')
export const ReportPageSaveVersionAt320: Story = savePageAt320('report')
export const DeckPaneSaveVersionAt420: Story = savePaneAt420('deck')
export const ReportPaneSaveVersionAt420: Story = savePaneAt420('report')

async function scrollSettled(box: Element) {
  let last = -1
  await waitFor(async () => {
    await settle()
    const now = box.scrollTop
    const still = now === last
    last = now
    expect(still).toBe(true)
  }, { timeout: 3000 })
}
async function pageBarOneRow(canvasElement: HTMLElement, width: number) {
  await atWidth(canvasElement, width, async () => {
    const c = within(canvasElement)
    await c.findByRole('toolbar', { name: 'Review changes' })
    await settle()
    await settle()
    const tools = canvasElement.querySelector('.panel-tools')!
    await expect(rowSpread(barControls(tools)), `bar rows at ${width}px`).toBeLessThanOrEqual(1)
    await expect(insideBar(tools), `bar overflow at ${width}px`).toBeLessThanOrEqual(0.5)
    const steps = c.getByRole('toolbar', { name: 'Review changes' })
    const body = canvasElement.querySelector('.panel-body')!
    for (const el of steps.querySelectorAll('button')) await expect(el.getBoundingClientRect().right, 'step bar inside the page: ' + el.textContent).toBeLessThanOrEqual(body.getBoundingClientRect().right)
    await userEvent.click(within(steps).getByRole('button', { name: 'Next change' }))
    await userEvent.click(within(steps).getByRole('button', { name: 'Previous change' }))
    await waitFor(() => expect(steps).toHaveTextContent(/^1 of /))
    await scrollSettled(body)
    const target = canvasElement.querySelector('.ws-reviewing [data-changed]')!
    const margin = parseFloat(getComputedStyle(target).scrollMarginTop)
    const top = target.getBoundingClientRect().top
    await expect(top, `review target below the bar at ${width}px`).toBeGreaterThanOrEqual(tools.getBoundingClientRect().bottom)
    const atEnd = body.scrollTop >= body.scrollHeight - body.clientHeight - 1
    const atMargin = Math.abs(top - body.getBoundingClientRect().top - margin) <= 1
    const inView = top >= body.getBoundingClientRect().top + margin - 1 && target.getBoundingClientRect().bottom <= steps.getBoundingClientRect().top
    if (!atEnd && body.scrollTop > 0) await expect(atMargin || inView, `review target at its scroll margin, or already in view above the step bar, at ${width}px`).toBe(true)
    for (const name of [/^Review \d+ changes?$/, /^(Ask Legan|Agent)$/]) await expect(c.getByRole('button', { name })).toBeVisible()
    await expect(c.queryByRole('button', { name: 'Dismiss changes' }), 'one exit from Review').toBeNull()
    await expect(within(c.getByRole('toolbar', { name: 'Review changes' })).getByRole('button', { name: 'Done' })).toBeVisible()
    for (const name of ['Reading', 'Layout']) await expect(c.getByRole('radio', { name })).toBeVisible()
    const more = c.queryByRole('button', { name: 'More' })
    if (more && more.checkVisibility()) {
      await userEvent.click(more)
      const menu = within(await waitFor(() => document.querySelector<HTMLElement>('[role=menu]')!))
      for (const name of ['Version history', 'Present']) await waitFor(() => expect(menu.getByRole('menuitem', { name })).toBeVisible())
      await userEvent.keyboard('{Escape}')
    } else {
      for (const name of ['Version history', 'Present']) await expect(c.getByRole('button', { name })).toBeVisible()
    }
  })
}

export const DeckPageBarOneRowAt768: Story = {
  name: 'Deck page bar keeps one row with Review and Ask at 768px',
  beforeEach: forget('deck-page-bar-768'),
  render: () => <OnPage id="deck-page-bar-768" setup={reviewedDeckPage('deck-page-bar-768')} />,
  play: ({ canvasElement }) => pageBarOneRow(canvasElement, 768),
}

export const DeckPageBarOneRowAt320: Story = {
  name: 'Deck page bar keeps one row with Review and Ask at 320px',
  beforeEach: forget('deck-page-bar-320'),
  render: () => <OnPage id="deck-page-bar-320" setup={reviewedDeckPage('deck-page-bar-320')} />,
  play: ({ canvasElement }) => pageBarOneRow(canvasElement, 320),
}

const cueBox = (canvasElement: HTMLElement, selector: string) => waitFor(() => {
  const found = canvasElement.querySelector<HTMLElement>(selector)
  if (!found) throw new Error('a table box')
  return found
})

const fadesOf = (box: Element) => {
  const style = getComputedStyle(box)
  const [slid = '0'] = style.maskPosition.split(', ')
  const [, spare = '0'] = /calc\(100% \+ ([\d.]+)px\)/.exec(style.maskSize.split(', ')[1] ?? '') ?? []
  const drawn = style.maskImage !== 'none'
  return { drawn, left: drawn ? Math.round(32 + parseFloat(slid)) : 0, right: drawn ? Math.round(32 - parseFloat(spare)) : 0 }
}
const NO_FADE = { drawn: false, left: 0, right: 0 }
const START = { drawn: true, left: 0, right: 32 }

async function cueWhileMore(box: HTMLElement) {
  await expect(box.scrollWidth, 'the table box scrolls sideways').toBeGreaterThan(box.clientWidth + 1)
  box.scrollIntoView({ block: 'center' })
  box.scrollLeft = 0
  await settle()
  await waitFor(() => expect(fadesOf(box), 'at the start only the right edge fades').toEqual(START))
  const table = box.firstElementChild!
  const cell = table.querySelector('tbody td, tr:last-child td')!
  const at = (el: Element) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(n => Math.round(n * 10) / 10) }
  const shown = { table: at(table), cell: at(cell) }
  box.classList.remove('table-fade')
  const plain = { table: at(table), cell: at(cell) }
  box.classList.add('table-fade')
  await expect(shown, 'the cue moves neither the table nor its cells').toEqual(plain)
  const edge = box.getBoundingClientRect()
  const row = cell.getBoundingClientRect()
  const hit = box.ownerDocument.elementFromPoint(edge.right - 6, row.top + row.height / 2)
  await expect(!!hit && box.contains(hit), 'a press under the fade still lands in the table').toBe(true)
  box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2
  await waitFor(() => expect(fadesOf(box), 'in the middle both edges fade').toEqual({ drawn: true, left: 32, right: 32 }))
  box.scrollLeft = box.scrollWidth
  await waitFor(() => expect(fadesOf(box), 'at the end only the left edge fades').toEqual({ drawn: true, left: 32, right: 0 }))
  box.scrollLeft = 0
  await waitFor(() => expect(fadesOf(box), 'scrolled back, only the right edge fades').toEqual(START))
}

async function noCueWhenFits(box: Element) {
  await expect(box.scrollWidth, 'the table fits its box').toBeLessThanOrEqual(box.clientWidth + 1)
  await settle()
  await expect(fadesOf(box), 'a table that fits has no fade').toEqual(NO_FADE)
}

export const DeckReadingWideTableCueAt320: Story = {
  name: 'Deck reading, a twelve-column table fades each edge that hides columns at 320px',
  render: () => <OnPage id={WIDE_DECK} setup={viewWideDeck} />,
  play: async ({ canvasElement }) => atWidth(canvasElement, 320, async () => cueWhileMore(await cueBox(canvasElement, '.dr-table-scroll'))),
}

export const DeckReadingWideTableEditingCueAt320: Story = {
  name: 'Deck reading, an editor\'s twelve-column table fades each edge that hides columns at 320px',
  render: () => <OnPage id={WIDE_DECK} setup={addWideDeck} />,
  play: async ({ canvasElement }) => atWidth(canvasElement, 320, async () => cueWhileMore(await cueBox(canvasElement, '.dr-table-scroll'))),
}

export const DeckReadingTableFitsNoCue: Story = {
  name: 'Deck reading, a table that fits shows no fade',
  render: () => <OnPage id={UNIT_DECK} setup={viewUnitDeck} />,
  play: async ({ canvasElement }) => noCueWhenFits(await cueBox(canvasElement, '.dr-table-scroll')),
}

export const ReportTableFiveColumnsCueAt320: Story = {
  name: 'Report, a five-column table fades each edge that hides columns at 320px',
  render: () => <OnPage id={REPORT_TABLE} setup={addReportTable(FIVE_ROWS)} />,
  play: async ({ canvasElement }) => atWidth(canvasElement, 320, async () => cueWhileMore(await cueBox(canvasElement, '.ed-table-scroll'))),
}

export const ReportTableFitsNoCue: Story = {
  name: 'Report, a table that fits shows no fade',
  render: () => <OnPage id={REPORT_TABLE} setup={addReportTable()} />,
  play: async ({ canvasElement }) => noCueWhenFits(await cueBox(canvasElement, '.ed-table-scroll')),
}

async function tabOnto(box: Element) {
  const tabbable = [...box.ownerDocument.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])')]
    .filter(el => el.getClientRects().length && !el.closest('[inert]'))
  tabbable[tabbable.indexOf(box as HTMLElement) - 1]!.focus()
  for (let i = 0; i < 4 && document.activeElement !== box; i++) await userEvent.tab()
  await expect(document.activeElement, 'Tab lands on the table').toBe(box)
}

export const DeckReadingTableFocusShowsRingAt320: Story = {
  name: 'Deck reading, a cut table in focus drops its fade so its whole focus ring shows at 320px',
  render: () => <OnPage id={WIDE_DECK} setup={viewWideDeck} />,
  play: async ({ canvasElement }) => atWidth(canvasElement, 320, async () => {
    const box = await cueBox(canvasElement, '.dr-table-scroll')
    box.scrollIntoView({ block: 'center' })
    box.scrollLeft = 0
    await waitFor(() => expect(fadesOf(box), 'more to the right fades the right edge').toEqual(START))
    await expect(box).toHaveAttribute('role', 'region')
    await tabOnto(box)
    await settle()
    const focused = { fade: fadesOf(box), ring: box.matches(':focus-visible') && getComputedStyle(box).outlineStyle }
    await userEvent.tab()
    await settle()
    const away = { inside: box.contains(document.activeElement), fade: fadesOf(box) }
    await userEvent.tab({ shift: true })
    box.scrollIntoView({ block: 'center' })
    await settle()
    const back = { active: document.activeElement === box, fade: fadesOf(box) }
    await expect(focused.ring, 'the table shows its keyboard ring').toBe('solid')
    await expect(focused.fade, 'in focus, the table drops its fade so the whole ring shows').toEqual(NO_FADE)
    await expect(away.inside, 'Tab moves off the table').toBe(false)
    await expect(away.fade.drawn, 'off the table, the fade comes back').toBe(true)
    await expect(back, 'Shift+Tab back onto the table drops the fade again').toEqual({ active: true, fade: NO_FADE })
  }),
}

export const ReportTableCellTypingNoFadeAt320: Story = {
  name: 'Report, a cell being edited at the right edge drops the table fade at 320px',
  render: () => <OnPage id={REPORT_TABLE} setup={addReportTable(FIVE_ROWS)} />,
  play: async ({ canvasElement }) => atWidth(canvasElement, 320, async () => {
    const box = await cueBox(canvasElement, '.ed-table-scroll')
    box.scrollIntoView({ block: 'center' })
    const cell = within(box).getByRole('textbox', { name: 'Row 2, column 3' })
    cell.focus({ preventScroll: true })
    box.scrollLeft = 0
    await expect(box.scrollWidth, 'the table box scrolls sideways').toBeGreaterThan(box.clientWidth + 1)
    await settle()
    const editing = { active: document.activeElement === cell, fade: fadesOf(box) }
    cell.blur()
    box.scrollLeft = 0
    await expect(editing, 'while a cell is edited, the table has no fade').toEqual({ active: true, fade: NO_FADE })
    await waitFor(() => expect(fadesOf(box), 'once the cell loses focus, the fade comes back').toEqual(START))
  }),
}

const TYPING = 'pages-document-surface--typing-page'
const LAST = 'Price the small cup and test it on Tuesdays and Thursdays only.'

export const TypingPage: Story = { ...page('/document/field-notes', { setup: () => { addFieldNotes() } }), name: 'Typing page, field notes' }

const blockState = (doc: Document, id: string) => {
  const el = doc.querySelector('[data-block="' + id + '"]')
  if (!el) return { kind: 'gone' }
  const text = el.textContent!.replaceAll('\u200b', '')
  const h = [...el.classList].find(c => /^wx-h\d$/.test(c))
  const row = el.closest('.ws-li-row')
  const kind = h ? 'h' + h.slice(4) : row ? (row.classList.contains('ol') ? 'ol' : 'li') : el.closest('.ws-check') ? 'check' : el.classList.contains('wx-quote') ? 'quote' : 'p'
  return { kind, text }
}

const caretOf = (doc: Document, id: string) => {
  const el = doc.querySelector('[data-block="' + id + '"]')
  const sel = doc.getSelection()!
  if (!el || !sel.rangeCount || !el.contains(sel.anchorNode)) return null
  const range = doc.createRange()
  range.selectNodeContents(el)
  range.setEnd(sel.anchorNode!, sel.anchorOffset)
  return range.toString().replaceAll('\u200b', '').length
}

const lastLine = (doc: Document) => within(doc.body).queryAllByRole('textbox', { name: 'Text' }).find(el => el.textContent === LAST)

const caretIn = (doc: Document, el: Node, end: boolean) => {
  const sel = doc.getSelection()!
  sel.selectAllChildren(el)
  if (end) sel.collapseToEnd()
  else sel.collapseToStart()
}

const typeKeys = async (doc: Document, text: string) => {
  for (const ch of text) {
    doc.execCommand('insertText', false, ch)
    await settle()
  }
}

type Typing = { doc: Document; user: ReturnType<typeof userEvent.setup>; last: HTMLElement }

async function freshLine({ doc, user, last }: Typing) {
  await user.click(last)
  caretIn(doc, last, true)
  await user.keyboard('{Enter}')
  const line = await waitFor(() => {
    const el = doc.activeElement as HTMLElement | null
    expect(el?.dataset?.['block'], 'a new line has focus').toBeTruthy()
    expect(el).not.toBe(last)
    return el
  })
  return line!.dataset['block']!
}

async function atLineStart({ doc, user, last }: Typing) {
  await user.click(last)
  caretIn(doc, last, false)
  return last.dataset['block']!
}

const typing = (width: number, name: string, play: (p: Typing) => Promise<unknown>): Story => ({
  ...inFrame(TYPING, width, 'Field notes at ' + width + 'px'),
  name: 'Typing at ' + width + 'px, ' + name,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, TYPING, (found: Document) => !!lastLine(found))
    const user = userEvent.setup({ document: doc })
    await play({ doc, user, last: lastLine(doc)! })
  },
})

const marker = (text: string, kind: string) => async (p: Typing) => {
  const id = await freshLine(p)
  await typeKeys(p.doc, text + 'Morning sales')
  await waitFor(() => expect(blockState(p.doc, id), JSON.stringify(text) + ' typed key by key').toEqual({ kind, text: 'Morning sales' }))
}

const undo = (user: Typing['user']) => user.keyboard('{Control>}z{/Control}')

export const TypedHeading1At390 = typing(390, '"# " turns the line into a heading 1', marker('# ', 'h1'))
export const TypedHeading1At1440 = typing(1440, '"# " turns the line into a heading 1', marker('# ', 'h1'))
export const TypedHeading2At390 = typing(390, '"## " turns the line into a heading 2', marker('## ', 'h2'))
export const TypedHeading2At1440 = typing(1440, '"## " turns the line into a heading 2', marker('## ', 'h2'))
export const TypedHeading3At390 = typing(390, '"### " turns the line into a heading 3', marker('### ', 'h3'))
export const TypedHeading3At1440 = typing(1440, '"### " turns the line into a heading 3', marker('### ', 'h3'))
export const TypedBulletAt390 = typing(390, '"- " turns the line into a bulleted list', marker('- ', 'li'))
export const TypedBulletAt1440 = typing(1440, '"- " turns the line into a bulleted list', marker('- ', 'li'))
export const TypedNumberAt390 = typing(390, '"1. " turns the line into a numbered list', marker('1. ', 'ol'))
export const TypedNumberAt1440 = typing(1440, '"1. " turns the line into a numbered list', marker('1. ', 'ol'))
export const TypedChecklistAt390 = typing(390, '"[ ] " turns the line into a checklist', marker('[ ] ', 'check'))
export const TypedChecklistAt1440 = typing(1440, '"[ ] " turns the line into a checklist', marker('[ ] ', 'check'))
export const TypedQuoteAt390 = typing(390, '"> " turns the line into a quote', marker('> ', 'quote'))
export const TypedQuoteAt1440 = typing(1440, '"> " turns the line into a quote', marker('> ', 'quote'))

const inOneGo = async (p: Typing) => {
  const id = await freshLine(p)
  p.doc.execCommand('insertText', false, '## Morning sales')
  await settle()
  await expect(blockState(p.doc, id), 'the line arrived in one insert, so its marker stays text').toEqual({ kind: 'p', text: '## Morning sales' })
}

export const TypedLineInOneGoAt390 = typing(390, 'a line pasted in one go keeps its marker as text', inOneGo)
export const TypedLineInOneGoAt1440 = typing(1440, 'a line pasted in one go keeps its marker as text', inOneGo)

const undoMarker = async (p: Typing) => {
  const id = await freshLine(p)
  await typeKeys(p.doc, '## ')
  await waitFor(() => expect(blockState(p.doc, id)).toEqual({ kind: 'h2', text: '' }))
  await undo(p.user)
  await waitFor(() => expect(blockState(p.doc, id), 'Mod+Z gives the marker back as text').toEqual({ kind: 'p', text: '## ' }))
  await expect(caretOf(p.doc, id), 'the caret sits after the marker').toBe(3)
  await typeKeys(p.doc, 'Morning sales')
  await expect(blockState(p.doc, id), 'typing on keeps the marker as text').toEqual({ kind: 'p', text: '## Morning sales' })
}

const undoBeforeWords = async (p: Typing) => {
  const id = await atLineStart(p)
  await typeKeys(p.doc, '## ')
  await waitFor(() => expect(blockState(p.doc, id)).toEqual({ kind: 'h2', text: LAST }))
  await undo(p.user)
  await waitFor(() => expect(blockState(p.doc, id), 'Mod+Z gives back the marker and the words').toEqual({ kind: 'p', text: '## ' + LAST }))
  await expect(caretOf(p.doc, id), 'the caret sits after the marker').toBe(3)
}

const backspaceMarker = async (p: Typing) => {
  const id = await freshLine(p)
  await typeKeys(p.doc, '- ')
  await waitFor(() => expect(blockState(p.doc, id)).toEqual({ kind: 'li', text: '' }))
  await p.user.keyboard('{Backspace}')
  await waitFor(() => expect(blockState(p.doc, id), 'Backspace gives the marker back as text').toEqual({ kind: 'p', text: '- ' }))
  await expect(caretOf(p.doc, id), 'the caret sits after the marker').toBe(2)
}

const laterBackspace = async (p: Typing) => {
  const id = await freshLine(p)
  await typeKeys(p.doc, '## Morning sales')
  await waitFor(() => expect(blockState(p.doc, id)).toEqual({ kind: 'h2', text: 'Morning sales' }))
  caretIn(p.doc, p.doc.querySelector('[data-block="' + id + '"]')!, false)
  await p.user.keyboard('{Backspace}')
  await waitFor(() => expect(blockState(p.doc, id), 'after more typing, Backspace only turns the heading back into a paragraph').toEqual({ kind: 'p', text: 'Morning sales' }))
}

const undoTyping = async (p: Typing) => {
  const id = await freshLine(p)
  await typeKeys(p.doc, 'Morning sales')
  let prevented: boolean | null = null
  const see = (e: Event) => { prevented = e.defaultPrevented }
  p.doc.defaultView!.addEventListener('keydown', see)
  await undo(p.user)
  p.doc.defaultView!.removeEventListener('keydown', see)
  await expect(prevented, 'Mod+Z never reaches the undo of the browser, which does not know every step').toBe(true)
  await waitFor(() => expect(blockState(p.doc, id), 'the words typed in one go are gone, the line stays').toEqual({ kind: 'p', text: '' }))
}

const inlineUndo = async (p: Typing) => {
  const id = await freshLine(p)
  await typeKeys(p.doc, 'Sales went *up*')
  await waitFor(() => expect(p.doc.querySelector('[data-block="' + id + '"] i'), 'the stars turn into italics').toBeTruthy())
  await undo(p.user)
  await waitFor(() => expect(blockState(p.doc, id), 'Mod+Z gives the stars back as text').toEqual({ kind: 'p', text: 'Sales went *up*' }))
  await expect(p.doc.querySelector('[data-block="' + id + '"] i')).toBeNull()
}

export const TypedMarkerUndoAt390 = typing(390, 'Mod+Z right after "## " gives the marker back as text', undoMarker)
export const TypedMarkerUndoAt1440 = typing(1440, 'Mod+Z right after "## " gives the marker back as text', undoMarker)
export const TypedMarkerUndoBeforeWordsAt390 = typing(390, 'Mod+Z right after "## " before words gives back the marker and the words', undoBeforeWords)
export const TypedMarkerUndoBeforeWordsAt1440 = typing(1440, 'Mod+Z right after "## " before words gives back the marker and the words', undoBeforeWords)
export const TypedMarkerBackspaceAt390 = typing(390, 'Backspace right after "- " gives the marker back as text', backspaceMarker)
export const TypedMarkerBackspaceAt1440 = typing(1440, 'Backspace right after "- " gives the marker back as text', backspaceMarker)
export const TypedMarkerLaterBackspaceAt390 = typing(390, 'Backspace after more typing only turns the heading back into a paragraph', laterBackspace)
export const TypedMarkerLaterBackspaceAt1440 = typing(1440, 'Backspace after more typing only turns the heading back into a paragraph', laterBackspace)
export const TypedPlainUndoAt1440 = typing(1440, 'Mod+Z with no conversion to undo takes back the words typed in one go', undoTyping)
export const TypedInlineUndoAt1440 = typing(1440, 'Mod+Z right after *up* gives the stars back as text', inlineUndo)

const headingsInOutline = async (p: Typing) => {
  const id = await freshLine(p)
  await typeKeys(p.doc, '## Morning sales')
  await waitFor(() => expect(blockState(p.doc, id)).toEqual({ kind: 'h2', text: 'Morning sales' }))
  await p.user.keyboard('{Enter}')
  await typeKeys(p.doc, '## Afternoon sales')
  const page = within(p.doc.body)
  await waitFor(() => expect(page.getAllByRole('textbox', { name: 'Heading' }).map(h => h.textContent).slice(-2)).toEqual(['Morning sales', 'Afternoon sales']))
  const listed = async () => {
    await p.user.click(page.getByRole('button', { name: 'Document options' }))
    const options = await page.findByRole('menu', { name: 'Document options' })
    await p.user.click(within(options).getByRole('menuitem', { name: 'Outline' }))
    const outline = await page.findByRole('menu', { name: 'Outline' })
    const items = within(outline).getAllByRole('menuitem', { name: name => !/, back to /.test(name) }).map(item => item.textContent!.trim())
    await p.user.keyboard('{Escape}')
    await p.user.keyboard('{Escape}')
    await waitFor(() => expect(page.queryByRole('menu')).toBeNull())
    return items
  }
  await waitFor(async () => expect(await listed(), 'Outline lists the typed headings once the body saves').toEqual([...NOTES.map(([heading]) => heading), 'Morning sales', 'Afternoon sales']), { timeout: 4000 })
}

export const TypedHeadingsInOutlineAt390 = typing(390, 'two typed headings show in Outline under Document options', headingsInOutline)

const KEPT_HEADING = 'Staffing from January'
function addKeptNotes(id: string) {
  addFieldNotes(id)
  update(s => ({
    documents: s.documents.map(d => {
      if (d.id !== id) return d
      const kept = (d.body as TextBlock[]).map(b => (b.text === 'Staffing' ? { ...b, id: 'notes-kept', text: KEPT_HEADING } : b))
      return { ...d, revisions: [{ n: 2, who: 'legan', date: 'Jan 16, 2027', applied: false, body: kept }, ...d.revisions!] }
    }),
    documentVersions: [summary(id, 1), summary(id, 2, { reason: 'agent_not_applied', run: 'run-kept-1', by: 'legan', applied: false })],
  }))
}

export const KeptVersionOutline: Story = {
  name: 'Legan’s kept version, the outline lists the headings of the text that shows',
  beforeEach: forget('notes-kept-outline'),
  render: () => <OnPage id="notes-kept-outline" setup={() => { addKeptNotes('notes-kept-outline'); requestReview('notes-kept-outline', 2) }} />,
  play: async ({ canvasElement }) => {
    const shown = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLElement>('.ws-editor [data-block="notes-kept"]')
      expect(found, 'the kept version shows').not.toBeNull()
      return found!
    })
    await userEvent.hover(outline(canvasElement)!)
    const listed = await waitFor(() => {
      const found = [...outline(canvasElement)!.querySelectorAll<HTMLElement>('.dr-list button')]
      expect(found.map(button => button.textContent)).toEqual(NOTES.map(([heading]) => (heading === 'Staffing' ? KEPT_HEADING : heading)))
      return found
    })
    await userEvent.click(listed.find(button => button.textContent === KEPT_HEADING)!)
    const pane = shown.closest('.panel-body')!.getBoundingClientRect()
    await expect(shown.getBoundingClientRect().top, 'the heading is in view').toBeGreaterThanOrEqual(pane.top)
    await expect(shown.getBoundingClientRect().bottom).toBeLessThanOrEqual(pane.bottom)
  },
}
