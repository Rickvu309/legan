import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession, Block, Doc, DocumentVersion, ProposalDecision, ProposedIssue, SessionActivity, VersionCheck, VersionChecks } from '../../../../shared/index.ts'
import { serve } from '../../lib/remote/testing/paintedDeck.ts'
import { navigate } from '../../lib/router.ts'
import { getState, update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'

export default {
  title: 'Pages/Result card checks',
  id: 'pages-result-checks',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const MEMO = 'Harbor Point handover memo'
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const block = (type: string, id: string, text: string) => ({ type, id, text }) as Block
const TEXT = [block('h1', 'c1', 'Handover'), block('p', 'c2', 'The north building can open on 6 March. The lift certificate is the one open item.')]

const DATE: VersionCheck = { says: 'Confirm the 6 March handover with the builder.', where: 'Next steps', source: 'Site message, 12 Jan', quote: 'We can hand over on 6 March if the lift passes.' }
const COST: VersionCheck = { says: 'The two files give different totals for the lobby.', where: 'Costs', source: 'Budget.xlsx, row 14', quote: '' }
const OWNER: VersionCheck = { says: 'No source says who pays for the move.', where: '', source: 'Not in the attached files', quote: '' }
const EIGHT = [DATE, COST, OWNER, ...['the parking count', 'the tenant list', 'the insurance date', 'the cleaning contract', 'the opening hours'].map((what): VersionCheck => ({ says: `Check ${what} before sending.`, where: 'Appendix', source: 'Site notes', quote: '' }))]
const VIETNAMESE: VersionCheck[] = [
  { says: 'Xác nhận lại ngày bàn giao toà nhà phía bắc với đơn vị thi công, vì biên bản họp và thư của ban quản lý ghi hai ngày khác nhau.', where: 'Các bước tiếp theo và người chịu trách nhiệm', source: 'Biên bản họp ban quản lý toà nhà Harbor Point ngày 12 tháng 1', quote: 'Chúng tôi có thể bàn giao vào ngày 6 tháng 3 nếu thang máy được nghiệm thu đúng hạn và giấy chứng nhận được cấp trước cuối tháng 2.' },
  { says: 'Tệp nguồn có tên rất dài và không có dấu cách.', where: '', source: 'BienBanNghiemThuThangMayToaNhaPhiaBacHarborPointBanCuoiCungDaKy2026.pdf', quote: '' },
]

type Reply = (proposal: ProposedIssue, decision: string) => ReturnType<Parameters<typeof serve>[0][string]>
let asked: string[] = []
const NEW_ISSUE = 'MKT-900'
const DECISIONS: Record<string, ProposalDecision | null> = { accept: { kind: 'accepted', issue: NEW_ISSUE }, decline: { kind: 'declined' }, reopen: null }
const answers: Reply = (proposal, decision) => ({ body: { proposal: { ...proposal, decision: DECISIONS[decision] ?? null } } })

function result(checks: VersionChecks | null, title = MEMO, body = TEXT, { proposals = null, answer = answers, access, untold = false }: { proposals?: ProposedIssue[] | null; answer?: Reply; access?: Doc['access']; untold?: boolean } = {}) {
  return page('/work/story-checks', {
    setup: () => update(s => {
      const run = 'run-checks', id = `doc-${run}`
      const say = (type: 'prompt' | 'response', at: string, text: string): SessionActivity => ({ id: `${run}-${type}`, runId: run, at, type, body: text })
      return {
        ...(untold && { workspace: { ...s.workspace, isShared: true, role: 'Member' as const } }),
        documents: [{ id, title, body, team: 'mkt', visibility: 'Advisory', draft: false, issue: null, owner: null, pinned: false, project: null, createdBy: 'legan', updatedAt: ago(untold ? 0 : 1), updatedBy: untold ? s.session.me : 'legan', ...(access && { access, visibility: 'Workspace' }) } as Doc, ...s.documents],
        documentVersions: [{ id: `ver_${id}_1`, document: id, kind: 'document', n: 1, rev: 1, by: 'legan', run: untold ? null : run, reason: 'agent', applied: true, title, bytes: 900, restoredFrom: null, at: ago(1), checks, proposals } as DocumentVersion, ...(s.documentVersions ?? [])],
        agentSessions: [{
          id: 'story-checks', issue: null, document: id, documents: [id], project: null, title, creator: s.session.me, createdAt: ago(4), seenAt: ago(1), agent: 'claude', sessionId: null, plan: null, folder: 'work-checks',
          activities: [say('prompt', ago(4), 'Write a memo on the handover for the board.'), say('response', ago(1), 'The memo is ready.')],
          runs: [{ id: run, state: 'done', startedAt: ago(4), endedAt: ago(1), agent: 'claude', model: 'sonnet' }],
        } satisfies AgentSession, ...s.agentSessions],
      }
    }),
    beforeEach: () => {
      localStorage.removeItem('legan.split.work-session')
      asked = []
      if (!proposals) return
      const served = serve(Object.fromEntries(proposals.map(proposal => [`/documents/doc-run-checks/versions/1/proposals/${proposal.id}`, (sent: unknown) => {
        const { decision, person } = sent as { decision: string; person: string }
        asked.push(`${proposal.id} ${decision} ${person}`)
        return answer(proposal, decision)
      }])))
      return served.restore
    },
  })
}

const ran = (...entries: VersionCheck[]): VersionChecks => ({ ran: true, entries })
const cardIn = async (root: HTMLElement, title = MEMO) => within(root).findByRole('article', { name: new RegExp(`^${title}`) })
const points = (card: HTMLElement) => [...card.querySelectorAll('.ses-checks > ul > li')]

export const ThreeChecks: Story = {
  ...result(ran(DATE, COST, OWNER)),
  name: 'Result lists what to check, and shows the source text on request',
  play: async ({ canvasElement }) => {
    const card = await cardIn(canvasElement), c = within(card)
    await expect(c.getByRole('heading', { name: 'Check before sending' })).toBeVisible()
    await expect(points(card)).toHaveLength(3)
    await expect(c.queryByRole('button', { name: /^Show/ })).toBeNull()
    await expect(c.getByText('Not in the attached files')).toBeVisible()
    await expect(c.getByRole('button', { name: `Download ${MEMO}` })).toBeVisible()
    await expect(c.queryByRole('button', { name: /^Export/ })).toBeNull()
    const source = c.getByRole('button', { name: 'Next steps: Site message, 12 Jan' })
    await userEvent.click(source)
    await expect(c.getByText(`“${DATE.quote}”`)).toBeVisible()
    await expect(source).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(source)
    await expect(c.queryByText(`“${DATE.quote}”`)).toBeNull()
    await fireEvent.click(c.getByText(OWNER.says))
    await expect(card).not.toHaveAttribute('aria-current')
  },
}

export const OneCheck: Story = {
  ...result(ran(COST)),
  name: 'Result with one point to check',
  play: async ({ canvasElement }) => {
    await expect(points(await cardIn(canvasElement))).toHaveLength(1)
  },
}

export const EightChecks: Story = {
  ...result(ran(...EIGHT)),
  name: 'Result shows three of eight points, then all of them',
  play: async ({ canvasElement }) => {
    const card = await cardIn(canvasElement), c = within(card)
    await expect(points(card)).toHaveLength(3)
    await userEvent.click(c.getByRole('button', { name: 'Show all 8' }))
    await expect(points(card)).toHaveLength(8)
    await userEvent.click(c.getByRole('button', { name: 'Show fewer' }))
    await expect(points(card)).toHaveLength(3)
  },
}

export const NothingToFlag: Story = {
  ...result(ran()),
  name: 'Result says when the check found nothing',
  play: async ({ canvasElement }) => {
    const card = await cardIn(canvasElement)
    await expect(within(card).getByText('The check found nothing to flag.')).toBeVisible()
    await expect(points(card)).toHaveLength(0)
  },
}

export const DidNotRun: Story = {
  ...result({ ran: false }),
  name: 'Result says when the check did not run',
  play: async ({ canvasElement }) => {
    const c = within(await cardIn(canvasElement))
    await expect(c.getByText('The check didn’t run. Compare the file with your sources before sending.')).toBeVisible()
    await expect(c.queryByText('The check found nothing to flag.')).toBeNull()
  },
}

const TOO_LONG: VersionCheck = { says: 'The file is 2 pages long, not one. Shorten it before you send it, or ask Legan to.', where: '', source: 'Counted in the PDF that Legan makes', quote: '' }
export const TooLong: Story = {
  ...result(ran(TOO_LONG, DATE)),
  name: 'Result says first that a one-page file is longer',
  play: async ({ canvasElement }) => {
    const [first] = points(await cardIn(canvasElement))
    await expect(first).toHaveTextContent(TOO_LONG.says)
    await expect(first).toHaveTextContent(TOO_LONG.source)
  },
}

export const TooLongDidNotRun: Story = {
  ...result({ ran: false, entries: [TOO_LONG] }),
  name: 'Result says that a one-page file is longer when the check did not run',
  play: async ({ canvasElement }) => {
    const card = await cardIn(canvasElement)
    await expect(within(card).getByText('The check didn’t run. Compare the file with your sources before sending.')).toBeVisible()
    await expect(points(card)).toHaveLength(1)
  },
}

export const ExportOff: Story = {
  ...result(ran(DATE)),
  name: 'Result with points to check offers no download when export is off',
  play: async ({ canvasElement }) => {
    const card = await cardIn(canvasElement), c = within(card)
    await expect(c.getByRole('button', { name: `Download ${MEMO}` })).toBeVisible()
    update(s => ({ settings: { ...s.settings, features: { ...s.settings.features, documents: { ...s.settings.features?.documents, export: false } } } }))
    await waitFor(() => expect(c.queryByRole('button', { name: `Download ${MEMO}` })).toBeNull())
    await expect(points(card)).toHaveLength(1)
  },
}

export const NoList: Story = {
  ...result(null),
  name: 'Result of ordinary work has no check list',
  play: async ({ canvasElement }) => {
    const c = within(await cardIn(canvasElement))
    await expect(c.queryByRole('heading', { name: 'Check before sending' })).toBeNull()
    await expect(c.getByRole('button', { name: `Export ${MEMO}` })).toBeVisible()
  },
}

const VI_TITLE = 'Bản ghi nhớ bàn giao toà nhà Harbor Point'
export const LongVietnamese: Story = {
  ...result(ran(...VIETNAMESE), VI_TITLE, [block('p', 'v1', 'Toà nhà phía bắc có thể mở cửa vào ngày 6 tháng 3.')]),
  name: 'Result with long Vietnamese points',
  play: async ({ canvasElement }) => {
    const c = within(await cardIn(canvasElement, VI_TITLE))
    await userEvent.click(c.getByRole('button', { name: /^Các bước tiếp theo/ }))
    await expect(c.getByText(/nghiệm thu đúng hạn/)).toBeVisible()
  },
}

export const Dark: Story = { ...result(ran(DATE, COST, OWNER)), name: 'Result with points to check, dark', globals: { theme: 'dark' } }

const narrow = (id: string, title: string, name: string): Story => ({
  ...inFrame(id, 320, 'Result checks at 320px'),
  name,
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, id, d => d.querySelector('.ses-checks'))
    const card = await waitFor(() => cardIn(doc.body, title))
    await expect(doc.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(320)
    const edge = card.getBoundingClientRect().right
    for (const el of card.querySelectorAll<HTMLElement>('.ses-checks *')) {
      if (win.getComputedStyle(el).display !== 'inline') await expect(el.getBoundingClientRect().right, el.textContent).toBeLessThanOrEqual(edge)
    }
  },
})
export const Phone: Story = narrow('pages-result-checks--eight-checks', MEMO, 'Result with points to check at 320px')
export const PhoneVietnamese: Story = narrow('pages-result-checks--long-vietnamese', VI_TITLE, 'Result with long Vietnamese points at 320px')

export const Keyboard: Story = {
  ...result(ran(...EIGHT)),
  name: 'Result points work with the keyboard',
  play: async ({ canvasElement }) => {
    const card = await cardIn(canvasElement), c = within(card)
    c.getByRole('button', { name: `Download ${MEMO}` }).focus()
    const source = c.getByRole('button', { name: 'Next steps: Site message, 12 Jan' })
    for (let step = 0; step < 4 && document.activeElement !== source; step++) await userEvent.tab()
    await expect(source).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(c.getByText(`“${DATE.quote}”`)).toBeVisible()
    await userEvent.tab()
    await expect(c.getByRole('button', { name: 'Show all 8' })).toHaveFocus()
    await userEvent.keyboard(' ')
    await expect(points(card)).toHaveLength(8)
    await expect(c.getByRole('button', { name: 'Show fewer' })).toHaveFocus()
  },
}

const fill = (text: string, most: number) => `${`${text} `.repeat(Math.ceil(most / text.length)).slice(0, most - 1).trimEnd()}…`
const WORST_TITLE = 'Công văn đề nghị Sở Kế hoạch và Đầu tư gia hạn giấy chứng nhận đăng ký doanh nghiệp, kèm biên bản họp Hội đồng thành viên và phương án điều chỉnh vốn điều lệ cho cả ba chi nhánh ở Đà Nẵng, Cần Thơ, Huế'
const WORST: VersionCheck[] = [
  { says: fill('Doanh thu quý 3 ghi -1.284.567.890.123 ₫ ở bảng tổng hợp nhưng +9.999.999.999.999,99 ₫ trong phụ lục.', 500), where: fill('Phụ lục số 12, bảng đối chiếu công nợ', 100), source: fill('BienBanNghiemThuThangMayToaNhaPhiaBacHarborPointBanCuoiCungDaKy2026.xlsx', 300), quote: fill('Ữ Ậ Ễ Ộ Ỡ: số liệu chưa kiểm toán, đề nghị xem lại trước khi ký.', 600) },
  { says: 'Ữ', where: 'Ổ', source: 'A', quote: '👩🏽‍💻' },
  { says: 'https://example.com/workspaces/acme/projects/q3-launch/docs/9f8e7d6c5b4a?tab=comments&filter=unresolved', where: '', source: '👩🏽‍💻📎🇻🇳', quote: '<b>"&amp;"</b>' },
  ...Array.from({ length: 27 }, (_, i): VersionCheck => ({ says: `Kiểm tra mục ${i + 4}.`, where: '', source: 'Biên bản', quote: '' })),
]
const WORST_BODY = [block('h1', 'w1', WORST_TITLE), block('p', 'w2', 'BienBanNghiemThuThangMayToaNhaPhiaBacHarborPointBanCuoiCungDaKyVaDongDauGuiKhachHang20261224v12.docx'), block('li', 'w3', 'J'), block('li', 'w4', '👩🏽‍💻 Ữ Ậ Ễ')]

export const Worst: Story = {
  ...result(ran(...WORST), WORST_TITLE, WORST_BODY),
  name: 'Result with the longest and shortest points',
  play: async ({ canvasElement }) => {
    const card = await cardIn(canvasElement, WORST_TITLE), c = within(card)
    for (const source of c.getAllByRole('button', { expanded: false }).filter(one => one.classList.contains('ses-source'))) await userEvent.click(source)
    await userEvent.click(c.getByRole('button', { name: 'Show all 30' }))
    await expect(points(card)).toHaveLength(30)
  },
}
export const PhoneWorst: Story = narrow('pages-result-checks--worst', WORST_TITLE.slice(0, 40), 'Result with the longest points at 320px')
export const OneLetter: Story = {
  ...result(ran(WORST[1]!), 'J', [block('p', 'j1', 'J')]),
  name: 'Result with a one-letter title',
  play: async ({ canvasElement }) => {
    await expect(points(await cardIn(canvasElement, 'J'))).toHaveLength(1)
  },
}

const RECORD = 'North building opens on 6 March'
const propose = (id: string, title: string, more: Partial<ProposedIssue> = {}): ProposedIssue => ({ id, title, description: '', owner: '', date: '', decision: null, ...more })
const CALL = propose('p1', 'Call the builder about the lift', { description: 'Ask when the lift certificate arrives and whether 6 March still holds.', owner: 'Linh', date: '20 January' })
const SIGNS = propose('p2', 'Order the signs for the north entrance', { owner: 'Mai' })
const PARKING = propose('p3', 'Find out who answers the parking question', { description: 'The notes ask about parking and name nobody.' })
const THREE = [CALL, SIGNS, PARKING]
const recorded = (proposals: ProposedIssue[], more: { answer?: Reply; access?: Doc['access'] } = {}) => result(ran(OWNER), RECORD, TEXT, { proposals, ...more })
const proposalsIn = (card: HTMLElement) => [...card.querySelectorAll('.ses-proposals > ul > li')]
const recordCard = async (root: HTMLElement) => {
  const card = await cardIn(root, RECORD)
  return { card, c: within(card) }
}

export const ThreeProposals: Story = {
  ...recorded(THREE),
  name: 'Result proposes three issues: one is accepted, one declined and brought back',
  play: async ({ canvasElement }) => {
    const { card, c } = await recordCard(canvasElement)
    await expect(c.getByRole('heading', { name: 'Proposed issues' })).toBeVisible()
    await expect(proposalsIn(card)).toHaveLength(3)
    await expect(c.getByText('Owner: Linh')).toBeVisible()
    await expect(c.getAllByText('No date named')).toHaveLength(2)
    await fireEvent.click(c.getByText(CALL.description))
    await expect(card, 'a press on a proposal does not open the document').not.toHaveAttribute('aria-current')

    await userEvent.click(c.getByRole('button', { name: `Decline: ${SIGNS.title}` }))
    await waitFor(() => expect(proposalsIn(card)).toHaveLength(2))
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(proposalsIn(card)).toHaveLength(3))

    await userEvent.click(c.getByRole('button', { name: `Accept: ${CALL.title}` }))
    await expect(await c.findByText(`Accepted as ${NEW_ISSUE}`)).toBeVisible()
    await expect(c.queryByRole('button', { name: `Accept: ${CALL.title}` })).toBeNull()
    update(s => ({ issues: [{ ...s.issues[0]!, id: NEW_ISSUE, title: CALL.title }, ...s.issues] }))
    await expect(await c.findByRole('link', { name: `Open ${NEW_ISSUE}` })).toBeVisible()
    await expect(asked).toEqual(['p2 decline mv', 'p2 reopen mv', 'p1 accept mv'])
  },
}

