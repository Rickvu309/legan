import { useEffect } from 'react'
import type { ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../../lib/store.ts'
import { demoComputer } from '../../../lib/agent/computer.ts'
import { api } from '../../../lib/remote/index.ts'
import type { createApi } from '../../../lib/remote/index.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { addServerDocuments } from '../../workspace/documents/storySetups.ts'
import { extrasOf, keepExtras } from '../keptExtras.ts'
import { withQuote } from '../kit/quote.ts'
import { replyDraftKey, scriptRuns } from '../replies.ts'
import { icons } from '../../../design-system/index.ts'
import type { AgentSession } from '../../../../../shared/index.ts'

type WithRequestId = Parameters<ReturnType<typeof createApi>['runs']['start']>[0]

export default {
  title: 'Pages/Follow-up sources',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

type Sent = { requestId: string; sessionId?: unknown; sources?: unknown; files?: unknown }

type Server = { starts: Sent[]; answers: Sent[]; uploads: string[]; held: Promise<unknown> | null; refuseStart?: boolean }

type Scripted = NonNullable<Parameters<typeof scriptRuns>[0]>

const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()
const ID = 'story-follow'
const DOC = 'doc-run-1'
const ASK = 'Check the send date against the plan.'
const UPLOADED = 'file_story_upload'

const CHOICES = ['Keep Jan 15', 'Move it to Jan 19']

const followSession = ({ waiting = false, choices = false } = {}) => () => {
  addServerDocuments()
  update(s => ({
    computer: { ...demoComputer(), ...s.computer, status: 'online' },
    agentSessions: [{
      id: ID, issue: null, document: null, documents: [], project: null, title: 'Alert timing', creator: s.session.me,
      createdAt: ago(40), seenAt: ago(1), agent: 'claude', sessionId: ID, plan: null, folder: 'work-' + ID,
      runs: [{ id: ID + '-r1', state: waiting ? 'waiting_input' : 'done', startedAt: ago(40), ...(!waiting && { endedAt: ago(30) }), agent: 'claude', model: 'sonnet' }],
      activities: [
        { id: ID + '-ask', runId: ID + '-r1', at: ago(40), type: 'prompt', body: 'When should the alert email go out?' },
        waiting
          ? { id: ID + '-q', runId: ID + '-r1', at: ago(30), type: 'elicitation', body: 'Keep the send on Jan 15, or move it to Jan 19?', ...(choices && { choices: CHOICES }) }
          : { id: ID + '-end', runId: ID + '-r1', at: ago(30), type: 'response', body: 'Send it on Jan 15 at 9:00.' },
      ],
    }, ...s.agentSessions],
  }))
}

let server: Server | null = null

const followStory = (name: string, path: string, play: Story['play'], setup: () => string, decorators?: Story['decorators']): Story => ({
  ...page(path, { setup }),
  name,
  ...(decorators && { decorators }),
  beforeEach: () => {
    server = { starts: [], answers: [], uploads: [], held: null }
    scriptRuns({
      start: async (input: WithRequestId) => { server!.starts.push(input); if (server!.refuseStart) throw new Error('Try later.'); return { run: { id: ID + '-r2', requestId: input.requestId, state: 'queued' } } },
      answer: async (id: string, input: WithRequestId) => { server!.answers.push(input); return { run: { id, state: 'running' } } },
    } as unknown as Scripted)
    const files = api().files
    const upload = files.upload
    files.upload = async (file: Blob) => { server!.uploads.push((file as File).name); await server!.held; return { id: UPLOADED, name: (file as File).name, size: file.size, text: { status: 'ok', lineCount: 1 } } }
    return () => { scriptRuns(null); files.upload = upload }
  },
  play,
})

async function addBoth(scope: ReturnType<typeof within>) {
  await userEvent.click(scope.getByRole('button', { name: 'Add to chat' }))
  const menu = await screen.findByRole('menu')
  await userEvent.click(within(menu).getByRole('menuitemcheckbox', { name: /Land rights memo/ }))
  await userEvent.keyboard('{Escape}')
  await userEvent.upload(scope.getByLabelText('Upload files'), new File(['Jan 15'], 'Send dates.csv', { type: 'text/csv' }))
  await waitFor(() => expect(scope.getByText('Send dates.csv')).toBeVisible())
  await waitFor(() => expect(scope.getByText('Land rights memo')).toBeVisible())
}

const sentWithBoth = async () => {
  await waitFor(() => expect(server!.starts).toHaveLength(1))
  const [input] = server!.starts
  await expect(input!.sessionId).toBe(ID)
  await expect(input!.sources).toEqual([DOC])
  await expect(input!.files).toEqual([{ fileId: UPLOADED }])
}

const answeredWithBoth = async (text: string, more: { quote?: { run: string } } = {}) => {
  await waitFor(() => expect(server!.answers).toHaveLength(1))
  await expect(server!.answers[0]).toEqual({ requestId: server!.answers[0]!.requestId, text, ...more, sources: [DOC], addedByHand: [DOC], files: [{ fileId: UPLOADED }] })
  await expect(server!.starts).toHaveLength(0)
}

export const FollowUpSourcesWork = followStory('Follow-up sources, Work thread', '/workbench', async ({ canvasElement }) => {
  const c = within(canvasElement)
  const box = await c.findByRole('textbox', { name: 'Reply' })
  const pill = within(box.closest('.as-session') ?? canvasElement)
  await addBoth(pill)
  await userEvent.type(box, ASK + '{Enter}')
  await sentWithBoth()
  await waitFor(() => expect(c.queryByRole('group', { name: /files/ })).toBeNull())
  await waitFor(() => expect(c.getByText('Send dates.csv', { selector: '.as-bubble *' })).toBeVisible())
}, () => { followSession()(); return '/workbench/' + ID })

export const FollowUpSourcesPanel = followStory('Follow-up sources, agent panel', '/workbench', async () => {
  const root = within(await screen.findByRole('complementary', { name: 'Agent' }))
  const box = await root.findByRole('textbox', { name: /Reply to Legan/ })
  await addBoth(root)
  await userEvent.type(box, ASK + '{Enter}')
  await sentWithBoth()
}, () => {
  followSession()()
  update({ agentPanel: { key: 'panel-follow', path: '/projects', session: ID } })
  return '/projects'
})

export const FollowUpSourcesQuestion = followStory('Follow-up sources, a question waits for its answer', '/workbench', async ({ canvasElement }) => {
  const c = within(canvasElement)
  const box = await c.findByRole('textbox', { name: 'Reply' })
  const pill = within(box.closest('.as-session') ?? canvasElement)
  await addBoth(pill)
  await userEvent.type(box, 'Keep Jan 15.{Enter}')
  await answeredWithBoth('Keep Jan 15.')
  await waitFor(() => expect(c.getByText('Send dates.csv', { selector: '.as-bubble *' })).toBeVisible())
  await expect(pill.queryByRole('button', { name: 'Remove Send dates.csv' })).toBeNull()
  await expect(pill.queryByRole('button', { name: 'Remove Land rights memo' })).toBeNull()
}, () => { followSession({ waiting: true })(); return '/workbench/' + ID })

const QUOTED = { label: 'Alert timing', text: 'Send it on Jan 15 at 9:00.', runId: ID + '-r0' }

export const FollowUpSourcesQuoted = followStory('Follow-up sources, an answer with quoted words and a file names the run that wrote the words', '/workbench', async ({ canvasElement }) => {
  const c = within(canvasElement)
  const box = await c.findByRole('textbox', { name: 'Reply' })
  await addBoth(within(box.closest('.as-session') ?? canvasElement))
  await userEvent.type(box, 'Keep this.{Enter}')
  await answeredWithBoth(withQuote(QUOTED, 'Keep this.'), { quote: { run: QUOTED.runId } })
}, () => { followSession({ waiting: true })(); keepExtras(replyDraftKey(ID), { quote: QUOTED }); return '/workbench/' + ID })

const questionInPanel = (choices = false) => () => {
  followSession({ waiting: true, choices })()
  update({ agentPanel: { key: 'panel-follow', path: '/projects', session: ID } })
  return '/projects'
}

export const FollowUpSourcesQuestionPanel = followStory('Follow-up sources, a question in the agent panel is answered with a file', '/workbench', async () => {
  const root = within(await screen.findByRole('complementary', { name: 'Agent' }))
  const box = await root.findByRole('textbox', { name: /Reply to Legan/ })
  await addBoth(root)
  await userEvent.type(box, 'Keep Jan 15.{Enter}')
  await answeredWithBoth('Keep Jan 15.')
}, questionInPanel())

export const FollowUpSourcesChoice = followStory('Follow-up sources, a choice sends the choice and leaves the files in the box', '/workbench', async () => {
  const root = within(await screen.findByRole('complementary', { name: 'Agent' }))
  await root.findByRole('textbox', { name: /Reply to Legan/ })
  await addBoth(root)
  await userEvent.click(root.getByRole('button', { name: CHOICES[0]! }))
  await waitFor(() => expect(server!.answers).toHaveLength(1))
  await expect(server!.answers[0]).toEqual({ requestId: server!.answers[0]!.requestId, text: CHOICES[0] })
  await waitFor(() => expect(root.getByRole('button', { name: 'Remove Send dates.csv' })).toBeVisible())
  await waitFor(() => expect(root.getByRole('button', { name: 'Remove Land rights memo' })).toBeVisible())
}, questionInPanel(true))

const onPage = () => { followSession({ waiting: true, choices: true })(); return '/workbench/' + ID }
const changeChat = (change: (chat: AgentSession) => Partial<AgentSession>) => update(s => ({ agentSessions: s.agentSessions.map(x => (x.id === ID ? { ...x, ...change(x) } : x)) }))
const answerArrives = () => changeChat(x => ({
  runs: x.runs.map(run => ({ ...run, state: 'running' })),
  activities: [...x.activities, { id: ID + '-answer', runId: ID + '-r1', at: ago(0), type: 'prompt', body: CHOICES[0]! }],
}))
const pressKey = async (button: HTMLElement) => { button.focus(); await userEvent.keyboard('{Enter}') }

export const FollowUpSourcesChoicePage = followStory('Follow-up sources, the chat page offers the answers and keeps the keyboard in the reply box', '/workbench', async ({ canvasElement }) => {
  const c = within(canvasElement)
  const box = await c.findByRole('textbox', { name: 'Reply' })
  const pill = within(box.closest('.as-session') ?? canvasElement)
  await addBoth(pill)
  const answers = within(await c.findByRole('group', { name: 'Answers' }))
  await expect(answers.getAllByRole('button').map(button => button.textContent)).toEqual([...CHOICES, 'You decide'])
  await pressKey(answers.getByRole('button', { name: CHOICES[0]! }))
  await waitFor(() => expect(server!.answers).toHaveLength(1))
  await expect(server!.answers[0]).toEqual({ requestId: server!.answers[0]!.requestId, text: CHOICES[0] })
  answerArrives()
  await waitFor(() => expect(c.queryByRole('group', { name: 'Answers' })).toBeNull())
  await waitFor(() => expect(box).toHaveFocus())
  await waitFor(() => expect(pill.getByRole('button', { name: 'Remove Land rights memo' })).toBeVisible())
  for (const name of ['Remove Send dates.csv', 'Remove Land rights memo']) {
    await pressKey(await pill.findByRole('button', { name }))
    await waitFor(() => expect(pill.queryByRole('button', { name })).toBeNull())
    await waitFor(() => expect(box, name).toHaveFocus())
  }
}, onPage)

export const FollowUpSourcesChoiceElsewhere = followStory('Follow-up sources, an answer from another tab takes the answers away and leaves the focus alone', '/workbench', async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByRole('group', { name: 'Answers' })
  const details = c.getByRole('button', { name: 'Chat details' })
  details.focus()
  answerArrives()
  await waitFor(() => expect(c.queryByRole('group', { name: 'Answers' })).toBeNull())
  await new Promise(ok => setTimeout(ok, 100))
  await expect(details).toHaveFocus()
}, onPage)

export const FollowUpSourcesChoiceRead = followStory('Follow-up sources, the answers are a plain list on a chat that has ended', '/workbench', async ({ canvasElement }) => {
  const c = within(canvasElement)
  const onlyWords = async () => {
    await waitFor(() => expect(c.queryByRole('button', { name: CHOICES[0]! })).toBeNull())
    await expect(within(c.getByRole('list', { name: 'Answers' })).getAllByRole('listitem').map(item => item.textContent)).toEqual(CHOICES)
  }
  await c.findByRole('button', { name: CHOICES[0]! })
  const { creator } = getState().agentSessions.find(x => x.id === ID)!
  changeChat(() => ({ creator: 'ln' }))
  await onlyWords()
  await expect(c.queryByRole('button', { name: 'Reply to this question' })).toBeNull()
  changeChat(() => ({ creator: creator! }))
  await c.findByRole('button', { name: CHOICES[0]! })
  changeChat(x => ({ runs: x.runs.map(run => ({ ...run, state: 'stopped', endedAt: ago(1) })) }))
  await onlyWords()
}, onPage)

const inFactory = (build: boolean) => () => {
  followSession({ waiting: true })()
  update(s => ({
    agentSessions: s.agentSessions.map(x => (x.id === ID ? { ...x, project: 'invoices' } : x)),
    agentRuns: [{ id: ID + '-r1', session: ID, state: 'waiting_input', ...(build && { work: { action: 'build', order: 'wo-1', key: 'WO-1', attempt: 1 } }) } as unknown as NonNullable<typeof s.agentRuns>[number], ...(s.agentRuns ?? [])],
    agentPanel: { key: 'panel-follow', path: '/requirement/REQ-1', session: ID, project: 'invoices' },
  }))
  return '/requirement/REQ-1'
}

const answersInFactory = async (sources?: string[]) => {
  const root = within(await screen.findByRole('complementary', { name: 'Agent' }))
  await userEvent.type(await root.findByRole('textbox'), 'As REQ-1 says.{Enter}')
  await waitFor(() => expect(server!.answers).toHaveLength(1))
  await expect(server!.answers[0]).toEqual({ requestId: server!.answers[0]!.requestId, text: 'As REQ-1 says.', ...(sources && { sources }) })
}

export const FollowUpSourcesFactoryAnswer = followStory('Follow-up sources, a record named in an answer in a Factory chat goes with it', '/requirement/REQ-1',
  () => answersInFactory([getState().requirements!.find(one => one.key === 'REQ-1')!.id]), inFactory(false))

export const FollowUpSourcesFactoryBuild = followStory('Follow-up sources, an answer to a build is the words alone', '/requirement/REQ-1', () => answersInFactory(), inFactory(true))

export const FollowUpSourcesQuestionStill = followStory('Follow-up sources, a question with a file added, still', '/workbench', undefined,
  () => { followSession({ waiting: true })(); return '/workbench/' + ID }, [Story => <AddedStill scope=".as-session"><Story /></AddedStill>])

export const FollowUpSourcesUploading = followStory('Follow-up sources, Enter waits for an upload', '/workbench', async ({ canvasElement }) => {
  const c = within(canvasElement)
  let finish!: (value?: unknown) => void
  server!.held = new Promise(ok => { finish = ok })
  const box = await c.findByRole('textbox', { name: 'Reply' })
  const pill = within(box.closest('.as-session') ?? canvasElement)
  await userEvent.upload(pill.getByLabelText('Upload files'), new File(['Jan 15'], 'Send dates.csv', { type: 'text/csv' }))
  await waitFor(() => expect(pill.getByText(/Uploading/)).toBeVisible())
  await userEvent.type(box, ASK + '{Enter}')
  await new Promise(ok => setTimeout(ok, 100))
  await expect(server!.starts).toHaveLength(0)
  await expect(box).toHaveValue(ASK)
  finish()
  await waitFor(() => expect(pill.queryByText(/Uploading/)).toBeNull())
  await userEvent.type(box, '{Enter}')
  await waitFor(() => expect(server!.starts).toHaveLength(1))
  await expect(server!.starts[0]!.files).toEqual([{ fileId: UPLOADED }])
}, () => { followSession()(); return '/workbench/' + ID })

const whenFound = <T,>(find: () => T | null | undefined, then: (found: T) => void) => {
  let stop = false
  const look = () => {
    if (stop) return
    const found = find()
    if (found) then(found)
    else setTimeout(look, 50)
  }
  look()
  return () => { stop = true }
}

function AddedStill({ scope, children }: { scope: string; children: ReactNode }) {
  useEffect(() => {
    const inScope = <E extends Element,>(selector: string) => document.querySelector<E>(scope + ' ' + selector)
    let stops: (() => void)[] = []
    stops.push(whenFound(() => inScope<HTMLElement>('[aria-label="Add to chat"]:not([disabled])'), button => {
      button.click()
      stops.push(whenFound(() => [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')].find(i => i.textContent!.includes('Land rights memo')), item => {
        item.click()
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        const input = inScope<HTMLInputElement>('input[aria-label="Upload files"]')!
        const data = new DataTransfer()
        data.items.add(new File(['Jan 15'], 'Send dates.csv', { type: 'text/csv' }))
        input.files = data.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
      }))
    }))
    return () => stops.forEach(stop => stop())
  }, [scope])
  return children
}

export const FollowUpSourcesWorkStill = followStory('Follow-up sources, Work thread, added, still', '/workbench', undefined,
  () => { followSession()(); return '/workbench/' + ID }, [Story => <AddedStill scope=".as-session"><Story /></AddedStill>])

export const FollowUpSourcesPanelStill = followStory('Follow-up sources, agent panel, added, still', '/workbench', undefined, () => {
  followSession()()
  update({ agentPanel: { key: 'panel-follow', path: '/projects', session: ID } })
  return '/projects'
}, [Story => <AddedStill scope="#legan-agent"><Story /></AddedStill>])

const drawing = (el: Element | null) => el!.getElementsByTagName('svg')[0]!.innerHTML
const registered = (name: keyof typeof icons) => {
  const box = document.createElement('div')
  box.innerHTML = icons[name] ?? '<svg></svg>'
  return (box.firstChild as Element).innerHTML
}

export const FollowUpSourcesDeckMark = followStory('Follow-up sources, a deck wears the deck mark', '/workbench', async ({ canvasElement }) => {
  const c = within(canvasElement)
  const box = await c.findByRole('textbox', { name: 'Reply' })
  const pill = within(box.closest('.as-session') ?? canvasElement)
  await userEvent.click(pill.getByRole('button', { name: 'Add to chat' }))
  const menu = within(await screen.findByRole('menu'))
  const deck = menu.getByRole('menuitemcheckbox', { name: /Land review deck/ })
  await expect(drawing(deck)).toBe(registered('deck'))
  const report = menu.getByRole('menuitemcheckbox', { name: /Land rights memo/ })
  await expect(drawing(report)).toBe(registered('docRow'))
  await userEvent.click(deck)
  await userEvent.click(report)
  await userEvent.keyboard('{Escape}')
  const chip = (await pill.findByText('Land review deck')).closest('.reslink')
  await expect(drawing(chip)).toBe(registered('deck'))
  await expect(drawing((await pill.findByText('Land rights memo')).closest('.reslink'))).toBe(registered('docRow'))
}, () => { followSession()(); return '/workbench/' + ID })

export const FollowUpSourcesSessionMarks = followStory('Follow-up sources, a session lists a report and a deck by kind', '/workbench', async ({ canvasElement }) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Chat details' }))
  const sources = within(await screen.findByRole('region', { name: 'Sources' }))
  await expect(drawing((await sources.findByText('Land rights memo')).closest('.reslink'))).toBe(registered('docRow'))
  await expect(drawing(sources.getByText('Land review deck').closest('.reslink'))).toBe(registered('deck'))
}, () => {
  followSession()()
  update(s => ({ agentSessions: s.agentSessions.map(x => x.id === ID ? { ...x, sources: [DOC, 'deck-run-1'] } : x) }))
  return '/workbench/' + ID
})

