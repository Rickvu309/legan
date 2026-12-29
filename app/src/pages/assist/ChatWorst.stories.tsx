import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { Textarea } from '../../design-system/index.ts'
import type { AgentSession, ChatMessage, Doc, SessionActivity } from '../../../../shared/index.ts'
import { demoComputer } from '../../lib/agent/computer.ts'
import { update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { addServerDocuments } from '../workspace/documents/storySetups.ts'
import { ReplyPill } from './chat.tsx'
import { putBackFiles } from './keptUploads.ts'
import { newRun, patchRun } from './runs.ts'
import { WorkFiles } from './workFiles.tsx'

export default {
  title: 'Pages/Chat with long names',
  id: 'pages-chat-worst',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type File = Parameters<typeof WorkFiles>[0]['files'][number]

const LONG = 'BienBanNghiemThuThangMayToaNhaPhiaBacHarborPointBanCuoiCungDaKyVaDongDauGuiKhachHang20261224v12.docx'
const DECK_TITLE = 'Công văn đề nghị Sở Kế hoạch và Đầu tư gia hạn giấy chứng nhận đăng ký doanh nghiệp, kèm biên bản họp Hội đồng thành viên và phương án điều chỉnh vốn điều lệ cho cả ba chi nhánh ở Đà Nẵng, Cần Thơ, Huế'
const FILES = [
  { name: 'a.pdf', state: 'ready', text: 'failed' },
  { name: LONG, state: 'ready', text: 'unsupported' },
  { name: 'Ữ.pdf', state: 'ready', text: 'none' },
  { name: LONG, state: 'uploading', progress: 63 },
  { name: 'budget.xlsx', state: 'failed', error: 'Didn’t finish uploading. Attach it again.' },
  { name: 'agenda.pdf', state: 'ready', text: 'ok' },
].map((file, i) => ({ key: `file-${i}`, progress: 0, ...file })) as File[]

async function namesStay(row: HTMLElement) {
  await expect(row.scrollWidth, 'the files do not scroll sideways').toBeLessThanOrEqual(row.clientWidth)
  for (const chip of row.querySelectorAll<HTMLElement>('.reslink')) {
    const name = chip.querySelector<HTMLElement>('.reslink-title')!, note = chip.querySelector<HTMLElement>('.reslink-sub')
    const said = `${name.textContent} at ${row.clientWidth}px`
    if (name.textContent.length < 20) await expect(name.scrollWidth, `${said}: the name is whole`).toBeLessThanOrEqual(name.clientWidth)
    else await expect(name.clientWidth, `${said}: the start of the name is readable`).toBeGreaterThanOrEqual(100)
    if (!note) continue
    const free = chip.querySelector('.reslink-remove')!.getBoundingClientRect().left
    await expect(note.getBoundingClientRect().right, `${said}: the note stays clear of the button`).toBeLessThanOrEqual(free)
    await expect(note.scrollWidth, `${said}: the note is whole`).toBeLessThanOrEqual(note.clientWidth)
  }
}

export const FileNames: Story = {
  name: 'Attached files keep their names at every width',
  render: () => <>{[190, 230, 280, 340, 400, 460, 520, 600, 740].map(width => (
    <div key={width} style={{ width, margin: 16 }}><WorkFiles files={FILES} onRemove={() => {}} /></div>
  ))}</>,
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement).getAllByRole('group', { name: 'Attached files' })
    for (const row of rows) await namesStay(row)
    const wide = rows.at(-1)!.querySelectorAll('.reslink')
    await expect(wide[0]!.getBoundingClientRect().height, 'a note with room stays beside the name').toBe(wide[5]!.getBoundingClientRect().height)
  },
}

