import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, reset, update } from '../../../lib/store.ts'
import { anyAgent, demoComputer } from '../../../lib/agent/computer.ts'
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
const LETTER = 'Công văn'
const RECORD = 'Meeting record from notes'
const NOTES = 'We open the north building on 6 March.\nLinh calls the builder.'
const THREAD = 'From: Mai, 12 Jan\nWe can deliver by 6 March.'
const OFFLINE = 'Your computer is offline.'
const VI_THREAD = 'Kính gửi anh chị,\nĐơn vị thi công đề nghị lùi ngày bàn giao toà nhà phía bắc sang tuần thứ hai của tháng 3, vì giấy chứng nhận thang máy vẫn chưa được cấp và ban quản lý chưa thống nhất chi phí lưu kho.'
const VI_FILE = 'BienBanNghiemThuThangMayToaNhaPhiaBacBanCuoiCungDaKy2026.pdf'
const VI_READER = 'Giám đốc tài chính và các thành viên hội đồng quản trị phụ trách khu vực phía bắc'

const accepts = async (): Promise<unknown> => ({ id: 'run-story-office', state: 'queued' })
const refuses = () => Promise.reject(Object.assign(new Error(OFFLINE), { code: 'machine_offline', status: 409 }))

let server: { starts: Input[]; stops: string[]; answer: () => Promise<unknown>; uploads: number; uploaded: Promise<void> }

