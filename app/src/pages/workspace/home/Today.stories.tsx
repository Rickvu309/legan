import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession, Need, NeedReason } from '../../../../../shared/index.ts'
import { patch, update } from '../../../lib/store.ts'
import { inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { REST_MS } from './asking.ts'
import { standIn } from './useNeeds.ts'

const meta = {
  title: 'Pages/Home today',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const back = (hours: number): string => new Date(Date.now() - hours * 3_600_000).toISOString()
const day = (days: number): string => {
  const now = new Date()
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() - days)).toISOString().slice(0, 10)
}

const need = (reason: NeedReason, id: string, since: string, title: string, step: string, more: Partial<Need> = {}): Need => ({
  id: `${reason}:${id}`, since, reason, product: 'office', title, key: null, project: null, path: `/workbench/${id}`, step, count: 1, issue: null, session: null, run: null, ...more,
})
const about = (key: string, project: string | null = null): Partial<Need> => ({ key, issue: key, project, path: `/issue/${key}` })
const due = (key: string, days: number, title: string, project: string | null = null): Need => need('due', `${key}:${day(days)}`, `${day(days)}T00:00:00.000Z`, title, 'Finish it or move the date', about(key, project))
const built = (path: string, more: Partial<Need> = {}): Partial<Need> => ({ product: 'factory', path, project: 'onboarding', ...more })

const FROM_A_STRANGER = '<b>Free</b> [money](https://example.com) &amp; more'

const WAITING = [
  need('waiting', 'a', back(0.4), 'Clean up the client mailing list', 'Answer Legan', about('ADV-84', 'q1-launch')),
  need('waiting', 'b', back(3), FROM_A_STRANGER, 'Wake up its computer'),
  need('waiting', 'c', back(5), '3 test cases are ready to test again', 'Test again', built('/factory/onboarding/tests/runs', { count: 3 })),
]
const FINISHED = [need('finished', 'd', back(1), 'Send the meeting summary', 'Check the result', about('CL-16', 'onboarding')), need('finished', 'e', back(7), 'What changed in the fee schedule', 'Check the result')]
const FAILED = [need('failed', 'f', back(2), 'Prepare the tax briefing slides', 'Start it again', about('ADV-85')), need('failed', 'g', back(20), 'Sign in with a link', 'Look at 2 failed tests', built('/test-run/TR-4', { key: 'TR-4' }))]
const DUE = [due('ADV-84', 0, 'Clean up the client mailing list'), due('FIN-32', 0, 'Follow up on invoice 1042', 'invoices'), due('OPS-8', 1, 'Book the room for the client workshop')]
const WORKING = need('working', 'h', back(0.1), 'Review the share purchase agreement', 'Working', about('CL-17'))
const ALL = [...WAITING, ...FINISHED, ...FAILED, ...DUE, WORKING]

const OLD = Array.from({ length: 57 }, (_, i) => need('finished', `old-${i}`, back(20 + i * 30), `Old result ${i + 1}`, 'Check the result', { session: `old-${i}` }))
const chatOf = ({ session, title, since }: Need): AgentSession => ({ id: session!, issue: null, document: null, project: null, title, agent: 'claude', createdAt: since, activities: [], runs: [], plan: null, sessionId: null })

const VIETNAMESE = [
  need('waiting', 'v1', back(1), 'Soạn thư trả lời khách hàng về việc điều chỉnh tiến độ bàn giao mặt bằng và phương án thanh toán bổ sung cho giai đoạn hai của dự án cải tạo văn phòng', 'Get the agent ready on a computer', about('CL-41', 'q1-launch')),
  need('finished', 'v2', back(9), 'Bien_ban_hop_dieu_chinh_ke_hoach_dao_tao_noi_bo_quy_1_nam_2027_ban_cuoi_cung_da_duyet.docx', 'Check the result'),
  need('failed', 'v3', back(30), 'Chuyển biên bản họp thành danh sách công việc có người phụ trách và ngày hoàn thành', 'See what went wrong', about('CL-43', 'onboarding')),
  due('CL-41', 0, 'Soạn thư trả lời khách hàng'),
  due('CL-44', 26, 'Gửi bản đề xuất chương trình đào tạo kỹ năng viết cho nhóm chăm sóc khách hàng', 'onboarding'),
]