export const FollowUpSourcesTooLarge = followStory('Follow-up sources, a file over 50 MB is refused before it is sent', '/workbench', async ({ canvasElement }) => {
  const c = within(canvasElement)
  const box = await c.findByRole('textbox', { name: 'Reply' })
  const pill = within(box.closest('.as-session') ?? canvasElement)
  const film = Object.defineProperty(new File(['Jan 15'], 'Site visit.pdf', { type: 'application/pdf' }), 'size', { value: 50 * 1024 * 1024 + 1 })
  await userEvent.upload(pill.getByLabelText('Upload files'), [film, new File(['Jan 15'], 'Send dates.csv', { type: 'text/csv' })])
  const refused = (await pill.findByText('Site visit.pdf')).closest('.reslink')
  await expect(refused).toHaveTextContent('It’s larger than 50 MB.')
  await waitFor(() => expect(pill.getByText('Send dates.csv')).toBeVisible())
  await waitFor(() => expect(pill.queryByText(/Uploading/)).toBeNull())
  await expect(server!.uploads).toEqual(['Send dates.csv'])
}, () => { followSession()(); return '/workbench/' + ID })

function MenuOpenStill({ scope, children }: { scope: string; children: ReactNode }) {
  useEffect(() => whenFound(() => document.querySelector<HTMLElement>(scope + ' [aria-label="Add to chat"]:not([disabled])'), button => button.click()), [scope])
  return children
}