export const ProposalsAnswered: Story = {
  ...recorded([{ ...CALL, decision: { kind: 'accepted', issue: NEW_ISSUE } }, { ...SIGNS, decision: { kind: 'declined' } }]),
  name: 'Result after a reload keeps the accepted issue and leaves the declined one out',
  play: async ({ canvasElement }) => {
    const { card, c } = await recordCard(canvasElement)
    await expect(proposalsIn(card)).toHaveLength(1)
    await expect(c.getByText(`Accepted as ${NEW_ISSUE}`)).toBeVisible()
    await expect(c.queryByRole('button', { name: /^(Accept|Decline):/ })).toBeNull()
  },
}

export const AllDeclined: Story = {
  ...recorded([{ ...CALL, decision: { kind: 'declined' } }]),
  name: 'Result whose proposals were all declined shows none',
  play: async ({ canvasElement }) => {
    const { c } = await recordCard(canvasElement)
    await expect(c.queryByRole('heading', { name: 'Proposed issues' })).toBeNull()
  },
}

export const AcceptedIsMine: Story = {
  ...page('/issues?tab=created', {
    setup: () => update(s => ({
      issues: [{ ...s.issues[0]!, id: NEW_ISSUE, title: CALL.title, status: 'todo', creator: s.session.me, assignee: null }, ...s.issues],
      activity: { ...s.activity, [NEW_ISSUE]: [{ id: 'act-proposal-story', kind: 'event', who: s.session.me, text: 'created the issue from a proposal in MKT-1', at: ago(1), attach: [] }] },
    })),
  }),
  name: 'An accepted issue is under Created, and its activity names the person who accepted it',
  play: async ({ canvasElement }) => {
    await expect((await within(canvasElement).findAllByText(CALL.title))[0]).toBeVisible()
    navigate(`/issue/${NEW_ISSUE}`)
    const line = await waitFor(() => {
      const found = [...canvasElement.querySelectorAll('li')].find(item => item.textContent.includes('created the issue from a proposal in MKT-1'))
      if (!found) throw new Error('The activity line is not shown yet.')
      return found
    })
    const { people, session } = getState()
    await expect(within(line).getByText(people.find(person => person.id === session.me)!.name)).toBeVisible()
  },
}