type Read = typeof standIn.read
const home = (read: Read, setup?: () => void) => page('/workspace', {
  setup,
  beforeEach: () => {
    const before = standIn.read
    standIn.read = read
    return () => { standIn.read = before }
  },
})
const gives = (rows: readonly Need[]): Read => async () => rows

const today = async (canvasElement: HTMLElement) => {
  const section = await within(canvasElement).findByRole('region', { name: 'Today' })
  return { section, t: within(section) }
}
const pathOf = (link: HTMLElement) => link.getAttribute('href')?.replace(/^#/, '')

export const HomeToday: Story = {
  ...home(gives(ALL)), name: 'Home, today with all four groups',
  play: async ({ canvasElement }) => {
    const { section, t } = await today(canvasElement)
    await t.findByRole('group', { name: 'Waiting for you 5' })
    await expect(t.getAllByRole('group')).toEqual(['Waiting for you 5', 'To check 2', 'Failed 2', 'Due 2'].map(name => t.getByRole('group', { name })))
    await expect(section).not.toHaveTextContent('Review the share purchase agreement')
    const first = t.getByRole('link', { name: /Clean up the client mailing list/ })
    await expect(first).toHaveTextContent(/ADV-84 Tax alert.*Answer Legan.*Due today/)
    await expect(t.getAllByRole('link').map(pathOf)).toEqual(['/issue/ADV-84', '/workbench/b', '/factory/onboarding/tests/runs', '/issue/CL-16', '/workbench/e', '/issue/ADV-85', '/test-run/TR-4', '/issue/FIN-32', '/issue/OPS-8'])
    await expect(t.getByRole('link', { name: /Book the room/ })).toHaveTextContent('Due yesterday')
    await expect(t.getByText(FROM_A_STRANGER)).toBeVisible()
  },
}

export const HomeTodayDark: Story = { ...HomeToday, name: 'Home, today with all four groups, dark', globals: { theme: 'dark' } }

export const HomeTodayOneGroup: Story = {
  ...home(gives([FINISHED[0]!, WORKING])), name: 'Home, today with one group',
  play: async ({ canvasElement }) => {
    const { t } = await today(canvasElement)
    await t.findByRole('group', { name: 'To check 1' })
    await expect(t.getAllByRole('group')).toHaveLength(1)
    await expect(t.queryByRole('button', { name: 'Mark all as checked' })).toBeNull()
  },
}

export const HomeTodayNothing: Story = {
  ...home(gives([WORKING])), name: 'Home, nothing needs you today',
  play: async ({ canvasElement }) => {
    const { t } = await today(canvasElement)
    await expect(await t.findByText('Nothing needs you right now')).toBeVisible()
    await expect(t.queryAllByRole('group')).toHaveLength(0)
  },
}

export const HomeTodayLoading: Story = {
  ...home(() => new Promise(() => {})), name: 'Home, today loads',
  play: async ({ canvasElement }) => {
    const { t } = await today(canvasElement)
    await expect(t.getByRole('status', { name: 'Loading what needs you' })).toBeVisible()
  },
}

const AFTER_REST = { timeout: REST_MS * 5 }
const failsFirst = fn<Read>()
export const HomeTodayError: Story = {
  ...home(failsFirst, () => { failsFirst.mockReset().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(ALL).mockRejectedValue(new Error('offline')) }), name: 'Home, today could not load',
  play: async ({ canvasElement }) => {
    const { t } = await today(canvasElement)
    await expect(await t.findByRole('alert')).toHaveTextContent('Couldn’t load what needs you')
    await userEvent.click(t.getByRole('button', { name: 'Try again' }))
    await t.findByRole('group', { name: 'Waiting for you 5' })
    const reads = failsFirst.mock.calls.length
    window.dispatchEvent(new Event('focus'))
    await waitFor(() => expect(failsFirst.mock.calls.length).toBeGreaterThan(reads), AFTER_REST)
    await new Promise(resolve => setTimeout(resolve, 50))
    await expect(t.queryByRole('alert')).toBeNull()
    await expect(t.getByRole('group', { name: 'Waiting for you 5' })).toBeVisible()
  },
}
export const HomeTodayErrorStill: Story = { ...home(async () => { throw new Error('offline') }), name: 'Home, today could not load, still' }

const answers = fn<Read>()
export const HomeTodayAsksAgain: Story = {
  ...home(answers, () => { answers.mockReset().mockResolvedValue(ALL) }), name: 'Home, today asks again when something changes',
  play: async ({ canvasElement }) => {
    const { t } = await today(canvasElement)
    await t.findByRole('group', { name: 'Due 2' })
    const reads = answers.mock.calls.length
    update({})
    await new Promise(resolve => setTimeout(resolve, REST_MS + 100))
    await expect(answers).toHaveBeenCalledTimes(reads)
    answers.mockResolvedValue([DUE[2]!])
    patch('issues', 'ADV-84', { title: 'Renamed' })
    await t.findByRole('group', { name: 'Due 1' }, AFTER_REST)
    answers.mockResolvedValue([])
    window.dispatchEvent(new Event('focus'))
    await expect(await t.findByText('Nothing needs you right now', {}, AFTER_REST)).toBeVisible()
  },
}

export const HomeTodayManyRows: Story = {
  ...home(gives([...WAITING, ...OLD, ...FAILED]), () => update(s => ({ agentSessions: [...OLD.map(chatOf), ...s.agentSessions] }))), name: 'Home, today with many old results',
  play: async ({ canvasElement }) => {
    const { t } = await today(canvasElement)
    const group = await t.findByRole('group', { name: 'To check 57' })
    const g = within(group)
    await expect(g.getAllByRole('link')).toHaveLength(3)
    await userEvent.click(g.getByRole('button', { name: 'Show 20 more of 54' }))
    await expect(g.getAllByRole('link')).toHaveLength(23)
    await userEvent.click(g.getByRole('button', { name: 'Show fewer' }))
    await expect(g.getAllByRole('link')).toHaveLength(3)
    await userEvent.click(g.getByRole('button', { name: 'Mark all as checked' }))
    await waitFor(() => expect(t.queryByRole('group', { name: /To check/ })).toBeNull())
    await expect(t.getByRole('button', { name: 'Today' })).toHaveFocus()
    await screen.findByText('57 marked as checked')
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await t.findByRole('group', { name: 'To check 57' })
  },
}

export const HomeTodayKeyboard: Story = {
  ...home(gives([FINISHED[1]!])), name: 'Home, today by keyboard',
  play: async ({ canvasElement }) => {
    const { t } = await today(canvasElement)
    const link = await t.findByRole('link', { name: /What changed in the fee schedule/ })
    t.getByRole('button', { name: 'Today' }).focus()
    await userEvent.tab()
    await expect(link).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(location.hash).toBe('#/workbench/e'))
  },
}

