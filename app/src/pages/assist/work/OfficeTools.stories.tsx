import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, reset, update } from '../../../lib/store.ts'
import { demoComputer } from '../../../lib/agent/computer.ts'
import { api } from '../../../lib/remote/index.ts'
import { getRoute } from '../../../lib/router.ts'
import { actions } from '../../../shell/actions.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { addServerDocuments } from '../../workspace/documents/storySetups.ts'
import { scriptLocks } from '../sendLock.ts'
import { scriptRuns } from '../replies.ts'

export default {
  title: 'Pages/Office tools',
  id: 'pages-office-tools',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type Scripted = NonNullable<Parameters<typeof scriptRuns>[0]>
type Input = { requestId: string; sessionId?: string; issueId?: string | null; message: string; pick?: { agent?: string; model?: string | null }; tool?: { id: string; template?: string }; sources?: string[]; files?: { fileId: string }[] }

const ISSUE = 'ADV-87'
const SESSION = 'ses-story-office'
const MEMO = 'Client memo from an email thread'
const BRIEF = 'One-page brief from a long file'
const PROPOSAL = 'Proposal from a template'
const DECK = 'Board deck from a report'
const THREAD = 'From: Mai, 12 Jan\nWe can deliver by 6 March.'
const OFFLINE = 'Your computer is offline.'
const VI_THREAD = 'Kính gửi anh chị,\nĐơn vị thi công đề nghị lùi ngày bàn giao toà nhà phía bắc sang tuần thứ hai của tháng 3, vì giấy chứng nhận thang máy vẫn chưa được cấp và ban quản lý chưa thống nhất chi phí lưu kho.'
const VI_FILE = 'BienBanNghiemThuThangMayToaNhaPhiaBacBanCuoiCungDaKy2026.pdf'
const VI_READER = 'Giám đốc tài chính và các thành viên hội đồng quản trị phụ trách khu vực phía bắc'

const accepts = async (): Promise<unknown> => ({ id: 'run-story-office', state: 'queued' })
const refuses = () => Promise.reject(Object.assign(new Error(OFFLINE), { code: 'machine_offline', status: 409 }))

let server: { starts: Input[]; stops: string[]; answer: () => Promise<unknown>; uploads: number }

const story = (name: string, path: string, play: Story['play'], setup: () => void = () => {}): Story => ({
  ...page(path, {
    setup: () => {
      addServerDocuments()
      update(s => ({ computer: { ...demoComputer(), ...s.computer, status: 'online' }, agentSessions: s.agentSessions.filter(x => x.issue !== ISSUE) }))
      setup()
    },
    beforeEach: () => {
      server = { starts: [], stops: [], answer: accepts, uploads: 0 }
      scriptLocks(null)
      scriptRuns({
        start: (input: Input) => { server.starts.push(input); return server.answer() },
        stop: async (id: string) => { server.stops.push(id); return { state: 'stopped' } },
      } as unknown as Scripted)
      const files = api().files
      const upload = files.upload
      files.upload = async (file: Blob) => ({ id: `file-${++server.uploads}`, name: (file as File).name, size: file.size, text: { status: 'ok', lineCount: 1 } })
      return () => { scriptRuns(null); scriptLocks(undefined); files.upload = upload }
    },
  }),
  name,
  play,
})

const LIST = '/team/mkt/issues'
const PAGE = `/issue/${ISSUE}`
type Scope = ReturnType<typeof within>

async function compose(canvasElement: HTMLElement): Promise<Scope> {
  await within(canvasElement).findByText('All issues', { selector: '[role=tab], [role=tab] *, .sel-label' })
  await userEvent.keyboard('c')
  return within(await screen.findByRole('dialog', { name: 'New issue' }))
}

async function composeWith(canvasElement: HTMLElement, tool: string): Promise<Scope> {
  const dialog = await compose(canvasElement)
  await userEvent.keyboard('{Control>}{Alt>}t{/Alt}{/Control}')
  await userEvent.click(await screen.findByRole('menuitem', { name: new RegExp(tool) }))
  await dialog.findByRole('button', { name: 'Remove tool' })
  return dialog
}

async function useOn(canvasElement: HTMLElement, tool: string): Promise<Scope> {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Use a tool' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: new RegExp(tool) }))
  return within(await within(canvasElement).findByRole('group', { name: tool }))
}

const fill = async (scope: Scope, name: string, text: string) => {
  const box = scope.getByLabelText(name)
  await userEvent.clear(box)
  await userEvent.click(box)
  await userEvent.paste(text)
  await expect(box).toHaveValue(text)
}
const attach = async (scope: Scope, name: string) => {
  await userEvent.upload(scope.getByLabelText('Attach source files'), new File(['Row 14'], name))
  await scope.findByRole('button', { name: `Remove ${name}` })
}
const chooseModel = async (canvasElement: HTMLElement, name: string) => {
  await userEvent.click(within(canvasElement).getByRole('button', { name: /^Build model/ }))
  await userEvent.click(await screen.findByRole('menuitemradio', { name }))
}
const create = (dialog: Scope) => userEvent.click(dialog.getByRole('button', { name: 'Create issue' }))
const working = (canvasElement: HTMLElement) => within(canvasElement).findByText('Legan is working on this issue.')

async function startedFrom(canvasElement: HTMLElement): Promise<Input> {
  await waitFor(() => expect(server.starts).toHaveLength(1))
  await working(canvasElement)
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New issue' })).toBeNull())
  const sent = server.starts[0]!
  await expect(getRoute().path).toBe('/issue/' + sent.issueId)
  await waitFor(() => expect(Object.keys(getState().composerDrafts).filter(key => key.endsWith(':tool'))).toEqual([]))
  return sent
}

function reloadPage() {
  const { composerDrafts, issueDrafts } = JSON.parse(JSON.stringify(getState())) as ReturnType<typeof getState>
  const { issues, documents, computer } = getState()
  reset()
  update(s => ({ session: { ...s.session, signedIn: true }, issues, documents, computer, composerDrafts, issueDrafts, agentSessions: s.agentSessions.filter(x => x.issue !== ISSUE) }))
}

export const Memo = story('New issue, a client memo from a pasted thread', LIST, async ({ canvasElement }) => {
  const dialog = await compose(canvasElement)
  await userEvent.click(dialog.getByRole('textbox', { name: 'Description' }))
  await userEvent.paste(THREAD)
  await userEvent.keyboard('{Control>}{Alt>}t{/Alt}{/Control}')
  await screen.findByRole('textbox', { name: 'Search tools and templates…' })
  await expect(screen.getAllByRole('menuitem').slice(0, 4).map(item => item.textContent.trim())).toEqual([`${MEMO}Word`, `${BRIEF}Word`, `${PROPOSAL}Word`, `${DECK}PowerPoint`])
  await userEvent.click(screen.getByRole('menuitem', { name: new RegExp(MEMO) }))
  await expect(dialog.getByRole('textbox', { name: 'Issue title' })).toHaveValue(MEMO)
  await expect(await dialog.findByLabelText('Email thread')).toHaveValue(THREAD)
  await waitFor(() => expect(dialog.getByLabelText('Reader')).toHaveFocus())
  await fill(dialog, 'Reader', 'Finance director')
  await create(dialog)
  const sent = await startedFrom(canvasElement)
  await expect(sent.tool).toEqual({ id: 'client-memo' })
  await expect(sent.message).toBe(`${MEMO}\n\nEmail thread:\n${THREAD}\n\nReader: Finance director`)
  await expect(getState().issues.find(issue => issue.id === sent.issueId)).toMatchObject({ title: MEMO, description: '' })
})

export const Brief = story('New issue, a one-page brief from a file', LIST, async ({ canvasElement }) => {
  const dialog = await composeWith(canvasElement, BRIEF)
  await attach(dialog, 'Lease review.pdf')
  await fill(dialog, 'Reader', 'Finance director')
  await fill(dialog, 'Decision to make', 'Should we renew the lease?')
  await create(dialog)
  const sent = await startedFrom(canvasElement)
  await expect(sent.tool).toEqual({ id: 'one-page-brief' })
  await expect(sent.pick, 'nothing was chosen, so the person’s setting decides').toBeUndefined()
  await expect(sent.files?.map(file => file.fileId)).toEqual(['file-1'])
  await expect(sent.message).toContain('Source file: Lease review.pdf')
  await expect(await within(canvasElement).findByText('Lease review.pdf', { selector: '.iss-files *' })).toBeVisible()
})

export const Proposal = story('New issue, a proposal from a document template', LIST, async ({ canvasElement }) => {
  const dialog = await composeWith(canvasElement, PROPOSAL)
  const template = getState().documentTemplates[0]!
  await userEvent.click(dialog.getByRole('button', { name: 'Choose template' }))
  await userEvent.click(await screen.findByRole('menuitemradio', { name: template.name }))
  await expect(await dialog.findByRole('button', { name: template.name })).toBeVisible()
  await fill(dialog, 'Client notes', 'Two workshops for the regional teams')
  await fill(dialog, 'Scope and limits', 'Include training. Exclude travel.')
  await create(dialog)
  const sent = await startedFrom(canvasElement)
  await expect(sent.tool).toEqual({ id: 'proposal', template: template.id })
  await expect(sent.message).not.toContain('Fees')
})

export const Deck = story('New issue, a board deck from a Legan document', LIST, async ({ canvasElement }) => {
  const dialog = await composeWith(canvasElement, DECK)
  await userEvent.click(dialog.getByRole('button', { name: 'Choose Legan document' }))
  await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Land rights memo' }))
  await expect(await dialog.findByRole('button', { name: 'Remove Land rights memo' })).toBeVisible()
  await expect(dialog.queryByRole('button', { name: 'Attach file' })).toBeNull()
  await expect(dialog.getByLabelText('Number of slides')).toHaveValue(6)
  await fill(dialog, 'Decisions for the board', 'Approve the budget')
  await create(dialog)
  const sent = await startedFrom(canvasElement)
  await expect(sent.tool).toEqual({ id: 'board-deck' })
  await expect(sent.sources).toEqual(['doc-run-1'])
  await expect(sent.message).toContain('Number of slides: 6')
})

export const Missing = story('New issue, missing inputs are named beside their fields', LIST, async ({ canvasElement }) => {
  const dialog = await composeWith(canvasElement, DECK)
  await userEvent.clear(dialog.getByLabelText('Number of slides'))
  await create(dialog)
  await expect(await dialog.findByText('Attach the report or choose a Legan document.')).toBeVisible()
  await expect(dialog.getByText('Enter a whole number of slides from 1 to 30.')).toBeVisible()
  await expect(dialog.getByText('Add the decisions for the board.')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Attach file' })).toHaveFocus()
  await expect(server.starts).toHaveLength(0)
  await userEvent.clear(dialog.getByRole('textbox', { name: 'Issue title' }))
  await create(dialog)
  await expect(await dialog.findByText('Enter an issue title.')).toBeVisible()
})

const kept = (tool: string, values: Record<string, string>) => () => update(s => ({ composerDrafts: { ...s.composerDrafts, [`comment:${ISSUE}:tool`]: JSON.stringify({ id: tool, values, files: [] }) } }))

export const TemplateGone = story('Issue, the picked template was deleted', PAGE, async ({ canvasElement }) => {
  const form = within(await within(canvasElement).findByRole('group', { name: PROPOSAL }))
  await expect(form.getByText('This template was deleted. Choose another one.')).toBeVisible()
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  await expect(server.starts).toHaveLength(0)
  await expect(form.getByRole('button', { name: 'Choose template' })).toHaveFocus()
  await expect(form.getByLabelText('Client notes')).toHaveValue('Two workshops')
}, kept('proposal', { template: 'template-gone', notes: 'Two workshops', scope: 'Training only' }))

export const Refused = story('Issue, a refused start keeps the inputs and tries again', PAGE, async ({ canvasElement }) => {
  server.answer = refuses
  let form = await useOn(canvasElement, MEMO)
  await fill(form, 'Email thread', THREAD)
  await fill(form, 'Reader', 'Finance director')
  await attach(form, 'Costs.xlsx')
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  form = within(await within(canvasElement).findByRole('group', { name: MEMO }))
  await expect(await form.findByRole('alert')).toHaveTextContent(`Legan couldn’t create the file. Your inputs are saved. ${OFFLINE}`)

  reloadPage()
  form = within(await within(canvasElement).findByRole('group', { name: MEMO }))
  await expect(form.getByLabelText('Reader')).toHaveValue('Finance director')
  await expect(form.getByRole('button', { name: 'Remove Costs.xlsx' })).toBeVisible()
  await expect(await form.findByRole('alert')).toHaveTextContent(/Your inputs are saved\.$/)
  server.answer = accepts
  await userEvent.click(form.getByRole('button', { name: 'Try again' }))
  await working(canvasElement)
  await expect(server.starts).toHaveLength(2)
  await expect(server.starts[1]!.requestId).toBe(server.starts[0]!.requestId)
  await expect(server.starts[1]!.files?.map(file => file.fileId)).toEqual(['file-1'])
})

export const Picked = story('Issue, a tool uses the model chosen on the issue, and the setting when none is chosen', PAGE, async ({ canvasElement }) => {
  server.answer = refuses
  const form = await useOn(canvasElement, MEMO)
  await fill(form, 'Email thread', THREAD)
  await fill(form, 'Reader', 'Finance director')
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  await userEvent.click(await form.findByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(server.starts).toHaveLength(2))
  await chooseModel(canvasElement, 'Claude Haiku')
  await userEvent.click(await form.findByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(server.starts).toHaveLength(3))
  server.answer = accepts
  await userEvent.click(await form.findByRole('button', { name: 'Try again' }))
  await working(canvasElement)
  const chosen = { agent: 'claude', model: 'haiku' }
  await expect(server.starts.map(sent => sent.pick)).toEqual([undefined, undefined, chosen, chosen])
  const [first, second, third, fourth] = server.starts.map(sent => sent.requestId)
  await expect([second === first, third === first, fourth === third]).toEqual([true, false, true])
  await expect(new Set(server.starts.map(sent => sent.sessionId)).size).toBe(1)
})

export const Reload = story('New issue, a tool’s inputs and files survive a reload', LIST, async ({ canvasElement }) => {
  let dialog = await composeWith(canvasElement, MEMO)
  await fill(dialog, 'Email thread', THREAD)
  await fill(dialog, 'Reader', 'Finance director')
  await attach(dialog, 'Costs.xlsx')
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New issue' })).toBeNull())
  reloadPage()
  dialog = await compose(canvasElement)
  await expect(await dialog.findByLabelText('Email thread')).toHaveValue(THREAD)
  await expect(dialog.getByLabelText('Reader')).toHaveValue('Finance director')
  await expect(dialog.getByRole('button', { name: 'Remove Costs.xlsx' })).toBeVisible()
})

export const OwnText = story('New issue from a comment shows its text, and the saved tool waits', LIST, async ({ canvasElement }) => {
  let dialog = await composeWith(canvasElement, MEMO)
  await fill(dialog, 'Email thread', THREAD)
  const closed = () => waitFor(() => expect(screen.queryByRole('dialog', { name: 'New issue' })).toBeNull())
  await userEvent.keyboard('{Escape}')
  await closed()
  actions.newIssue!({ team: 'mkt', description: 'The lift is late' })
  dialog = within(await screen.findByRole('dialog', { name: 'New issue' }))
  await expect(dialog.getByRole('textbox', { name: 'Description' })).toHaveValue('The lift is late')
  await expect(dialog.queryByRole('button', { name: 'Remove tool' })).toBeNull()
  await fill(dialog, 'Issue title', 'Ask about the lift')
  await create(dialog)
  await closed()
  await expect(getState().issues.find(issue => issue.title === 'Ask about the lift')).toMatchObject({ description: 'The lift is late' })
  dialog = await compose(canvasElement)
  await expect(await dialog.findByLabelText('Email thread')).toHaveValue(THREAD)
  await expect(server.starts).toHaveLength(0)
})

export const OnIssue = story('Issue, cancel gives the page back, and Stop ends the work', PAGE, async ({ canvasElement }) => {
  const c = within(canvasElement)
  const before = getState().issues.find(issue => issue.id === ISSUE)!
  let form = await useOn(canvasElement, MEMO)
  await fill(form, 'Email thread', THREAD)
  await userEvent.click(form.getByRole('button', { name: 'Cancel' }))
  await expect(await c.findByRole('textbox', { name: 'Description' })).toHaveValue(before.description ?? '')
  await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  form = within(await c.findByRole('group', { name: MEMO }))
  await expect(form.getByLabelText('Email thread')).toHaveValue(THREAD)
  await fill(form, 'Reader', 'Finance director')
  await userEvent.keyboard('{Control>}{Enter}{/Control}')
  await working(canvasElement)
  await expect(c.queryByRole('button', { name: 'Use a tool' })).toBeNull()
  await expect(server.starts).toHaveLength(1)
  await expect(c.queryByRole('button', { name: 'Build' })).toBeNull()
  await userEvent.click(c.getByRole('button', { name: 'Stop' }))
  await waitFor(() => expect(server.stops).toEqual(['run-story-office']))
  await expect(await c.findByRole('button', { name: 'Use a tool' })).toBeVisible()
  await expect(getState().issues.find(issue => issue.id === ISSUE)!.description).toBe(before.description)
})

export const AfterWork = story('Issue, a tool continues the conversation it already has', PAGE, async ({ canvasElement }) => {
  const form = await useOn(canvasElement, MEMO)
  await fill(form, 'Email thread', THREAD)
  await fill(form, 'Reader', 'Finance director')
  await chooseModel(canvasElement, 'Claude Haiku')
  server.answer = refuses
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  const again = await form.findByRole('button', { name: 'Try again' })
  server.answer = accepts
  await userEvent.click(again)
  await working(canvasElement)
  const sent = [SESSION, { id: 'client-memo' }, { agent: 'claude', model: 'haiku' }]
  await expect(server.starts.map(({ sessionId, tool, pick }) => [sessionId, tool, pick])).toEqual([sent, sent])
  await expect(server.starts[1]!.requestId).toBe(server.starts[0]!.requestId)
}, () => update(s => ({
  agentSessions: [{
    id: SESSION, issue: ISSUE, document: null, documents: [], project: null, title: 'Lease', creator: s.session.me, createdAt: '2026-12-16T09:00:00.000Z', seenAt: '2026-12-16T09:30:00.000Z', agent: 'claude', sessionId: SESSION, plan: null,
    runs: [{ id: SESSION + '-r1', state: 'done', startedAt: '2026-12-16T09:00:00.000Z', endedAt: '2026-12-16T09:20:00.000Z', agent: 'claude' }],
    activities: [{ id: SESSION + '-end', runId: SESSION + '-r1', at: '2026-12-16T09:20:00.000Z', type: 'response', body: 'The lease ends in June.' }],
  }, ...s.agentSessions],
})))

export const Keyboard = story('New issue, a tool from start to finish with the keyboard', LIST, async ({ canvasElement }) => {
  const dialog = await compose(canvasElement)
  await userEvent.keyboard('{Control>}{Alt>}t{/Alt}{/Control}')
  const search = await screen.findByRole('textbox', { name: 'Search tools and templates…' })
  await waitFor(() => expect(search).toHaveFocus())
  await userEvent.keyboard('memo from{Enter}')
  await waitFor(() => expect(dialog.getByLabelText('Email thread')).toHaveFocus())
  await userEvent.keyboard('We can deliver by 6 March.')
  await userEvent.tab()
  await expect(dialog.getByRole('button', { name: 'Attach file' })).toHaveFocus()
  await userEvent.tab()
  await expect(dialog.getByLabelText('Reader')).toHaveFocus()
  await userEvent.keyboard('Finance director{Control>}{Enter}{/Control}')
  await expect((await startedFrom(canvasElement)).tool).toEqual({ id: 'client-memo' })
})

const vietnamese = async (scope: Scope) => {
  await fill(scope, 'Email thread', VI_THREAD)
  await attach(scope, VI_FILE)
  await fill(scope, 'Reader', VI_READER)
}
export const Vietnamese = story('New issue, a tool with long Vietnamese text', LIST, async ({ canvasElement }) => {
  await vietnamese(await composeWith(canvasElement, MEMO))
})
export const VietnameseIssue = story('Issue, a tool with long Vietnamese text', PAGE, async ({ canvasElement }) => {
  await vietnamese(await useOn(canvasElement, MEMO))
})

export const Dark: Story = { ...Missing, name: 'New issue, missing inputs, dark', globals: { theme: 'dark' } }
export const DarkRefused: Story = { ...Refused, name: 'Issue, a refused start, dark', globals: { theme: 'dark' } }

const phone = (id: string, inside: string, name: string): Story => ({
  ...inFrame(id, 320, 'Office tools at 320px'),
  name,
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, id, d => d.querySelector(inside), 20000)
    await waitFor(() => expect(doc.querySelector(inside)?.textContent).toContain('BienBan'), { timeout: 8000 })
    await expect(doc.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(320)
    for (const el of doc.querySelectorAll<HTMLElement>(inside + ' *')) {
      const box = el.getBoundingClientRect()
      if (box.width && win.getComputedStyle(el).display !== 'inline') await expect(box.right, el.outerHTML.slice(0, 120)).toBeLessThanOrEqual(320)
    }
  },
})
export const Phone = phone('pages-office-tools--vietnamese', '.office-inputs', 'New issue, a tool at 320px')
export const PhoneIssue = phone('pages-office-tools--vietnamese-issue', '.iss-office', 'Issue, a tool at 320px')