const REFUSED = 'The issue these notes belong to was deleted. Create the new issue yourself.'
export const ProposalRefused: Story = {
  ...recorded(THREE, { answer: () => ({ status: 409, body: { error: { code: 'source_gone', message: REFUSED } } }) }),
  name: 'Result says beside the proposal why it could not be accepted',
  play: async ({ canvasElement }) => {
    const { card, c } = await recordCard(canvasElement)
    await userEvent.click(c.getByRole('button', { name: `Accept: ${SIGNS.title}` }))
    await expect(await within(proposalsIn(card)[1] as HTMLElement).findByRole('alert')).toHaveTextContent(REFUSED)
    await expect(c.getByRole('button', { name: `Accept: ${SIGNS.title}` })).toBeEnabled()
  },
}

export const ProposalRefusedWithoutWords: Story = {
  ...recorded(THREE, { answer: () => ({ status: 429, body: {} }) }),
  name: 'Result says in plain words why a proposal was refused, after a try',
  play: async ({ canvasElement }) => {
    const { card, c } = await recordCard(canvasElement)
    await userEvent.click(c.getByRole('button', { name: `Accept: ${SIGNS.title}` }))
    await expect(await within(proposalsIn(card)[1] as HTMLElement).findByRole('alert')).toHaveTextContent('Too many tries right now. Wait a minute, then try again.')
    await expect(c.getByRole('button', { name: `Accept: ${SIGNS.title}` })).toBeEnabled()
  },
}

