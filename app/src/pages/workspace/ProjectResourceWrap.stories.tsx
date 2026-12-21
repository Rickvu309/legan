import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { update } from '../../lib/store.ts'

const meta = {
  title: 'Pages/Project resource wrap',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const LONG_DOC = 'Biên bản họp hội đồng quản trị về kế hoạch mở rộng thị trường'
const UNBROKEN = 'BaoCaoTaiChinh_Quy4_2026_ChiNhanhHaNoi_BanCuoiCung_DaDuyet.xlsx'
const addLongResources = () => update(s => ({
  documents: s.documents.map(d => d.id === 'q1-brief' ? { ...d, title: LONG_DOC } : d),
  projects: s.projects.map(p => p.id !== 'q1-launch' ? p : { ...p, files: [
    { id: 'f-unbroken', name: UNBROKEN, kind: 'xlsx', size: 2048, addedAt: '2026-12-16', addedBy: 'me', usedByLegan: true, text: 'ok' },
  ] }),
}))

export const ProjectResourceWrap: Story = { ...page('/project/q1-launch', { setup: addLongResources }), name: 'Project resource wrap' }

const BASE = 'pages--project-resource-wrap'
const box = (el: Element): DOMRect => el.getBoundingClientRect()
const textWidth = (el: Element): number => {
  const range = el.ownerDocument.createRange()
  range.selectNodeContents(el)
  return range.getBoundingClientRect().width
}
const linePitch = (el: Element): number => {
  const range = el.ownerDocument.createRange()
  range.selectNodeContents(el)
  const tops = [...new Set([...range.getClientRects()].map(r => Math.round(r.top * 4) / 4))].sort((a, b) => a - b)
  return tops.length < 2 ? 0 : (tops[tops.length - 1]! - tops[0]!) / (tops.length - 1)
}
const middle = (el: Element): number => { const r = box(el); return (r.top + r.bottom) / 2 }
const titleOf = (doc: Document, text: string): Element | undefined => [...doc.querySelectorAll('.ws-resdocs .reslink-title')].find(el => el.textContent === text)

const wrapAt = (width: number): Story => ({
  ...inFrame(BASE, width, 'Project resource wrap at ' + width + 'px'),
  name: 'A long resource title at ' + width + 'px wraps onto more lines and shows its whole text',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, BASE, (found: Document) => !!titleOf(found, UNBROKEN))
    const frame = within(doc.body)
    const list = doc.querySelector('.ws-resdocs')!
    const cut = [LONG_DOC, UNBROKEN].map(text => titleOf(doc, text)!).filter(title => !(textWidth(title) <= title.clientWidth + 1 / 64 && title.scrollWidth <= title.clientWidth && title.scrollHeight <= title.clientHeight + 1))
    await expect(cut.map(title => title.textContent + ' (' + textWidth(title).toFixed(1) + 'px of text in ' + title.clientWidth + 'px)'), 'every long title shows its whole text').toEqual([])
    for (const text of [LONG_DOC, UNBROKEN]) {
      const title = titleOf(doc, text)!
      const line = parseFloat(doc.defaultView!.getComputedStyle(title).lineHeight)
      const row = title.closest('.reslink')!
      await expect(box(row).width, text + ': its row is narrow').toBeLessThan(360)
      await expect(textWidth(title) <= title.clientWidth + 1 / 64 && title.scrollWidth <= title.clientWidth && title.scrollHeight <= title.clientHeight + 1,
        text + ' shows its whole text: ' + textWidth(title).toFixed(1) + 'px of text in ' + title.clientWidth + 'px').toBe(true)
      await expect(box(title).height, text + ' takes more than one line').toBeGreaterThan(line * 1.5)
      const size = parseFloat(doc.defaultView!.getComputedStyle(title).fontSize)
      await expect(linePitch(title) / size, text + ': its lines are ' + linePitch(title).toFixed(1) + 'px apart at ' + size + 'px text').toBeGreaterThanOrEqual(1.4)
      await expect(box(row).right, text + ' ends inside the list').toBeLessThanOrEqual(box(list).right + 0.5)
      const sub = row.querySelector('.reslink-sub')
      if (sub) await expect(box(sub).top, text + ': its note sits under the name').toBeGreaterThanOrEqual(box(title).bottom - 1)
      const remove = row.querySelector('.reslink-remove')!
      const firstLine = box(title).top + line / 2
      await expect(Math.abs(middle(remove) - firstLine), text + ': its × sits on the first line, ' + (middle(remove) - firstLine).toFixed(1) + 'px off').toBeLessThanOrEqual(1)
      await expect(Math.abs(middle(row.querySelector('.reslink-icon')!) - firstLine), text + ': its icon sits on the first line, ' + (middle(row.querySelector('.reslink-icon')!) - firstLine).toFixed(1) + 'px off').toBeLessThanOrEqual(1)
      const main = row.querySelector('.reslink-main')!
      await userEvent.hover(main)
      await new Promise(done => setTimeout(done, 900))
      await expect(frame.queryByRole('tooltip'), text + ' is whole, so it shows no tooltip').toBeNull()
      await userEvent.unhover(main)
    }
    const body = doc.querySelector('.panel-body')!
    await expect(body.scrollWidth - body.clientWidth, 'the panel does not scroll sideways').toBe(0)
  },
})

export const ProjectResourceWrapAt320 = wrapAt(320)
export const ProjectResourceWrapAt390 = wrapAt(390)