export const FollowUpSourcesMenuStill = followStory('Follow-up sources, Work thread, Add to chat open, still', '/workbench', undefined,
  () => { followSession()(); return '/workbench/' + ID }, [Story => <MenuOpenStill scope=".as-session"><Story /></MenuOpenStill>])

const DECK = 'deck-run-1'
const ISSUE = 'ADV-84'

async function pickMemo(scope: ReturnType<typeof within>) {
  await userEvent.click(await scope.findByRole('button', { name: 'Add to chat' }))
  await userEvent.click(within(await screen.findByRole('menu')).getByRole('menuitemcheckbox', { name: /Land rights memo/ }))
  await userEvent.keyboard('{Escape}')
  await scope.findByRole('button', { name: 'Remove Land rights memo' })
}

const withPageSource = () => {
  followSession()()
  update({ workDraft: { sources: [DECK] } })
  return '/workbench'
}

const continueIssue = () => {
  withPageSource()
  update(s => ({ agentSessions: s.agentSessions.map(x => x.id === ID ? { ...x, issue: ISSUE } : x) }))
  return '/workbench?issue=' + ISSUE
}

async function startWithoutText(canvasElement: HTMLElement, pick: boolean, refuse: boolean) {
  const c = within(canvasElement)
  await c.findByRole('button', { name: 'Remove Land review deck' })
  if (pick) await pickMemo(c)
  server!.refuseStart = refuse
  await userEvent.click(await c.findByRole('button', { name: 'Continue chat' }))
  await waitFor(() => expect(server!.starts).toHaveLength(1))
  await expect(server!.starts[0]).toMatchObject({ sessionId: ID, message: null, sources: pick ? [DECK, DOC] : [DECK] })
  if (refuse) await screen.findByText('Try later.')
  server!.refuseStart = false
  return c.findByRole('textbox', { name: 'Reply' })
}