export const ProposalsViewOnly: Story = {
  ...recorded(THREE, { access: [] }),
  name: 'Result shows its proposals without buttons to someone who cannot edit the document',
  play: async ({ canvasElement }) => {
    const { card, c } = await recordCard(canvasElement)
    await expect(proposalsIn(card)).toHaveLength(3)
    await expect(c.queryByRole('button', { name: /^(Accept|Decline):/ })).toBeNull()
  },
}

export const ProposalsKeyboard: Story = {
  ...recorded(THREE),
  name: 'Result proposals work with the keyboard',
  play: async ({ canvasElement }) => {
    const { c } = await recordCard(canvasElement)
    c.getByRole('button', { name: `Accept: ${CALL.title}` }).focus()
    await userEvent.tab()
    await expect(c.getByRole('button', { name: `Decline: ${CALL.title}` })).toHaveFocus()
    await userEvent.tab()
    await expect(c.getByRole('button', { name: `Accept: ${SIGNS.title}` })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(await c.findByText(`Accepted as ${NEW_ISSUE}`)).toBeVisible()
    await waitFor(() => expect(c.getByRole('region', { name: 'Proposed issues' })).toHaveFocus())
    await userEvent.tab()
    await expect(c.getByRole('button', { name: `Accept: ${CALL.title}` })).toHaveFocus()
  },
}

export const ProposalsDark: Story = { ...recorded(THREE), name: 'Result with three proposed issues, dark', globals: { theme: 'dark' } }
const VI_RECORD = 'Biên bản họp về ngày bàn giao toà nhà phía bắc và các việc còn lại của ban quản lý'
const TEN = [
  propose('p1', 'Gọi cho đơn vị thi công để xác nhận lại ngày nghiệm thu thang máy và ngày cấp giấy chứng nhận', { description: 'Hỏi xem giấy chứng nhận có kịp trước ngày bàn giao hay không.', owner: 'Giám đốc tài chính và ban quản lý toà nhà phía bắc', date: 'tuần thứ hai của tháng 3' }),
  propose('p2', 'BienBanNghiemThuThangMayToaNhaPhiaBacBanCuoiCungDaKy2026', { owner: 'Mai' }),
  CALL, SIGNS, PARKING,
  ...['Update the tenant list', 'Renew the cleaning contract', 'Check the insurance date', 'Publish the opening hours', 'Book the next site meeting'].map((title, i) => propose(`p${i + 6}`, title)),
].map((proposal, i) => ({ ...proposal, id: `p${i + 1}` }))
export const TenProposals: Story = {
  ...result(ran(OWNER), VI_RECORD, TEXT, { proposals: TEN }),
  name: 'Result with ten proposed issues and long Vietnamese titles',
  play: async ({ canvasElement }) => {
    await expect(proposalsIn(await cardIn(canvasElement, VI_RECORD))).toHaveLength(10)
  },
}
export const ProposalsPhone: Story = {
  ...inFrame('pages-result-checks--ten-proposals', 320, 'Proposed issues at 320px'),
  name: 'Result with ten proposed issues at 320px',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-result-checks--ten-proposals', d => d.querySelector('.ses-proposals'))
    const card = await waitFor(() => cardIn(doc.body, VI_RECORD))
    await expect(doc.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(320)
    await expect(proposalsIn(card)).toHaveLength(10)
    await expect(within(card).getAllByRole('button', { name: /^(Accept|Decline):/ })).toHaveLength(20)
    const edge = card.getBoundingClientRect().right
    for (const el of card.querySelectorAll<HTMLElement>('.ses-proposals *')) {
      if (win.getComputedStyle(el).display !== 'inline') await expect(el.getBoundingClientRect().right, el.textContent).toBeLessThanOrEqual(edge)
      await expect(el.scrollWidth, `${el.textContent} is not cut`).toBeLessThanOrEqual(Math.max(el.clientWidth, Math.ceil(el.getBoundingClientRect().width)))
    }
  },
}

export const UntoldRun: Story = {
  ...result(null, MEMO, TEXT, { untold: true }),
  name: 'Result beside others without its run, its checks or its proposed issues',
  play: async ({ canvasElement }) => {
    const card = await cardIn(canvasElement, MEMO)
    await expect(within(card).getByText('Document')).toBeVisible()
    await expect(within(card).queryByText(/Linked|Created|check|proposed/i)).toBeNull()
  },
}