function TwoThreads() {
  const [files, setFiles] = useState(FILES.slice(0, 1))
  return <>
    <Textarea aria-label="Reply to the first thread" />
    <div data-testid="second"><WorkFiles files={files} onRemove={() => setFiles([])} /><Textarea aria-label="Reply to the second thread" disabled /></div>
  </>
}
export const RemovedWhileWorking: Story = {
  name: 'Removing a file while Legan works keeps the keyboard in its own thread',
  render: () => <TwoThreads />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    c.getByRole('button', { name: 'Remove a.pdf' }).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(c.queryByRole('button', { name: 'Remove a.pdf' })).toBeNull())
    await waitFor(() => expect(c.getByTestId('second')).toHaveFocus())
  },
}

export const Files: Story = {
  ...page('/workbench', { setup: () => putBackFiles('work', [
    { fileId: 'file-a', name: 'a.pdf', size: 4096, text: 'failed', lineCount: 0, truncated: false },
    { fileId: 'file-b', name: LONG, size: 4096, text: 'unsupported', lineCount: 0, truncated: false },
    { fileId: 'file-c', name: 'agenda.pdf', size: 4096, text: 'ok', lineCount: 8, truncated: false },
  ]) }),
  name: 'Chat with files that cannot be read',
}
export const FilesPhone: Story = {
  ...inFrame('pages-chat-worst--files', 320, 'Files at 320px'),
  name: 'Chat with files that cannot be read at 320px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-chat-worst--files', d => d.querySelector('.as-sources .reslink'))
    await namesStay(doc.querySelector<HTMLElement>('.as-sources')!)
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(320)
  },
}

export const DeckTitle: Story = {
  ...page('/document/deck-long-title', { setup: () => {
    addServerDocuments()
    update(s => ({ documents: s.documents.map(d => d.id === 'deck-run-1' ? { ...d, id: 'deck-long-title', title: DECK_TITLE } : d) }))
  } }),
  name: 'Deck with a title of several lines',
}
export const DeckTitleNarrower: Story = {
  ...inFrame('pages-chat-worst--deck-title', 1300, 'Deck at 1300px'),
  name: 'Deck with a title of several lines at 1300px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-chat-worst--deck-title', d => d.querySelector('.dk-title'))
    await doc.fonts.ready
    const title = doc.querySelector<HTMLTextAreaElement>('.dk-title')!
    const same = title.cloneNode(true) as HTMLTextAreaElement
    same.style.height = same.style.minHeight = '0'
    same.style.overflow = 'hidden'
    title.after(same)
    const text = same.scrollHeight
    same.remove()
    await expect(title.getBoundingClientRect().height, 'no empty line below the title').toBeLessThanOrEqual(text + 1)
  },
}

const thousands = () => {
  const id = newRun({ prompt: 'Check every contract' })!
  patchRun(id, { messages: [
    { id: 'ask', role: 'user', text: 'Check every contract', at: new Date().toISOString() },
    { id: 'end', role: 'agent', worked: 754, text: 'All contracts are checked.', steps: Array.from({ length: 2400 }, (_, i) => ({ id: `step-${i}`, tool: 'Read', title: `Read contract-${i + 1}.pdf`, status: i < 1200 ? 'error' : 'done' })) },
  ] as ChatMessage[] })
  return `/workbench/${id}`
}
export const ThousandsOfSteps: Story = {
  ...page('/workbench', { setup: thousands }),
  name: 'Chat with 2,400 tool steps',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: /Worked for/ }))
    const more = await c.findByRole('button', { name: /^Show 2,?350 more$/ })
    more.scrollIntoView({ block: 'nearest' })
    await expect(more).toHaveTextContent('Show 2,350 more')
  },
}

const manyDocuments = () => update(s => ({
  documents: Array.from({ length: 1284 }, (_, i): Doc => ({ id: `many-${i}`, title: `Hợp đồng thuê số ${i + 1}`, team: 'mkt', draft: false, issue: null, owner: null, pinned: false, project: null, createdBy: 'legan', updatedAt: new Date().toISOString(), updatedBy: 'legan', body: [] })),
}))
export const ThousandsOfDocuments: Story = {
  ...page('/workbench', { setup: manyDocuments }),
  name: 'Add to chat with 1,284 documents',
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(await body.findByRole('button', { name: 'Add to chat' }))
    await waitFor(() => expect(body.getByText('Showing 30 of 1,284. Type to narrow.')).toBeInTheDocument())
  },
}