export const FollowUpSourcesBarePicked = followStory('Follow-up sources, a start without text puts only the picked document back as a pick', '/workbench', async ({ canvasElement }) => {
  const box = await startWithoutText(canvasElement, true, true)
  await expect(server!.starts[0]).toMatchObject({ addedByHand: [DOC] })
  await expect(extrasOf(replyDraftKey(ID))).toMatchObject({ sources: [DECK, DOC], addedByHand: [DOC] })
  await userEvent.type(box, ASK + '{Enter}')
  await waitFor(() => expect(server!.starts[1]).toMatchObject({ sources: [DECK, DOC], addedByHand: [DOC] }))
}, continueIssue)

export const FollowUpSourcesBarePage = followStory('Follow-up sources, a start without text leaves the page document unmarked in the box', '/workbench', async ({ canvasElement }) => {
  const box = await startWithoutText(canvasElement, false, true)
  await expect(server!.starts[0]).not.toHaveProperty('addedByHand')
  await expect(extrasOf(replyDraftKey(ID))).toEqual({ sources: [DECK], quote: null })
  await userEvent.type(box, ASK + '{Enter}')
  await waitFor(() => expect(server!.starts[1]).toMatchObject({ sources: [DECK] }))
  await expect(server!.starts[1]).not.toHaveProperty('addedByHand')
}, continueIssue)

