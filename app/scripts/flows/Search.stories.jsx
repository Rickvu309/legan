import { expect, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.js'
import { update } from '../../src/lib/store.js'
import { page } from '../../src/pages/StoryPage.jsx'

export default { title: 'Checks/Search', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

const rowsOf = canvasElement => [...canvasElement.querySelectorAll('.as-s-row')]
const titleLeft = row => Math.round(row.querySelector('.as-s-title').getBoundingClientRect().left)

export const RowsKeepTheirColumnsOnEveryTab = {
  ...page('/search?q=launch'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(rowsOf(canvasElement).length).toBeGreaterThan(0))
    const left = titleLeft(rowsOf(canvasElement)[0])
    for (const tab of c.getAllByRole('tab').filter(tab => tab.textContent !== 'All')) {
      const kind = tab.textContent.replace(/s$/, '')
      await userEvent.click(tab)
      await waitFor(() => expect(tab).toHaveAttribute('aria-selected', 'true'))
      await waitFor(() => expect(canvasElement.querySelector('[aria-label="Searching"]')).toBeNull())
      await waitFor(() => expect(rowsOf(canvasElement).map(row => row.querySelector('.as-s-kind')?.textContent ?? '').filter(text => text !== kind)).toEqual([]))
      for (const row of rowsOf(canvasElement)) {
        await expect(titleLeft(row)).toBe(left)
        await expect(row.querySelector('.as-s-team').textContent).not.toMatch(/^[A-Z]+-\d+$/)
      }
    }
  },
}

export const WordsMatchTheScopes = {
  ...page('/search'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('combobox', { name: 'Search' })).toHaveAttribute('placeholder', 'Search…')
    update({ recents: ['launch'] })
    navigate('/search')
    await expect(await c.findByText('Clear history')).toBeVisible()
  },
}

const twin = (base, id, over) => ({ ...base, id, title: 'Summary', project: null, issue: null, ...over })

export const SameTitledDocumentsSayWhereTheyCameFrom = {
  ...page('/search?q=Summary', {
    setup: () => update(s => {
      const base = s.documents.find(d => d.owner === s.session.me) ?? s.documents[0]
      const chat = { ...s.agentSessions[0], id: 'summary-chat', title: 'Đếm hàng tồn kho Hòa Phát', documents: ['summary-a'], document: null }
      return {
        documents: [twin(base, 'summary-a', { owner: s.session.me }), twin(base, 'summary-b', { owner: s.session.me, body: [{ id: 'b1', type: 'p', text: 'Doanh thu tháng 12 tăng 8% so với tháng trước, chủ yếu nhờ kênh bán lẻ ở Hà Nội và Thành phố Hồ Chí Minh, trong khi kênh bán buôn giảm nhẹ vì hai nhà phân phối lớn chuyển sang đặt hàng theo quý thay vì theo tháng như trước đây.' }] }), ...s.documents],
        agentSessions: [chat, ...s.agentSessions],
      }
    }),
  }),
  play: async ({ canvasElement }) => {
    const rows = await waitFor(() => {
      const found = rowsOf(canvasElement).filter(row => row.querySelector('.as-s-name')?.textContent === 'Summary')
      expect(found).toHaveLength(2)
      return found
    })
    await expect(rows.some(row => { const text = row.querySelector('.as-s-ctx-text'); return text.scrollWidth > text.clientWidth })).toBe(true)
    const where = rows.map(row => row.querySelector('.as-s-ctx')?.textContent ?? '')
    await expect(where).toContain('Đếm hàng tồn kho Hòa Phát')
    await expect(where.some(text => text.startsWith('Doanh thu tháng 12'))).toBe(true)
    const chatRow = rows.find(row => row.textContent.includes('Hòa Phát'))
    const excerptRow = rows.find(row => row.textContent.includes('Doanh thu'))
    await expect(chatRow.querySelector('.as-s-ctx svg')).not.toBeNull()
    await expect(excerptRow.querySelector('.as-s-ctx svg')).toBeNull()
    for (const row of rows) {
      const title = row.querySelector('.as-s-title')
      const cell = title.getBoundingClientRect()
      const end = cell.right - parseFloat(getComputedStyle(title).paddingRight)
      const text = row.querySelector('.as-s-ctx-text')
      await expect(row.querySelector('.as-s-name').getBoundingClientRect().width).toBeGreaterThan(0)
      await expect(row.querySelector('.as-s-ctx').getBoundingClientRect().right).toBeLessThanOrEqual(end + 1)
      if (text.scrollWidth > text.clientWidth) await expect(text.getBoundingClientRect().right).toBeGreaterThan(end - 4)
    }
  },
}