const LINK = 'https://dichvucong.example/ho-so/tra-cuu/ket-qua-giai-quyet-thu-tuc-hanh-chinh/2026/12/24/H35.18-261224-0042/phu-luc-bien-ban-ban-giao-va-giay-chung-nhan-dang-ky-doanh-nghiep'
const WORD = 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft'
const longChat = (where: 'page' | 'panel') => () => {
  const at = new Date(Date.now() - 60_000).toISOString()
  const say = (run: string, type: SessionActivity['type'], body: string, more: Partial<SessionActivity> = {}): SessionActivity => ({ id: `${run}-${type}`, runId: run, at, type, body, ...more })
  update(s => ({
    computer: { ...demoComputer(), ...s.computer, status: 'online' },
    agentSessions: [{
      id: 'story-long', issue: null, document: null, documents: [], project: null, title: DECK_TITLE, creator: s.session.me, createdAt: at, seenAt: at, agent: 'claude', sessionId: 'story-long', folder: 'work-story-long',
      plan: [{ text: DECK_TITLE, state: 'completed' }, { text: WORD, state: 'pending' }],
      runs: (['done', 'failed', 'waiting_input'] as const).map((state, i) => ({ id: `long-${i}`, state, startedAt: at, ...(i < 2 && { endedAt: at }), agent: 'claude' as const, model: 'sonnet' })),
      activities: [
        say('long-0', 'prompt', 'Đọc hồ sơ rồi viết biên bản.'), say('long-0', 'response', `- [ ] ${DECK_TITLE}\n- [x] Xong **trước** thứ Sáu`),
        say('long-1', 'prompt', 'Đọc cả phụ lục.'), say('long-1', 'error', `Couldn’t open /home/office/${LONG}\nTry again later.`),
        say('long-2', 'prompt', 'Đọc lại.'), say('long-2', 'elicitation', `Which date should the memo use?\n\n1. **6 March**, from ${LINK}\n2. **19 March**, from the budget file`, { choices: [DECK_TITLE, WORD + WORD, 'A'] }),
      ],
    } as AgentSession, ...s.agentSessions],
  }))
  if (where === 'page') return '/workbench/story-long'
  update({ agentPanel: { key: 'panel-long', path: '/projects', session: 'story-long' } })
  return '/projects'
}
const staysInside = async (scroller: HTMLElement) => {
  await expect(scroller.scrollWidth, 'the chat does not scroll sideways').toBeLessThanOrEqual(scroller.clientWidth)
  for (const button of scroller.querySelectorAll<HTMLElement>('.ses-choice')) await expect(button.scrollWidth, button.textContent).toBeLessThanOrEqual(button.clientWidth)
}
export const LongChat: Story = { ...page('/workbench', { setup: longChat('page') }), name: 'Chat with long words in a question, an error and a checklist' }
export const LongChatPhone: Story = {
  ...inFrame('pages-chat-worst--long-chat', 360, 'Long chat at 360px'),
  name: 'Chat with long words in a question, an error and a checklist at 360px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-chat-worst--long-chat', d => d.querySelector('.ses-choice'))
    await doc.fonts.ready
    await staysInside(doc.querySelector<HTMLElement>('.as-sess-scroll')!)
    const question = doc.querySelector<HTMLElement>('.tone-pending')!
    await expect([...question.querySelectorAll('strong')].map(el => el.textContent)).toEqual(['6 March', '19 March'])
    const said = doc.querySelector<HTMLElement>('.tone-error p')!
    await expect(getComputedStyle(said).whiteSpace, 'an error keeps its lines').toMatch(/pre/)
    const task = doc.querySelector<HTMLElement>('.as-md-task')!
    const words = doc.createRange()
    words.selectNodeContents(task)
    words.setStartAfter(task.querySelector('.checkbox')!)
    const box = task.querySelector('.checkbox')!.getBoundingClientRect(), line = words.getClientRects()[0]!
    await expect(box.right, 'the checkbox stands before the words').toBeLessThanOrEqual(line.left)
    await expect(box.top, 'the checkbox stands on the first line').toBeGreaterThanOrEqual(line.top - 4)
    await expect(box.bottom).toBeLessThanOrEqual(line.bottom + 4)
    within(doc.body).getByRole('button', { name: 'Chat details' }).click()
    const plan = await waitFor(() => { const found = doc.querySelector<HTMLElement>('.ses-plan ul'); expect(found).not.toBeNull(); return found! })
    await expect(plan.scrollWidth, 'the plan does not scroll sideways').toBeLessThanOrEqual(plan.clientWidth)
  },
}
export const LongChatPanel: Story = {
  ...page('/workbench', { setup: longChat('panel') }),
  name: 'Panel with long words in a question, an error and a checklist',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.ownerDocument.querySelector('.ses-choice')).not.toBeNull())
    await staysInside(canvasElement.ownerDocument.querySelector<HTMLElement>('.ap-body')!)
  },
}