export const HomeTodayVietnamese: Story = { ...home(gives(VIETNAMESE)), name: 'Home, today in Vietnamese' }
export const HomeTodayVietnameseDark: Story = { ...HomeTodayVietnamese, name: 'Home, today in Vietnamese, dark', globals: { theme: 'dark' } }

export const HomeTodayNarrow: Story = {
  ...inFrame('pages--home-today-vietnamese', 320, 'Home at 320px'), name: 'Home, today at 320px',
  play: async ({ canvasElement }) => {
    const frame = await within(canvasElement).findByTitle<HTMLIFrameElement>('Home at 320px')
    const links = await waitFor(() => {
      const found = [...frame.contentDocument!.querySelectorAll<HTMLElement>('.home-needs a')]
      expect(found).toHaveLength(4)
      return found
    }, { timeout: 20_000 })
    const page = frame.contentDocument!.documentElement
    await expect(page.scrollWidth).toBeLessThanOrEqual(page.clientWidth)
    for (const link of links) {
      await expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
      await expect(link.scrollWidth).toBeLessThanOrEqual(link.clientWidth)
      const title = link.querySelector('strong')!
      await expect(title.getBoundingClientRect().height - parseFloat(getComputedStyle(title).paddingTop)).toBeLessThanOrEqual(parseFloat(getComputedStyle(title).lineHeight) * 2 + 1)
    }
  },
}