const story = (name: string, path: string, play: Story['play'], setup: () => void = () => {}): Story => ({
  ...page(path, {
    setup: () => {
      addServerDocuments()
      update(s => ({ computer: { ...demoComputer(), ...s.computer, status: 'online' }, agentSessions: s.agentSessions.filter(x => x.issue !== ISSUE) }))
      setup()
    },
    beforeEach: () => {
      server = { starts: [], stops: [], answer: accepts, uploads: 0, uploaded: Promise.resolve() }
      scriptLocks(null)
      scriptRuns({
        start: (input: Input) => { server.starts.push(input); return server.answer() },
        stop: async (id: string) => { server.stops.push(id); return { state: 'stopped' } },
      } as unknown as Scripted)
      const files = api().files
      const upload = files.upload
      files.upload = async (file: Blob) => (await server.uploaded, { id: `file-${++server.uploads}`, name: (file as File).name, size: file.size, text: { status: 'ok', lineCount: 1 } })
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

async function openOn(canvasElement: HTMLElement, tool: string): Promise<Scope> {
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
  await userEvent.click(await within(canvasElement).findByRole('button', { name: /^Build model/ }))
  await userEvent.click(await screen.findByRole('menuitemradio', { name }))
}
const tryAgain = async (canvasElement: HTMLElement) => userEvent.click(await within(await within(canvasElement).findByRole('group', { name: MEMO })).findByRole('button', { name: 'Try again' }))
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

export const Choose = story('New issue, the tools above the issue templates', LIST, async ({ canvasElement }) => {
  await compose(canvasElement)
  await userEvent.keyboard('{Control>}{Alt>}t{/Alt}{/Control}')
  for (const tool of [MEMO, BRIEF, PROPOSAL, DECK, LETTER, RECORD]) await waitFor(() => expect(screen.getByRole('menuitem', { name: new RegExp(tool) })).toBeVisible())
})

export const Memo = story('New issue, a client memo from a pasted thread', LIST, async ({ canvasElement }) => {
  const dialog = await compose(canvasElement)
  await userEvent.click(dialog.getByRole('textbox', { name: 'Description' }))
  await userEvent.paste(THREAD)
  await userEvent.keyboard('{Control>}{Alt>}t{/Alt}{/Control}')
  await screen.findByRole('textbox', { name: 'Search tools and templates…' })
  await expect(screen.getAllByRole('menuitem').slice(0, 6).map(item => item.textContent.trim())).toEqual([`${MEMO}Word`, `${BRIEF}Word`, `${PROPOSAL}Word`, `${DECK}PowerPoint`, `${LETTER}Word`, `${RECORD}Word`])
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

const RECIPIENT = 'Sở Xây dựng'
const SIGNER = 'Lê Minh An, Giám đốc, Công ty Kestrel'

export const Letter = story('New issue, a công văn picked with the mouse names what is missing, then starts', LIST, async ({ canvasElement }) => {
  const dialog = await compose(canvasElement)
  await userEvent.click(dialog.getByRole('button', { name: 'Templates' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: new RegExp(LETTER) }))
  await expect(await dialog.findByLabelText('Recipient')).toBeVisible()
  await expect(dialog.getByLabelText('What the letter must say')).toBeVisible()
  await expect(dialog.getByLabelText('Signer and title')).toBeVisible()
  await expect(dialog.getByLabelText('Letter number (optional)')).toBeVisible()
  await create(dialog)
  await expect(await dialog.findByText('Name the recipient.')).toBeVisible()
  await expect(dialog.getByText('Write what the letter must say or attach it.')).toBeVisible()
  await expect(dialog.getByText('Name the signer and their title.')).toBeVisible()
  await expect(dialog.getByLabelText('Recipient')).toHaveFocus()
  await expect(server.starts).toHaveLength(0)
  await fill(dialog, 'Recipient', RECIPIENT)
  await attach(dialog, 'Notes.docx')
  await fill(dialog, 'Signer and title', SIGNER)
  await create(dialog)
  const sent = await startedFrom(canvasElement)
  await expect(sent.tool).toEqual({ id: 'cong-van' })
  await expect(sent.files?.map(file => file.fileId)).toEqual(['file-1'])
  await expect(sent.message).toBe(`${LETTER}\n\nRecipient: ${RECIPIENT}\n\nWhat the letter must say: Notes.docx\n\nSigner and title: ${SIGNER}`)
})

export const LetterKeyboard = story('New issue, a công văn from start to finish with the keyboard', LIST, async ({ canvasElement }) => {
  const dialog = await compose(canvasElement)
  await userEvent.keyboard('{Control>}{Alt>}t{/Alt}{/Control}')
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Search tools and templates…' })).toHaveFocus())
  await userEvent.keyboard('công văn{Enter}')
  await waitFor(() => expect(dialog.getByLabelText('Recipient')).toHaveFocus())
  await userEvent.keyboard(RECIPIENT)
  await userEvent.tab()
  await expect(dialog.getByLabelText('What the letter must say')).toHaveFocus()
  await userEvent.keyboard('Ask to file on 31 January.')
  await userEvent.tab()
  await expect(dialog.getByRole('button', { name: 'Attach file' })).toHaveFocus()
  await userEvent.tab()
  await expect(dialog.getByLabelText('Signer and title')).toHaveFocus()
  await userEvent.keyboard(SIGNER)
  await userEvent.tab()
  await expect(dialog.getByLabelText('Letter number (optional)')).toHaveFocus()
  await userEvent.keyboard('12/2027/CV-KC{Control>}{Enter}{/Control}')
  const sent = await startedFrom(canvasElement)
  await expect(sent.tool).toEqual({ id: 'cong-van' })
  await expect(sent.message).toContain('Letter number: 12/2027/CV-KC')
})

export const Record = story('New issue, a meeting record from pasted notes', LIST, async ({ canvasElement }) => {
  const dialog = await composeWith(canvasElement, RECORD)
  await expect(dialog.getByRole('textbox', { name: 'Issue title' })).toHaveValue(RECORD)
  for (const optional of ['Meeting date (optional)', 'People present (optional)']) await expect(dialog.getByLabelText(optional)).toHaveValue('')
  await create(dialog)
  await expect(await dialog.findByText('Paste the meeting notes or attach them.')).toBeVisible()
  await expect(dialog.getByLabelText('Meeting notes')).toHaveFocus()
  await expect(server.starts).toHaveLength(0)
  await fill(dialog, 'Meeting notes', NOTES)
  await fill(dialog, 'Meeting date (optional)', '12 January')
  await create(dialog)
  const sent = await startedFrom(canvasElement)
  await expect(sent.tool).toEqual({ id: 'meeting-record' })
  await expect(sent.message).toBe(`${RECORD}\n\nMeeting notes:\n${NOTES}\n\nMeeting date: 12 January`)
})

export const RecordKeyboard = story('New issue, a meeting record with the keyboard', LIST, async ({ canvasElement }) => {
  const dialog = await compose(canvasElement)
  await userEvent.keyboard('{Control>}{Alt>}t{/Alt}{/Control}')
  const search = await screen.findByRole('textbox', { name: 'Search tools and templates…' })
  await waitFor(() => expect(search).toHaveFocus())
  await userEvent.keyboard('meeting record{Enter}')
  await waitFor(() => expect(dialog.getByLabelText('Meeting notes')).toHaveFocus())
  await userEvent.keyboard('Linh calls the builder.')
  await userEvent.tab()
  await expect(dialog.getByRole('button', { name: 'Attach file' })).toHaveFocus()
  await userEvent.tab()
  await expect(dialog.getByLabelText('Meeting date (optional)')).toHaveFocus()
  await userEvent.tab()
  await expect(dialog.getByLabelText('People present (optional)')).toHaveFocus()
  await userEvent.keyboard('Mai and Linh{Control>}{Enter}{/Control}')
  await expect((await startedFrom(canvasElement)).tool).toEqual({ id: 'meeting-record' })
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

const kept = (tool: string, values: Record<string, string>, files: string[] = []) => () => update(s => ({ composerDrafts: { ...s.composerDrafts, [`comment:${ISSUE}:tool`]: JSON.stringify({ id: tool, values, files: files.map((name, i) => ({ key: `kept-${i}`, fileId: `kept-${i}`, name, size: 9, state: 'ready', progress: 100 })) }) } }))
const formOf = async (canvasElement: HTMLElement, tool: string) => within(await within(canvasElement).findByRole('group', { name: tool }))

export const TemplateGone = story('Issue, the picked template was deleted', PAGE, async ({ canvasElement }) => {
  const form = within(await within(canvasElement).findByRole('group', { name: PROPOSAL }))
  await expect(form.getByText('This template was deleted. Choose another one.')).toBeVisible()
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  await expect(server.starts).toHaveLength(0)
  await expect(form.getByRole('button', { name: 'Choose template' })).toHaveFocus()
  await expect(form.getByLabelText('Client notes')).toHaveValue('Two workshops')
}, kept('proposal', { template: 'template-gone', notes: 'Two workshops', scope: 'Training only' }))

export const Untitled = story('Issue, a document without a title is called Untitled everywhere', PAGE, async ({ canvasElement }) => {
  const form = await openOn(canvasElement, DECK)
  await userEvent.click(form.getByRole('button', { name: 'Choose Legan document' }))
  await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Untitled' }))
  await expect(await form.findByRole('button', { name: 'Untitled' })).toBeVisible()
  await expect(form.getByRole('button', { name: 'Remove Untitled' })).toBeVisible()
  await expect(form.queryByRole('button', { name: 'Attach file' })).toBeNull()
  await fill(form, 'Decisions for the board', 'Approve the budget')
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  await waitFor(() => expect(server.starts).toHaveLength(1))
  await expect(server.starts[0]!.message).toContain('Report: Untitled')
  await waitFor(() => expect(within(canvasElement.querySelector<HTMLElement>('.iss-activity .ses-card')!).getByRole('link', { name: 'Untitled' })).toBeVisible())
}, () => update(s => ({ documents: s.documents.map(doc => (doc.id === 'doc-run-1' ? { ...doc, title: ' ' } : doc)) })))

export const DocumentGone = story('Issue, a file takes the place of a deleted document', PAGE, async ({ canvasElement }) => {
  const form = await formOf(canvasElement, DECK)
  const gone = 'This document is no longer in Legan. Choose another one.'
  await expect(form.getByText(gone)).toBeVisible()
  await attach(form, 'Costs.xlsx')
  await expect(form.queryByText(gone)).toBeNull()
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  await waitFor(() => expect(server.starts).toHaveLength(1))
  await expect(server.starts[0]!.message).toContain('Report: Costs.xlsx')
  await expect(server.starts[0]!.files?.map(file => file.fileId)).toEqual(['file-1'])
}, kept('board-deck', { report: 'doc-gone', decisions: 'Approve the budget' }))

export const DocumentAndFile = story('Issue, a chosen document keeps its name when another tool left a file', PAGE, async ({ canvasElement }) => {
  const form = await formOf(canvasElement, DECK)
  await expect(await form.findByRole('button', { name: 'Land rights memo' })).toBeVisible()
  await userEvent.click(form.getByRole('button', { name: 'Remove Land rights memo' }))
  await expect(await form.findByRole('button', { name: 'Remove Costs.xlsx' })).toBeVisible()
  await expect(form.getByRole('button', { name: 'Attach file' })).toBeVisible()
}, kept('board-deck', { report: 'doc-run-1', decisions: 'Approve the budget' }, ['Costs.xlsx']))

export const ManyFiles = story('Issue, more files than one start can carry', PAGE, async ({ canvasElement }) => {
  const form = await memoForm(canvasElement)
  await expect(form.getByText('Attach up to 50 files.')).toBeVisible()
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  await expect(server.starts).toHaveLength(0)
  await expect(form.getAllByRole('button', { name: /^Remove Site report/ })).toHaveLength(51)
  await userEvent.click(form.getByRole('button', { name: 'Remove Site report 51.pdf' }))
  await waitFor(() => expect(form.queryByText('Attach up to 50 files.')).toBeNull())
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  await waitFor(() => expect(server.starts.map(sent => sent.files?.length)).toEqual([50]))
}, kept('client-memo', { reader: 'Finance director' }, Array.from({ length: 51 }, (_, i) => `Site report ${i + 1}.pdf`)))

const LONG_NAMES = ['Đề nghị phê duyệt phương án nghiệm thu và bàn giao toà nhà phía bắc, bản ngắn', 'Đề nghị phê duyệt phương án nghiệm thu và bàn giao toà nhà phía bắc, bản đầy đủ 📐', VI_FILE, 'Q']
export const LongNames = story('Issue, long template names are readable to the end', PAGE, async ({ canvasElement }) => {
  const form = await openOn(canvasElement, PROPOSAL)
  await userEvent.click(form.getByRole('button', { name: 'Choose template' }))
  for (const name of LONG_NAMES) {
    const label = within(await screen.findByRole('menuitemradio', { name })).getByText(name)
    await expect(label.scrollWidth, name).toBeLessThanOrEqual(label.clientWidth)
  }
}, () => update(s => ({ documentTemplates: LONG_NAMES.map((name, i) => ({ ...s.documentTemplates[0]!, id: `template-long-${i}`, name })) })))
export const LongNamesDark: Story = { ...LongNames, name: 'Issue, long template names, dark', globals: { theme: 'dark' } }

const NO_LETTER = 'The Công văn template was deleted from this workspace and can’t be brought back. Ask Legan for the letter in a message instead, and name your copy of the template if you have one. Without a copy, the letter is a plain document.'

export const LetterTemplateGone = story('Issue, a công văn does not start without its template and says what to do', PAGE, async ({ canvasElement }) => {
  server.answer = () => Promise.reject(Object.assign(new Error(NO_LETTER), { code: 'template_gone', status: 422 }))
  let form = await openOn(canvasElement, LETTER)
  await fill(form, 'Recipient', RECIPIENT)
  await fill(form, 'What the letter must say', 'Ask to file on 31 January.')
  await fill(form, 'Signer and title', SIGNER)
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  form = within(await within(canvasElement).findByRole('group', { name: LETTER }))
  await expect(await form.findByRole('alert')).toHaveTextContent(`Your inputs are saved. ${NO_LETTER}`)
  await expect(form.getByLabelText('Recipient')).toHaveValue(RECIPIENT)
})

export const Refused = story('Issue, a refused start keeps the inputs and tries again', PAGE, async ({ canvasElement }) => {
  server.answer = refuses
  let form = await openOn(canvasElement, MEMO)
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

export const FreshAfterRefusal = story('Issue, a form opened again after a refused start shows no old error', PAGE, async ({ canvasElement }) => {
  server.answer = refuses
  let form = await openOn(canvasElement, MEMO)
  await fill(form, 'Email thread', THREAD)
  await fill(form, 'Reader', 'Finance director')
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  form = await memoForm(canvasElement)
  await expect(await form.findByRole('alert')).toHaveTextContent(OFFLINE)
  await fill(form, 'Reader', 'The board')
  await expect(form.getByRole('alert')).toHaveTextContent(OFFLINE)

  await userEvent.click(form.getByRole('button', { name: 'Cancel' }))
  form = await openOn(canvasElement, MEMO)
  await expect(form.getByLabelText('Reader')).toHaveValue('')
  await expect(form.queryByRole('alert')).toBeNull()
  await expect(form.getByRole('button', { name: 'Start' })).toBeVisible()

  await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  form = await memoForm(canvasElement)
  await waitFor(() => expect(form.getByLabelText('Reader')).toHaveValue('The board'))
  await expect(form.getByRole('alert')).toHaveTextContent(OFFLINE)
  await expect(form.getByRole('button', { name: 'Try again' })).toBeVisible()
})

export const Picked = story('Issue, a tool uses the model chosen on the issue, and the setting when none is chosen', PAGE, async ({ canvasElement }) => {
  server.answer = refuses
  const memo = async () => {
    const form = await openOn(canvasElement, MEMO)
    await fill(form, 'Email thread', THREAD)
    await fill(form, 'Reader', 'Finance director')
    await userEvent.click(form.getByRole('button', { name: /^(Start|Try again)$/ }))
  }
  await memo()
  await tryAgain(canvasElement)
  await waitFor(() => expect(server.starts).toHaveLength(2))
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Cancel' }))
  await chooseModel(canvasElement, 'Claude Haiku')
  await memo()
  await waitFor(() => expect(server.starts).toHaveLength(3))
  server.answer = accepts
  await tryAgain(canvasElement)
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
  let form = await openOn(canvasElement, MEMO)
  await fill(form, 'Email thread', THREAD)
  await userEvent.click(form.getByRole('button', { name: 'Cancel' }))
  await expect(await c.findByRole('textbox', { name: 'Description' })).toHaveValue(before.description ?? '')
  await waitFor(() => expect(c.getByRole('button', { name: 'Use a tool' })).toHaveFocus())
  await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  form = within(await c.findByRole('group', { name: MEMO }))
  await expect(form.getByLabelText('Email thread')).toHaveValue(THREAD)
  await fill(form, 'Reader', 'Finance director')
  await userEvent.keyboard('{Control>}{Enter}{/Control}')
  const line = within((await working(canvasElement)).closest<HTMLElement>('[role=status]')!)
  await waitFor(() => expect(line.getByRole('button', { name: 'Stop' })).toHaveFocus())
  await expect(c.queryByRole('button', { name: 'Use a tool' })).toBeNull()
  await expect(server.starts).toHaveLength(1)
  await expect(c.queryByRole('button', { name: 'Build' })).toBeNull()
  await userEvent.click(line.getByRole('button', { name: 'Stop' }))
  await waitFor(() => expect(server.stops).toEqual(['run-story-office']))
  await expect(await c.findByRole('button', { name: 'Use a tool' })).toBeVisible()
  await expect(getState().issues.find(issue => issue.id === ISSUE)!.description).toBe(before.description)
})

export const AfterWork = story('Issue, a tool continues the conversation it already has', PAGE, async ({ canvasElement }) => {
  await chooseModel(canvasElement, 'Claude Haiku')
  const form = await openOn(canvasElement, MEMO)
  await fill(form, 'Email thread', THREAD)
  await fill(form, 'Reader', 'Finance director')
  server.answer = refuses
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  await waitFor(() => expect(server.starts).toHaveLength(1))
  server.answer = accepts
  await tryAgain(canvasElement)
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

const lost = () => Promise.reject(Object.assign(new Error('Legan can’t reach the server.'), { network: true }))
const arrives = (state: string, start: Input, more: object = {}) => update(s => {
  const run = { id: 'run-' + start.requestId, requestId: start.requestId, state, startedAt: new Date().toISOString(), agent: 'claude', ...more }
  const session = s.agentSessions.find(x => x.id === start.sessionId) ?? { id: start.sessionId, issue: ISSUE, document: null, documents: [], project: null, title: 'Lease', creator: s.session.me, createdAt: run.startedAt, agent: 'claude', sessionId: null, plan: null, sources: [], runs: [], activities: [] }
  return { agentSessions: [{ ...session, runs: [...session.runs.filter(old => old.id !== run.id), run] }, ...s.agentSessions.filter(x => x.id !== start.sessionId)] } as Partial<ReturnType<typeof getState>>
})
const memoForm = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('group', { name: MEMO }))
const startMemo = async (canvasElement: HTMLElement) => {
  const form = await openOn(canvasElement, MEMO)
  await fill(form, 'Email thread', THREAD)
  await fill(form, 'Reader', 'Finance director')
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
}

export const SameAgain = story('Issue, the same tool with the same inputs starts again once the first is done', PAGE, async ({ canvasElement }) => {
  await startMemo(canvasElement)
  await waitFor(() => expect(server.starts).toHaveLength(1))
  arrives('done', server.starts[0]!)
  await startMemo(canvasElement)
  await waitFor(() => expect(server.starts).toHaveLength(2))
  arrives('done', server.starts[1]!)
  await startMemo(canvasElement)
  await waitFor(() => expect(server.starts).toHaveLength(3))
  await expect(new Set(server.starts.map(sent => sent.requestId)).size).toBe(3)
})

export const LostStart = story('Issue, inputs edited after a lost start stay when that start turns out to have arrived', PAGE, async ({ canvasElement }) => {
  server.answer = lost
  await startMemo(canvasElement)
  let form = await memoForm(canvasElement)
  await form.findByRole('button', { name: 'Try again' })
  await fill(form, 'Reader', 'The board')
  arrives('running', server.starts[0]!)
  await working(canvasElement)
  arrives('done', server.starts[0]!)
  form = await memoForm(canvasElement)
  await expect(form.getByLabelText('Reader')).toHaveValue('The board')
  await userEvent.click(form.getByRole('button', { name: /^(Start|Try again)$/ }))
  await waitFor(() => expect(server.starts).toHaveLength(2))
  arrives('done', server.starts[1]!)
  await waitFor(() => expect(getState().composerDrafts[`comment:${ISSUE}:tool`] ?? '').toBe(''))
  await expect(within(canvasElement).queryByRole('group', { name: MEMO })).toBeNull()
})

export const StopOnce = story('Issue, one press of Stop ends a lost start, also after changed inputs were sent', PAGE, async ({ canvasElement }) => {
  server.answer = lost
  await startMemo(canvasElement)
  await fill(await memoForm(canvasElement), 'Reader', 'The board')
  server.answer = () => Promise.reject(Object.assign(new Error('Legan is still working on this.'), { code: 'session_busy', status: 409 }))
  await tryAgain(canvasElement)
  await waitFor(() => expect(server.starts).toHaveLength(2))
  await (await memoForm(canvasElement)).findByRole('alert')
  arrives('running', server.starts[0]!)
  const line = (await working(canvasElement)).closest<HTMLElement>('[role=status]')!
  await userEvent.click(within(line).getByRole('button', { name: 'Stop' }))
  await waitFor(() => expect(server.stops).toEqual(['run-' + server.starts[0]!.requestId]))
  arrives('stopped', server.starts[0]!)
  await expect((await memoForm(canvasElement)).getByLabelText('Reader')).toHaveValue('The board')
})

export const TemplateUndo = story('New issue, an issue template gives a tool’s inputs back on Undo', LIST, async ({ canvasElement }) => {
  const template = getState().templates.find(t => t.type === 'issue' && !t.team) ?? getState().templates.find(t => t.type === 'issue')!
  const dialog = await composeWith(canvasElement, MEMO)
  await fill(dialog, 'Issue title', 'Lift dates')
  await fill(dialog, 'Email thread', THREAD)
  await attach(dialog, 'Costs.xlsx')
  await userEvent.click(dialog.getByRole('button', { name: 'Templates' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: template.name }))
  await expect(await dialog.findByRole('textbox', { name: 'Description' })).toHaveValue(template.body)
  await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  await expect(await dialog.findByLabelText('Email thread')).toHaveValue(THREAD)
  await expect(dialog.getByRole('button', { name: 'Remove Costs.xlsx' })).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: 'Issue title' })).toHaveValue('Lift dates')
})

export const ChatFile = story('New issue, a chat does not wait for the file of an open tool', LIST, async ({ canvasElement }) => {
  const dialog = await composeWith(canvasElement, MEMO)
  let uploaded = () => {}
  server.uploaded = new Promise(done => { uploaded = done })
  await attach(dialog, 'Thread.eml')
  await create(dialog)
  await expect(server.starts).toHaveLength(0)
  await userEvent.click(dialog.getByRole('tab', { name: 'Chat' }))
  await userEvent.click(await dialog.findByLabelText('Ask about your work…'))
  await userEvent.paste('What does the lease say?')
  await userEvent.click(dialog.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New issue' })).toBeNull())
  uploaded()
})

export const UndoUpload = story('Issue, a file sent while its inputs were discarded comes back ready', PAGE, async ({ canvasElement }) => {
  let form = await openOn(canvasElement, MEMO)
  await fill(form, 'Reader', 'Finance director')
  let uploaded = () => {}
  server.uploaded = new Promise(done => { uploaded = done })
  await attach(form, 'Thread.eml')
  await userEvent.click(form.getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(within(canvasElement).queryByRole('group', { name: MEMO })).toBeNull())
  uploaded()
  await new Promise(resolve => setTimeout(resolve, 50))
  await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  form = await memoForm(canvasElement)
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  await waitFor(() => expect(server.starts.map(sent => sent.files?.map(file => file.fileId))).toEqual([['file-1']]))
})

export const AfterBuild = story('Issue, a tool opens clean after a Build that did not start', PAGE, async ({ canvasElement }) => {
  const form = await openOn(canvasElement, MEMO)
  await expect(form.queryByRole('alert')).toBeNull()
  await expect(form.getByRole('button', { name: 'Start' })).toBeVisible()
}, () => update({ pendingWork: { 'ses-build': { input: { requestId: 'req-build', sessionId: 'ses-build', issueId: ISSUE, message: null }, at: new Date().toISOString(), error: OFFLINE } } } as Partial<ReturnType<typeof getState>>))

const MAIL = 'From: Mai Tran, 12 Jan\nThe lift certificate is late. We can deliver by 6 March.'
const cameByMail = () => update(s => ({ issues: s.issues.map(issue => (issue.id === ISSUE ? { ...issue, description: MAIL, outside: true as const } : issue)) }))
export const Mail = story('Issue that came by mail, the tool points to its text', PAGE, async ({ canvasElement }) => {
  const form = await openOn(canvasElement, MEMO)
  await expect(form.getByLabelText('Email thread')).toHaveValue('')
  await userEvent.click(form.getByRole('button', { name: 'Remove This issue’s text' }))
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  await expect(await form.findByText('Paste the email thread or attach it.')).toBeVisible()
  await userEvent.click(form.getByRole('button', { name: 'Cancel' }))
  const again = await openOn(canvasElement, MEMO)
  await expect(again.getByText('This issue’s text')).toBeVisible()
  await waitFor(() => expect(again.getByLabelText('Reader')).toHaveFocus())
  await fill(again, 'Reader', 'Finance director')
}, cameByMail)

export const MailStart = story('Issue that came by mail, the start holds none of the mail’s words', PAGE, async context => {
  await Mail.play!(context)
  await userEvent.click((await memoForm(context.canvasElement)).getByRole('button', { name: 'Start' }))
  await waitFor(() => expect(server.starts.map(sent => sent.message)).toEqual([`${MEMO}\n\nEmail thread: the text of this issue\n\nReader: Finance director`]))
}, cameByMail)

const BEFORE_TOOL: Input = { requestId: 'before-tool', sessionId: SESSION, message: 'Read the mail' }
export const MailWorking = story('Issue that came by mail, a tool waits for the work that runs, and Stop makes room for it', PAGE, async ({ canvasElement }) => {
  const c = within(canvasElement)
  const line = (await working(canvasElement)).closest<HTMLElement>('[role=status]')!
  for (const name of ['Use a tool', 'Build']) await expect(c.queryByRole('button', { name })).toBeNull()
  await expect(server.starts).toHaveLength(0)
  await userEvent.click(within(line).getByRole('button', { name: 'Stop' }))
  await waitFor(() => expect(server.stops).toEqual(['run-before-tool']))
  arrives('stopped', BEFORE_TOOL)

  const form = await openOn(canvasElement, MEMO)
  await expect(c.queryByText('Legan is working on this issue.')).toBeNull()
  await expect(form.getByText('This issue’s text')).toBeVisible()
  await fill(form, 'Reader', 'Finance director')
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  await working(canvasElement)
  await expect(server.starts.map(({ sessionId, tool, message }) => ({ sessionId, tool, message }))).toEqual([{ sessionId: SESSION, tool: { id: 'client-memo' }, message: `${MEMO}\n\nEmail thread: the text of this issue\n\nReader: Finance director` }])
}, () => {
  cameByMail()
  arrives('running', BEFORE_TOOL)
})

export const LetterFromMail = story('Issue that came by mail, a công văn starts from its text', PAGE, async ({ canvasElement }) => {
  const form = await openOn(canvasElement, LETTER)
  await expect(form.getByText('This issue’s text')).toBeVisible()
  await fill(form, 'Recipient', RECIPIENT)
  await fill(form, 'Signer and title', SIGNER)
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  await working(canvasElement)
  await expect(server.starts.map(({ issueId, tool, message }) => [issueId, tool, message])).toEqual([[ISSUE, { id: 'cong-van' }, `${LETTER}\n\nRecipient: ${RECIPIENT}\n\nWhat the letter must say: the text of this issue\n\nSigner and title: ${SIGNER}`]])
}, () => update(s => ({ issues: s.issues.map(issue => (issue.id === ISSUE ? { ...issue, description: MAIL, outside: true as const } : issue)) })))

export const RecordFromMail = story('Issue that came by mail, a meeting record points to its text', PAGE, async ({ canvasElement }) => {
  const form = await openOn(canvasElement, RECORD)
  await expect(form.getByLabelText('Meeting notes')).toHaveValue('')
  await expect(form.getByText('This issue’s text')).toBeVisible()
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  await waitFor(() => expect(server.starts.map(sent => [sent.tool, sent.message])).toEqual([[{ id: 'meeting-record' }, `${RECORD}\n\nMeeting notes: the text of this issue`]]))
}, () => update(s => ({ issues: s.issues.map(issue => (issue.id === ISSUE ? { ...issue, description: MAIL, outside: true as const } : issue)) })))

export const FromMail = story('New issue from someone else’s comment, the text stays the issue’s own', LIST, async ({ canvasElement }) => {
  await compose(canvasElement)
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New issue' })).toBeNull())
  actions.newIssue!({ team: 'mkt', description: MAIL, outside: true })
  const dialog = within(await screen.findByRole('dialog', { name: 'New issue' }))
  await userEvent.click(dialog.getByRole('button', { name: 'Templates' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: new RegExp(MEMO) }))
  await expect(await dialog.findByText('This issue’s text')).toBeVisible()
  await fill(dialog, 'Reader', 'Finance director')
  await create(dialog)
  const sent = await startedFrom(canvasElement)
  await expect(sent.message).not.toContain('lift certificate')
  await expect(getState().issues.find(issue => issue.id === sent.issueId)).toMatchObject({ description: MAIL, outside: true })
})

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

const accent = () => {
  const probe = document.body.appendChild(Object.assign(document.createElement('i'), { style: 'color: var(--accent)' }))
  const { color } = getComputedStyle(probe)
  probe.remove()
  return color
}
const lands = (find: () => HTMLElement) => {
  const colour = accent()
  return waitFor(() => {
    const at = find()
    expect(at).toHaveFocus()
    const { outlineStyle, outlineColor, boxShadow } = getComputedStyle(at)
    const field = at.matches('input, textarea')
    expect(field ? boxShadow : `${outlineStyle} ${outlineColor}`, 'the person sees where they are').toContain(field ? colour : `solid ${colour}`)
  })
}
const pick = async (search: string, name: string) => {
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(screen.getByRole('textbox', { name: search })).toHaveFocus())
  await userEvent.keyboard(name)
  await waitFor(() => expect(screen.getAllByRole('menuitemradio').map(item => item.textContent.trim())).toEqual([name]))
  await userEvent.keyboard('{Enter}')
}
const pickFile = async (dialog: Scope, name: string) => {
  const input = dialog.getByLabelText('Attach source files') as HTMLInputElement
  const opened = new Promise<void>(resolve => input.addEventListener('click', e => { e.preventDefault(); resolve() }, { once: true }))
  await userEvent.keyboard('{Enter}')
  await opened
  const picked = new DataTransfer()
  picked.items.add(new File(['Row 14'], name))
  input.files = picked.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await dialog.findByRole('button', { name: `Remove ${name}` })
}
const byKeys = (tool: string, search: string, sent: () => Partial<Input>, inputs: (dialog: Scope, next: (role: string, name: string, typed?: string) => Promise<void>) => Promise<void>) => story(`New issue, ${tool} with the keyboard only`, LIST, async ({ canvasElement }) => {
  const dialog = await compose(canvasElement)
  await userEvent.keyboard('{Control>}{Alt>}t{/Alt}{/Control}')
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Search tools and templates…' })).toHaveFocus())
  await userEvent.keyboard(search + '{Enter}')
  await inputs(dialog, async (role, name, typed) => {
    await userEvent.tab()
    await lands(() => dialog.getByRole(role, { name }))
    if (typed) await userEvent.keyboard(typed)
  })
  await userEvent.keyboard('{Control>}{Enter}{/Control}')
  await expect(await startedFrom(canvasElement)).toMatchObject(sent())
})

export const BriefKeys = byKeys(BRIEF, 'brief from', () => ({ tool: { id: 'one-page-brief' }, files: [{ fileId: 'file-1' }], message: `${BRIEF}\n\nSource file: Lease review.pdf\n\nReader: Finance director\n\nDecision to make: Should we renew the lease?` }), async (dialog, next) => {
  await lands(() => dialog.getByRole('button', { name: 'Attach file' }))
  await pickFile(dialog, 'Lease review.pdf')
  await lands(() => dialog.getByRole('button', { name: 'Attach file' }))
  await next('button', 'Remove Lease review.pdf')
  await next('textbox', 'Reader', 'Finance director')
  await next('textbox', 'Decision to make', 'Should we renew the lease?')
})

const firstTemplate = () => getState().documentTemplates[0]!
export const ProposalKeys = byKeys(PROPOSAL, 'proposal from', () => ({ tool: { id: 'proposal', template: firstTemplate().id }, message: `${PROPOSAL}\n\nDocument template: ${firstTemplate().name}\n\nClient notes: Two workshops\n\nScope and limits: Training only\n\nFees: $4,800` }), async (dialog, next) => {
  const { name } = firstTemplate()
  await lands(() => dialog.getByRole('button', { name: 'Choose template' }))
  await pick('Search templates…', name)
  await lands(() => dialog.getByRole('button', { name }))
  await next('textbox', 'Client notes', 'Two workshops')
  await next('button', 'Attach file')
  await next('textbox', 'Scope and limits', 'Training only')
  await next('textbox', 'Fees (optional)', '$4,800')
})

export const DeckKeys = byKeys(DECK, 'board deck', () => ({ tool: { id: 'board-deck' }, sources: ['doc-run-1'], message: `${DECK}\n\nReport: Land rights memo\n\nNumber of slides: 8\n\nDecisions for the board: Approve the budget` }), async (dialog, next) => {
  await lands(() => dialog.getByRole('button', { name: 'Attach file' }))
  await next('button', 'Choose Legan document')
  await pick('Search documents…', 'Land rights memo')
  await lands(() => dialog.getByRole('button', { name: 'Land rights memo' }))
  await next('button', 'Remove Land rights memo')
  await next('spinbutton', 'Number of slides', '{Control>}a{/Control}8')
  await next('textbox', 'Decisions for the board', 'Approve the budget')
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
  await vietnamese(await openOn(canvasElement, MEMO))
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
      if (el.matches('.menu-item-label')) await expect(el.scrollWidth, 'the name is not cut').toBeLessThanOrEqual(el.clientWidth)
    }
  },
})
export const Phone = phone('pages-office-tools--vietnamese', '.office-inputs', 'New issue, a tool at 320px')
export const PhoneIssue = phone('pages-office-tools--vietnamese-issue', '.iss-office', 'Issue, a tool at 320px')
export const PhoneNames = phone('pages-office-tools--long-names', '.menu-popup', 'Issue, long template names at 320px')

const outsideFile = (paid: boolean) => story(paid ? 'Issue, the cost is shown beside the file retry' : 'Issue, retry a file with the same inputs on a ready account', PAGE, async ({ canvasElement }) => {
  const name = anyAgent('outsideText')
  server.answer = () => Promise.reject(Object.assign(new Error(`Choose ${name} for this work, then run it again.`), { code: 'not_held', status: 409 }))
  const form = await openOn(canvasElement, MEMO)
  await fill(form, 'Email thread', THREAD)
  await fill(form, 'Reader', VI_READER)
  await attach(form, 'Costs.xlsx')
  await userEvent.click(form.getByRole('button', { name: 'Start' }))
  const refusedForm = () => within(within(canvasElement).getByRole('group', { name: MEMO }))
  const button = { name: `Run with ${name}` }
  const retry = await waitFor(() => refusedForm().getByRole('button', button))
  if (paid) {
    const cost = refusedForm().getByText('Charged per use.')
    await expect(cost).toBeVisible()
    await expect(cost.parentElement).toHaveTextContent(`${name}, API key. Charged per use.`)
    return
  }
  await waitFor(() => expect(within(canvasElement.querySelector<HTMLElement>('.iss-activity .ses-card')!).getByRole('button', button)).toBeVisible())
  server.answer = accepts
  await userEvent.click(retry)
  await waitFor(() => expect(server.starts).toHaveLength(2))
  const { files, message, tool } = server.starts[0]!
  await expect(server.starts[1]).toMatchObject({ files, message, tool, pick: { source: 'claude/mark/one' } })
}, () => update({
  computers: [{ id: 'desk', name: 'Desk', status: 'online', os: 'Linux', lastSeenAt: null, updateAvailable: false, runnerVersion: null, agents: [{ id: 'claude', name: anyAgent('outsideText'), version: '2.1.347', model: null }] }],
  agentAccounts: [{ id: 'one', machine: 'desk', agent: 'claude', method: paid ? 'api_key' : 'claude.ai', source: 'claude/mark/one', label: 'Plan', plan: null, state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null }],
}))

export const OutsideFile = outsideFile(false)
export const OutsideFilePaid = outsideFile(true)