const sent = fn()
const RECORDS = [{ key: 'REQ-1', title: 'Đặt hàng', icon: 'issue' }, { key: 'REQ-2', title: 'Đặt lịch', icon: 'issue' }]
function Reply({ busy = false }: { busy?: boolean }) {
  const [value, setValue] = useState('')
  return <div style={{ maxWidth: 358, margin: '24px auto' }}>
    <ReplyPill value={value} onChange={setValue} busy={busy} onSend={() => { sent(value); setValue('') }} mentions={words => RECORDS.filter(r => r.title.toLowerCase().startsWith(words.toLowerCase()))} />
  </div>
}
const touchKeyboard = () => {
  const real = window.matchMedia
  window.matchMedia = query => real.call(window, query.replace('(pointer: coarse)', '(min-width: 0px)'))
  sent.mockClear()
  return () => { window.matchMedia = real }
}

export const ReplyOnTouch: Story = {
  name: 'Reply on a touch keyboard: Enter starts a new line, takes a marked record, and Send sends',
  beforeEach: touchKeyboard,
  render: () => <Reply />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const box = c.getByRole('textbox', { name: 'Reply' })
    await userEvent.type(box, 'Sửa hai chỗ:{Enter}Đổi ngày{Enter}@Đặt h')
    await c.findByRole('listbox', { name: 'Records' })
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(box).toHaveValue('Sửa hai chỗ:\nĐổi ngày\nREQ-1 '))
    await expect(sent).not.toHaveBeenCalled()
    await userEvent.click(c.getByRole('button', { name: 'Send' }))
    await expect(sent).toHaveBeenLastCalledWith('Sửa hai chỗ:\nĐổi ngày\nREQ-1 ')
    await userEvent.type(box, 'Xong{Control>}{Enter}{/Control}')
    await expect(sent).toHaveBeenLastCalledWith('Xong')
  },
}

export const ReplyOnTouchWhileWorking: Story = {
  name: 'Reply on a touch keyboard while Legan works: Enter only starts a new line',
  beforeEach: touchKeyboard,
  render: () => <Reply busy />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const box = c.getByRole('textbox', { name: 'Reply' })
    await userEvent.type(box, 'Một{Enter}Hai')
    await expect(box).toHaveValue('Một\nHai')
    await expect(c.queryByText('Legan is still working.')).toBeNull()
    await expect(c.getByRole('button', { name: 'Stop responding' })).toBeVisible()
  },
}

export const ReplyOnDesktop: Story = {
  name: 'Reply on a desktop: Enter sends and Shift Enter starts a new line',
  beforeEach: () => { sent.mockClear() },
  render: () => <Reply />,
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByRole('textbox', { name: 'Reply' })
    await userEvent.type(box, 'Một{Shift>}{Enter}{/Shift}Hai{Enter}')
    await expect(sent).toHaveBeenCalledTimes(1)
    await expect(sent).toHaveBeenLastCalledWith('Một\nHai')
    await expect(box).toHaveValue('')
  },
}
