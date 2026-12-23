import { expect, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.ts'
import { getState, update } from '../../src/lib/store.ts'
import { page } from '../../src/pages/StoryPage.tsx'

export default { title: 'Checks/Search', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

const rowsOf = canvasElement => [...canvasElement.querySelectorAll('.as-s-row')]
const titleLeft = row => Math.round(row.querySelector('.as-s-title').getBoundingClientRect().left)

const TAX_RECORDS = {
  requirements: [{ title: 'Show the tax on each invoice', kind: 'Requirement' }], feedback: [{ title: 'The tax line is hard to find', kind: 'Feedback' }],
  blueprints: [], workOrders: [], testCases: [], testRuns: [], feedbackThemes: [],
}
const taxRecords = () => update(s => Object.fromEntries(Object.entries(TAX_RECORDS).map(([name, list]) => [name, list.map(({ title }) => ({ ...s[name].find(one => !one.archivedAt), title, ...(name === 'feedback' && { status: 'new' }) }))])))
const FACTORY_KINDS = Object.values(TAX_RECORDS).flat().map(one => one.kind)

export const RowsKeepTheirColumnsOnEveryTab = {
  ...page('/search?q=tax', { setup: taxRecords }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(rowsOf(canvasElement).length).toBeGreaterThan(0))
    const left = titleLeft(rowsOf(canvasElement)[0])
    for (const tab of c.getAllByRole('tab').filter(tab => tab.textContent !== 'All')) {
      const kinds = tab.textContent === 'Factory' ? FACTORY_KINDS : [tab.textContent.replace(/s$/, '')]
      await userEvent.click(tab)
      await waitFor(() => expect(tab).toHaveAttribute('aria-selected', 'true'))
      await waitFor(() => expect(rowsOf(canvasElement).map(row => row.querySelector('.as-s-kind')?.textContent ?? '').filter(text => !kinds.includes(text))).toEqual([]))
      if (tab.textContent === 'Factory') await expect(rowsOf(canvasElement), 'one row for each record').toHaveLength(FACTORY_KINDS.length)
      for (const row of rowsOf(canvasElement)) {
        await expect(titleLeft(row)).toBe(left)
        const word = row.querySelector('.as-s-kind')
        await expect(word.scrollWidth, `${word.textContent} is not cut off`).toBeLessThanOrEqual(word.clientWidth)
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
    update({ recents: ['tax alert'] })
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

const weeksAgo = n => new Date(Date.now() - n * 7 * 24 * 3600000).toISOString()
const chat = me => ({
  id: 'stock-chat', issue: null, document: null, project: 'q1-launch', title: 'Cần hỏi kho', creator: me, createdAt: weeksAgo(3), agent: 'claude',
  sessionId: null, plan: null, runs: [], activities: [{ id: 'stock-ask', at: weeksAgo(3), type: 'prompt', body: 'Đếm lại hàng tồn kho của Hòa Phát ở kho Bình Dương trước thứ Sáu' }],
})
const hitRow = (canvasElement, title) => rowsOf(canvasElement).find(row => row.querySelector('.as-s-name')?.textContent === title)

export const SearchFindsTextInsideDocuments = {
  ...page('/search?q=billing%20contact'),
  play: async ({ canvasElement }) => {
    const row = await waitFor(() => { const found = hitRow(canvasElement, 'Client onboarding checklist'); expect(found).toBeTruthy(); return found })
    await expect(row.querySelector('.as-s-match').textContent).toMatch(/Billing contact/i)
    await expect(row.querySelector('.as-s-ctx')).toBeNull()
    await expect([...row.querySelectorAll('.as-s-match mark')].map(m => m.textContent.toLowerCase())).toEqual(['billing', 'contact'])
  },
}

export const SearchFindsWorkChatsWithoutMarks = {
  ...page('/search?q=hoa%20phat', { setup: () => update(s => ({ agentSessions: [chat(s.session.me), ...(s.agentSessions ?? [])] })) }),
  play: async ({ canvasElement }) => {
    const row = await waitFor(() => { const found = hitRow(canvasElement, 'Cần hỏi kho'); expect(found).toBeTruthy(); return found })
    await expect(row.querySelector('.as-s-kind').textContent).toBe('Chat')
    await expect([...row.querySelectorAll('.as-s-match mark')].map(m => m.textContent)).toEqual(['Hòa', 'Phát'])
    const s = getState()
    const team = s.teams.find(t => t.id === s.projects.find(p => p.id === 'q1-launch').team)
    await expect(row.querySelector('.as-s-team').textContent.trim()).toBe(team.name)
    await expect(row.querySelector('.as-s-time').textContent).toBe('3w')
    await userEvent.click(row)
    await waitFor(() => expect(canvasElement.ownerDocument.location.hash).toBe('#/workbench/stock-chat'))
  },
}

export const SearchFindsAChatByWhatWasAsked = {
  ...page('/search?q=kiem%20ke%20kho', {
    setup: () => update(s => ({ runs: [{ id: 'ask-stock', kind: 'chat', title: 'Cần hỏi', createdAt: new Date().toISOString(), messages: [{ role: 'user', text: 'Kiểm kê kho Long An vào cuối tháng này' }, { role: 'assistant', text: 'Kho Long An đã kiểm kê xong.' }] }, ...(s.runs ?? [])] })),
  }),
  play: async ({ canvasElement }) => {
    const row = await waitFor(() => { const found = hitRow(canvasElement, 'Cần hỏi'); expect(found).toBeTruthy(); return found })
    await expect(row.querySelector('.as-s-kind').textContent).toBe('Chat')
    await expect(row.querySelector('.as-s-match').textContent).toBe('Kiểm kê kho Long An vào cuối tháng này')
  },
}

export const ResultsAnswerWhileTyping = {
  ...page('/search', { setup: () => update({ recents: ['ngân sách quý 4'] }) }),
  play: async ({ canvasElement }) => {
    const box = await within(canvasElement).findByRole('combobox', { name: 'Search' })
    await waitFor(() => expect(canvasElement.querySelectorAll('.as-s-recent').length).toBeGreaterThan(0))
    await userEvent.type(box, 'client')
    await expect(canvasElement.querySelectorAll('.as-s-recent')).toHaveLength(0)
    await waitFor(() => expect(rowsOf(canvasElement).some(row => /client/i.test(row.querySelector('.as-s-name')?.textContent ?? ''))).toBe(true), { timeout: 2000 })
    await expect(getState().recents).toEqual(['ngân sách quý 4'])
    await expect(canvasElement.ownerDocument.location.hash).not.toContain('client')
    await userEvent.keyboard('{ArrowDown}')
    await expect(box.getAttribute('aria-activedescendant')).toBeTruthy()
    await userEvent.clear(box)
    await waitFor(() => expect(canvasElement.querySelectorAll('.as-s-recent').length).toBeGreaterThan(0))
    await userEvent.type(box, 'zzqxv')
    await waitFor(() => expect(within(canvasElement).getByText(/No results for/)).toBeVisible(), { timeout: 2000 })
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(getState().recents[0]).toBe('zzqxv'))
  },
}

export const TypingShowsRows = {
  ...page('/search', { setup: () => update({ recents: ['ngân sách quý 4'] }) }),
  play: async ({ canvasElement }) => {
    const box = await within(canvasElement).findByRole('combobox', { name: 'Search' })
    await userEvent.type(box, 'client on')
    await waitFor(() => expect(rowsOf(canvasElement).length).toBeGreaterThan(0), { timeout: 2000 })
    await expect(canvasElement.querySelectorAll('.as-s-recent')).toHaveLength(0)
  },
}

export const TypingAnnouncesTheCount = {
  ...page('/search'),
  play: async ({ canvasElement }) => {
    const box = await within(canvasElement).findByRole('combobox', { name: 'Search' })
    const status = canvasElement.querySelector('.as-search [role="status"]')
    await expect(status).not.toBeNull()
    await expect(status.getAttribute('aria-live') ?? 'polite').toBe('polite')
    await expect(status.textContent).toBe('')
    await userEvent.type(box, 'client')
    await waitFor(() => expect(status.textContent).toBe(`${rowsOf(canvasElement).length} results`), { timeout: 2000 })
    await userEvent.type(box, 'zzq')
    await waitFor(() => expect(status.textContent).toBe('No results for “clientzzq”'), { timeout: 2000 })
    await userEvent.clear(box)
    await waitFor(() => expect(status.textContent).toBe(''))
  },
}

const quokka = () => update(s => ({ issues: s.issues.map((issue, k) => (k === 0 ? { ...issue, title: 'Quokka permit renewal' } : issue)) }))

export const UnmatchedTypingSaysSoAndHoldsStill = {
  ...page('/search', { setup: () => update({ recents: ['ngân sách quý 4'] }) }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const box = await c.findByRole('combobox', { name: 'Search' })
    const status = canvasElement.querySelector('.as-search [role="status"]')
    await waitFor(() => expect(canvasElement.querySelectorAll('.as-s-recent').length).toBeGreaterThan(0))
    await userEvent.type(box, 'zzqxv')
    await waitFor(() => expect(c.getByText('No results for “zzqxv”')).toBeVisible(), { timeout: 2000 })
    await expect(c.getByText('Check the spelling or try fewer words.')).toBeVisible()
    await expect(canvasElement.querySelectorAll('.as-s-recent')).toHaveLength(0)
    await waitFor(() => expect(status.textContent).toBe('No results for “zzqxv”'))
    await userEvent.type(box, 'y')
    await expect(canvasElement.querySelector('.as-s-body .empty-inline')).not.toBeNull()
    await waitFor(() => expect(c.getByText('No results for “zzqxvy”')).toBeVisible(), { timeout: 2000 })
    await expect(canvasElement.ownerDocument.location.hash).not.toContain('zzq')
  },
}

export const ATabOffersAllOnlyWhenAllHasMatches = {
  ...page('/search?type=projects', { setup: quokka }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const box = await c.findByRole('combobox', { name: 'Search' })
    const status = canvasElement.querySelector('.as-search [role="status"]')
    await userEvent.type(box, 'quokka')
    await waitFor(() => expect(c.getByText('No projects match “quokka”')).toBeVisible(), { timeout: 2000 })
    await waitFor(() => expect(status.textContent).toBe('No projects match “quokka”'))
    const toAll = c.getByRole('button', { name: /^Show \d+ results? in All$/ })
    const count = Number(/\d+/.exec(toAll.textContent)[0])
    await userEvent.click(toAll)
    await waitFor(() => expect(hitRow(canvasElement, 'Quokka permit renewal')).toBeTruthy())
    await expect(rowsOf(canvasElement)).toHaveLength(count)
    await expect(c.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(c.getByRole('tab', { name: 'Projects' }))
    await userEvent.clear(box)
    await userEvent.type(box, 'zzqxv')
    await waitFor(() => expect(c.getByText('No projects match “zzqxv”')).toBeVisible(), { timeout: 2000 })
    await expect(c.queryByRole('button', { name: /in All/ })).toBeNull()
    await expect(c.getByText('Check the spelling or try fewer words.')).toBeVisible()
  },
}