export const FollowUpSourcesBareTaken = followStory('Follow-up sources, a sent start leaves the picks already in the box', '/workbench', async ({ canvasElement }) => {
  const box = await startWithoutText(canvasElement, false, false)
  await waitFor(() => expect(extrasOf(replyDraftKey(ID))).toEqual({ sources: [DOC], addedByHand: [DOC], quote: null }))
  await userEvent.type(box, ASK + '{Enter}')
  await waitFor(() => expect(server!.starts[1]).toMatchObject({ sources: [DOC], addedByHand: [DOC] }))
}, () => {
  const path = continueIssue()
  keepExtras(replyDraftKey(ID), { sources: [DOC], addedByHand: [DOC] })
  return path
})

export const FollowUpSourcesNewWork = followStory('Follow-up sources, starting work beside a page chip marks only the new pick', '/workbench', async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByRole('button', { name: 'Remove Land review deck' })
  await pickMemo(c)
  await userEvent.type(c.getByRole('textbox', { name: 'Message Legan' }), ASK + '{Enter}')
  await waitFor(() => expect(server!.starts[0]).toMatchObject({ sources: [DECK, DOC], addedByHand: [DOC] }))
}, withPageSource)

export const FollowUpSourcesPanelPicks = followStory('Follow-up sources, the panel sends a picked document beside its page context', '/projects', async () => {
  const panel = within(await screen.findByRole('complementary', { name: 'Agent' }))
  await panel.findByRole('button', { name: 'Remove Land review deck' })
  await pickMemo(panel)
  await userEvent.type(panel.getByRole('textbox', { name: 'Ask Legan' }), ASK + '{Enter}')
  await waitFor(() => expect(server!.starts[0]).toMatchObject({ sources: [DECK, DOC], addedByHand: [DOC] }))
}, () => {
  followSession()()
  update({ agentPanel: { key: 'panel-picks', path: '/projects', sources: [DECK] } })
  return '/projects'
})

export const FollowUpSourcesPickedAgain = followStory('Follow-up sources, a removed page chip counts when picked again', '/workbench', async ({ canvasElement }) => {
  const c = within(canvasElement)
  const box = await c.findByRole('textbox', { name: 'Reply' })
  const pill = within(box.closest('.as-session') ?? canvasElement)
  await userEvent.click(await pill.findByRole('button', { name: 'Remove Land rights memo' }))
  await pickMemo(pill)
  await userEvent.type(box, ASK + '{Enter}')
  await waitFor(() => expect(server!.starts[0]).toMatchObject({ sources: [DECK, DOC], addedByHand: [DOC] }))
}, () => {
  followSession()()
  keepExtras(replyDraftKey(ID), { sources: [DOC, DECK] })
  return '/workbench/' + ID
})
