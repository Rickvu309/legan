import { expect, userEvent, waitFor, within } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.jsx'
import { update } from '../../lib/store.js'

export default {
  title: 'Pages/Project resource wrap',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const LONG_DOC = 'Biên bản họp hội đồng quản trị về kế hoạch mở rộng thị trường'
const UNBROKEN = 'BaoCaoTaiChinh_Quy4_2026_ChiNhanhHaNoi_BanCuoiCung_DaDuyet.xlsx'
const addLongResources = () => update(s => ({
  documents: s.documents.map(d => d.id === 'q1-brief' ? { ...d, title: LONG_DOC } : d),
  projects: s.projects.map(p => p.id !== 'q1-launch' ? p : { ...p, files: [
    { id: 'f-unbroken', name: UNBROKEN, kind: 'xlsx', size: 2048, addedAt: '2026-12-16', addedBy: 'me', usedByLegan: true, text: 'ok' },
  ] }),
}))

export const ProjectResourceWrap = { ...page('/project/q1-launch', { setup: addLongResources }), name: 'Project resource wrap' }

const BASE = 'pages--project-resource-wrap'
const box = el => el.getBoundingClientRect()
const textWidth = el => {
  const range = el.ownerDocument.createRange()
  range.selectNodeContents(el)
  return range.getBoundingClientRect().width
}
const titleOf = (doc, text) => [...doc.querySelectorAll('.ws-resdocs .reslink-title')].find(el => el.textContent === text)

const wrapAt = width => ({
  ...inFrame(BASE, width, 'Project resource wrap at ' + width + 'px'),
  name: 'A long resource title at ' + width + 'px wraps onto more lines and shows its whole text',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, BASE, found => !!titleOf(found, UNBROKEN))
    const frame = within(doc.body)
    const list = doc.querySelector('.ws-resdocs')
    const cut = [LONG_DOC, UNBROKEN].map(text => titleOf(doc, text)).filter(title => !(textWidth(title) <= title.clientWidth + 1 / 64 && title.scrollWidth <= title.clientWidth && title.scrollHeight <= title.clientHeight + 1))
    await expect(cut.map(title => title.textContent + ' (' + textWidth(title).toFixed(1) + 'px of text in ' + title.clientWidth + 'px)'), 'every long title shows its whole text').toEqual([])
    for (const text of [LONG_DOC, UNBROKEN]) {
      const title = titleOf(doc, text)
      const line = parseFloat(doc.defaultView.getComputedStyle(title).lineHeight)
      const row = title.closest('.reslink')
      await expect(box(row).width, text + ': its row is narrow').toBeLessThan(360)
      await expect(textWidth(title) <= title.clientWidth + 1 / 64 && title.scrollWidth <= title.clientWidth && title.scrollHeight <= title.clientHeight + 1,
        text + ' shows its whole text: ' + textWidth(title).toFixed(1) + 'px of text in ' + title.clientWidth + 'px').toBe(true)
      await expect(box(title).height, text + ' takes more than one line').toBeGreaterThan(line * 1.5)
      await expect(box(row).right, text + ' ends inside the list').toBeLessThanOrEqual(box(list).right + 0.5)
      const sub = row.querySelector('.reslink-sub')
      if (sub) await expect(box(sub).top, text + ': its note sits under the name').toBeGreaterThanOrEqual(box(title).bottom - 1)
      const remove = row.querySelector('.reslink-remove')
      const firstLine = box(title).top + line / 2
      await expect(Math.abs((box(remove).top + box(remove).bottom) / 2 - firstLine), text + ': its × sits on the first line').toBeLessThanOrEqual(1)
      const main = row.querySelector('.reslink-main')
      await userEvent.hover(main)
      await new Promise(done => setTimeout(done, 900))
      await expect(frame.queryByRole('tooltip'), text + ' is whole, so it shows no tooltip').toBeNull()
      await userEvent.unhover(main)
    }
    const body = doc.querySelector('.panel-body')
    await expect(body.scrollWidth - body.clientWidth, 'the panel does not scroll sideways').toBe(0)
  },
})

export const ProjectResourceWrapAt320 = wrapAt(320)
export const ProjectResourceWrapAt390 = wrapAt(390)