const LONGEST = 'Soạn công văn đề nghị Sở Kế hoạch và Đầu tư gia hạn giấy chứng nhận đăng ký doanh nghiệp, kèm biên bản họp Hội đồng thành viên và phương án điều chỉnh vốn điều lệ cho cả ba chi nhánh ở Đà Nẵng, Cần Thơ, Huế'
const NO_BREAK = 'BienBanNghiemThuThangMayToaNhaPhiaBacHarborPointBanCuoiCungDaKyVaDongDauGuiKhachHang20261224v12.docx'
const LONG_PROJECT = 'Cải tạo văn phòng và chuyển toàn bộ hồ sơ khách hàng sang hệ thống lưu trữ mới, giai đoạn 2'
const WORST = [
  need('waiting', 'w1', back(-2), LONGEST, 'Get the agent ready on a computer', about('ADV-84', 'worst')),
  need('waiting', 'w2', back(24 * 365 * 4), NO_BREAK, 'Sign in to its AI account again', about('ADVISORY-104233', 'worst')),
  need('waiting', 'w3', back(24 * 45), '👩🏽‍💻 Ữ', 'Answer Legan'),
  need('waiting', 'w4', back(5), '9999 test cases are ready to test again', 'Test again', built('/factory/onboarding/tests/runs', { count: 9999 })),
  due('ADV-84', 400, LONGEST, 'worst'),
  due('J-1', 9000, 'J'),
]
const THOUSANDS = Array.from({ length: 9999 }, (_, i) => need('finished', `many-${i}`, back(1 + i), i % 3 ? `Kết quả ${i + 1}` : `${LONGEST} ${i + 1}`, 'Check the result', { session: `many-${i}` }))
const longProject = () => update(s => ({ projects: [{ ...s.projects[0]!, id: 'worst', name: LONG_PROJECT }, ...s.projects] }))

const rows = (section: HTMLElement) => [...section.querySelectorAll<HTMLElement>('.home-needs a, .home-need-head')]
const staysInside = async (section: HTMLElement) => {
  await expect(rows(section).length).toBeGreaterThan(3)
  for (const row of rows(section)) for (const el of row.querySelectorAll<HTMLElement>('*')) {
    const box = el.getBoundingClientRect(), edge = row.getBoundingClientRect()
    if (box.width) await expect(box.right, el.textContent).toBeLessThanOrEqual(edge.right + 0.5)
  }
}

export const HomeTodayWorst: Story = {
  ...home(gives(WORST), longProject), name: 'Home, today with the longest and shortest names',
  play: async ({ canvasElement }) => {
    const { section, t } = await today(canvasElement)
    await t.findByRole('group', { name: /^Waiting for you/ })
    await staysInside(section)
    const [long] = t.getAllByRole('link', { name: new RegExp(LONGEST.slice(0, 40)) })
    t.getByRole('button', { name: 'Today' }).focus()
    await userEvent.tab()
    await expect(long).toHaveFocus()
    t.getByRole('link', { name: /Answer Legan/ }).focus()
    await new Promise(resolve => setTimeout(resolve, 100))
    await expect(screen.queryByRole('tooltip'), 'a title shown whole has no tooltip').toBeNull()
    t.getByRole('button', { name: 'Today' }).focus()
    await userEvent.tab()
    await expect(await screen.findByRole('tooltip')).toHaveTextContent(LONGEST)
    await expect(t.getByRole('group', { name: 'Waiting for you 10,002' })).toBeVisible()
  },
}
export const HomeTodayThousands: Story = {
  ...home(gives(THOUSANDS), () => update(s => ({ agentSessions: [...THOUSANDS.map(chatOf), ...s.agentSessions] }))), name: 'Home, today with 9,999 results',
  play: async ({ canvasElement }) => {
    const { t } = await today(canvasElement)
    const g = within(await t.findByRole('group', { name: 'To check 9,999' }))
    await expect(g.getByRole('button', { name: 'Show 20 more of 9,996' })).toBeVisible()
    await userEvent.click(g.getByRole('button', { name: 'Mark all as checked' }))
    await waitFor(() => expect(t.queryByRole('group', { name: /To check/ })).toBeNull())
    await screen.findByText('9,999 marked as checked')
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await t.findByRole('group', { name: 'To check 9,999' })
  },
}
export const HomeTodayWorstNarrow: Story = {
  ...inFrame('pages--home-today-worst', 320, 'Worst home at 320px'), name: 'Home, today with the longest names at 320px',
  play: async ({ canvasElement }) => {
    const frame = await within(canvasElement).findByTitle<HTMLIFrameElement>('Worst home at 320px')
    const doc = await waitFor(() => {
      const found = frame.contentDocument!
      expect(found.querySelectorAll('.home-needs a').length).toBeGreaterThan(3)
      return found
    }, { timeout: 20_000 })
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(320)
    await staysInside(doc.body)
    await expect(doc.querySelector('.home-need-count')).toHaveTextContent('10,002')
  },
}
