import type { Decorator, Meta, StoryObj } from '@storybook/react-vite'
import { useEffect, useState } from 'react'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../lib/store.ts'
import type { AppState } from '../../lib/store.ts'
import { getRoute, navigate } from '../../lib/router.ts'
import { emptyComputer } from '../../lib/agent/computer.ts'
import { assemble } from '../../lib/remote/testing/records.ts'
import { frameReady, inFrame, page, pageParameters, pressing } from '../StoryPage.tsx'
import { actions } from '../../shell/actions.ts'
import { api } from '../../lib/remote/index.ts'
import { icons, toast } from '../../design-system/index.ts'
import { fileNote, formatSize } from '../../lib/files/files.ts'
import type { ActivityFile, ActivityItem, AgentRun, AgentSession, Computer, Delivery, IssueFile, Person, Project, RunState, SessionActivity, SessionRun, Synced, SyncedKey } from '../../../../shared/index.ts'

const drawing = (el: Element) => el.getElementsByTagName('svg')[0]!.innerHTML
const ring = (el: Element) => el.getElementsByTagName('circle')[0]?.outerHTML
const registered = (name: keyof typeof icons) => {
  const box = document.createElement('div')
  box.innerHTML = icons[name] ?? '<svg></svg>'
  return (box.firstChild as Element).innerHTML
}

const box = (el: Element) => el.getBoundingClientRect()
const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
const replyBox = (panel: Element) => panel.getElementsByClassName('ap-foot')[0]!
const toastCard = (text: Element) => text.closest('.toast')!

const meta = {
  title: 'Pages/Issue',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ID = 'CL-31'
const MAIL = 'in_story_mail'
const CHAT = 'in_story_chat'
const BRIEF = 'run_story_brief'
const BUDGET = 'run_story_budget'
const SESSION = 'ch-' + MAIL
const DOC = 'doc-' + BRIEF
const TITLE = 'Tax alert brief for Northwind'
const at = (h: number, m: number, s = 0) => new Date(2026, 11, 15, h, m, s).toISOString()
const email = { kind: 'email', from: 'ana@northwind.co', name: 'Ana Ruiz' }
const telegram = { kind: 'telegram', from: '@anaruiz', name: 'Ana Ruiz' }
const FOLLOW_UP = 'Can you add a budget line? We have $12k for the launch.'
const step = (run: string, n: number, label: string, detail: string, when: string) => ({ id: `${run}:s${n}`, runId: run, at: when, type: 'action', action: { tool: 'Read', label, detail, state: 'done' } })

const briefDone = 'The brief is ready: one page, written to be read on a phone.\n\nIt covers the launch date, the three messages Northwind asked for, and who signs off.'
const budgetDone = 'Added a **Budget** section with the $12k split across email, social and the launch event.'

function channelRecords(team: string) {
  return [
    {
      collection: 'issues', id: ID, data: {
        team, title: TITLE, description: 'Hi Legan,\n\nCan you turn the attached notes into a one-page brief for the client tax alert? Keep it short, Northwind reads it on the phone.\n\nThanks,\nAna',
        status: 'triage', priority: 'none', assignee: null, creator: null, labels: [], project: null, due: null, dueFull: null, dueSort: null, dueDate: null,
        parent: null, subscribed: true, createdAt: at(9, 0), source: { ...email, message: MAIL, at: at(9, 0) },
      },
    },
    {
      collection: 'activity', id: 'act-' + MAIL, data: {
        issue: ID, kind: 'event', who: null, text: 'created the issue from an email', at: at(9, 0),
        attach: [{ fileId: 'file_story_notes', path: 'inputs/launch-notes.pdf', name: 'launch-notes.pdf' }], source: email,
      },
    },
    {
      collection: 'agentSessions', id: SESSION, data: {
        issue: ID, document: DOC, project: null, title: TITLE, agent: 'claude', createdAt: at(9, 0, 5), sources: [], plan: null, sessionId: 'story-channel', folder: 'work-' + SESSION,
        runs: [
          { id: BRIEF, state: 'done', startedAt: at(9, 0, 5), endedAt: at(9, 6), agent: 'claude', model: 'sonnet' },
          { id: BUDGET, state: 'done', startedAt: at(9, 20, 5), endedAt: at(9, 24), agent: 'claude', model: 'sonnet' },
        ],
        activities: [
          { id: `${BRIEF}:t1`, runId: BRIEF, at: at(9, 1), type: 'thought', body: 'I’ll read Ana’s notes, then write the brief as report.md.' },
          step(BRIEF, 1, 'Read launch-notes.pdf', 'inputs', at(9, 1)),
          step(BRIEF, 2, 'Wrote report.md', '42 lines', at(9, 5)),
          { id: BRIEF + '-end', runId: BRIEF, at: at(9, 6), type: 'response', body: briefDone },
          { id: BUDGET + '-ask', runId: BUDGET, at: at(9, 20, 5), type: 'prompt', body: FOLLOW_UP, files: ['budget.xlsx'] },
          step(BUDGET, 1, 'Read budget.xlsx', 'inputs', at(9, 21)),
          step(BUDGET, 2, 'Edited report.md', '+9 lines', at(9, 23)),
          { id: BUDGET + '-end', runId: BUDGET, at: at(9, 24), type: 'response', body: budgetDone },
        ],
      },
    },
    {
      collection: 'documents', id: DOC, data: {
        title: TITLE, owner: null, pinned: false, issue: ID, project: null, team, draft: false, createdBy: 'legan', updatedAt: at(9, 24), updatedBy: 'legan',
        body: [
          { type: 'p', id: 'b1', text: 'Northwind launches on January 20. This page is what everyone signs off on.' },
          { type: 'h', level: 2, id: 'b2', text: 'Budget' },
          { type: 'p', id: 'b3', text: '$12k: email $4k, social $5k, launch event $3k.' },
        ],
      },
    },
    { collection: 'activity', id: 'act-' + BRIEF, data: { issue: ID, kind: 'comment', who: 'legan', text: briefDone, at: at(9, 6), replies: [], attach: [], session: SESSION, run: BRIEF } },
    {
      collection: 'activity', id: `act-${BRIEF}-document`, data: {
        issue: ID, kind: 'comment', who: 'legan', text: `Legan made the document “${TITLE}” for this work item.`, at: at(9, 6, 2), replies: [], attach: [], session: SESSION, run: BRIEF, document: DOC, version: 1,
      },
    },
    {
      collection: 'activity', id: 'act-' + CHAT, data: {
        issue: ID, kind: 'comment', who: null, text: FOLLOW_UP, at: at(9, 20), replies: [],
        attach: [{ fileId: 'file_story_budget', path: 'inputs/budget.xlsx', name: 'budget.xlsx' }], source: telegram,
      },
    },
    { collection: 'activity', id: 'act-' + BUDGET, data: { issue: ID, kind: 'comment', who: 'legan', text: budgetDone, at: at(9, 24), replies: [], attach: [], session: SESSION, run: BUDGET } },
    {
      collection: 'activity', id: `act-${BUDGET}-document`, data: {
        issue: ID, kind: 'comment', who: 'legan', text: `Legan updated “${TITLE}”. The earlier text is kept in the document’s history.`, at: at(9, 24, 2), replies: [], attach: [], session: SESSION, run: BUDGET, document: DOC, version: 2,
      },
    },
  ]
}

function channelRequest() {
  update(s => {
    const records = channelRecords(s.teams.find(t => t.id === 'cl')?.id ?? s.teams[0]!.id)
    const synced = <K extends SyncedKey>(key: K) => assemble(key, records.filter(r => r.collection === key), undefined) as NonNullable<Synced[K]>
    return {
      issues: [...s.issues, ...synced('issues')],
      agentSessions: [...synced('agentSessions'), ...s.agentSessions],
      documents: [...synced('documents'), ...s.documents],
      activity: { ...s.activity, ...synced('activity') },
    }
  })
  return '/issue/' + ID
}

const before = (a: Node, b: Node) => expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

export const IssueFromChannels: Story = {
  ...page('/issue', { setup: channelRequest }),
  name: 'Request from email with a Telegram follow-up',
  play: async () => {
    const source = await screen.findByRole('group', { name: 'Source' })
    await waitFor(() => expect(source).toBeVisible())
    expect(source).toHaveTextContent('Email from Ana Ruiz (ana@northwind.co)')

    const created = (await screen.findByText('created the issue from an email')).closest('li')!
    expect(within(created).getByText('Ana Ruiz')).toBeInTheDocument()
    expect(within(created).getByText('launch-notes.pdf')).toBeInTheDocument()

    const docLink = (await screen.findAllByRole('article', { name: new RegExp('^' + TITLE) })).find(item => item.closest('li.ses-card'))
    const card = docLink!.closest<HTMLElement>('li.ses-card')!
    expect(within(card).getByText(/The brief is ready/)).toBeInTheDocument()
    expect(within(card).getByText(/Added a/)).toBeInTheDocument()

    const followUp = screen.getByRole('article', { name: 'Comment by Ana Ruiz' })
    expect(within(followUp).getByText('on Telegram')).toBeInTheDocument()
    expect(within(followUp).getByText('budget.xlsx')).toBeInTheDocument()

    before(created, card)
    before(card, followUp)
    expect(screen.getAllByRole('article', { name: 'Comment by Legan' })).toHaveLength(1)
  },
}

const WHY_FILE = 'deck.json'
const WHY_TEXT = `Legan saved slides, but could change only “${TITLE}” here. To change “Slides for the Northwind partner briefing in January”, open it in Legan and ask there. The file is attached.`
const withResultNotTaken = () => {
  const to = channelRequest()
  const file = { fileId: 'file_story_why', name: WHY_FILE }
  update(s => ({
    agentSessions: s.agentSessions.map(x => x.id === SESSION ? { ...x, activities: [...x.activities, { id: BUDGET + '-document-new', runId: BUDGET, at: at(9, 24, 3), type: 'response', about: 'result', body: WHY_TEXT, attach: [file] }] } : x),
    activity: { ...s.activity, [ID]: [...s.activity[ID]!, { id: `act-${BUDGET}-document-new`, kind: 'comment', who: 'legan', text: WHY_TEXT, at: at(9, 24, 3), replies: [], attach: [{ ...file, path: WHY_FILE }], session: SESSION, run: BUDGET }] },
  }))
  return to
}

const RESULT_NOT_TAKEN = 'pages--issue-result-not-taken'

export const IssueResultNotTaken: Story = { ...page('/issue', { setup: withResultNotTaken }), name: 'A work item says why a result did not change its document, with the file' }

const resultNotTakenAt = (width: number): Story => ({
  ...inFrame(RESULT_NOT_TAKEN, width, 'Why a result was not taken at ' + width + 'px'),
  name: 'A work item says once why a result did not change its document, with the file, at ' + width + 'px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, RESULT_NOT_TAKEN, (found: Document) => !!found.querySelector('li.ses-card .ses-response .ses-file-list a'))
    const chips = doc.querySelectorAll<HTMLAnchorElement>('li.ses-card .ses-response .ses-file-list a')
    await expect(chips).toHaveLength(1)
    const chip = chips[0]!
    await expect(chip).toHaveTextContent(WHY_FILE)
    await expect(chip.getAttribute('href')).toMatch(/\/files\/file_story_why$/)
    const why = chip.closest<HTMLElement>('.ses-response')!
    await expect(why).toHaveTextContent(WHY_TEXT)
    await expect(doc.body.textContent.split('Legan saved slides, but could change only')).toHaveLength(2)
    await expect(box(chip).right).toBeLessThanOrEqual(box(why).right + 1)
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
  },
})

export const IssueResultNotTakenAt1280 = resultNotTakenAt(1280)
export const IssueResultNotTakenAt390 = resultNotTakenAt(390)

export const IssueCopy: Story = {
  ...page('/issue', { setup: () => {
    const path = channelRequest()
    update(s => ({ issues: s.issues.map(i => (i.id !== ID ? i : {
      ...i, priority: 'high', due: 'Jan 20', dueSort: 20, dueDate: '2027-01-20', importedPrivate: true, document: DOC, links: [DOC], delegate: 'legan', reactions: { '👍': [s.session.me] },
      declined: { reason: 'Twice' }, files: [{ fileId: 'file_story_notes', name: 'launch-notes.pdf', size: 900, text: 'ready', lineCount: 12, truncated: false }],
    })) }))
    return path
  } }),
  name: 'Make a copy keeps the words, the fields and the marks, and nothing else',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Issue options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Make a copy…' }))
    const copied = () => getState().issues.find(i => i.title === TITLE + ' (copy)')
    await waitFor(() => expect(getRoute().path).toBe('/issue/' + copied()?.id))
    const original = getState().issues.find(i => i.id === ID)!, copy = copied()!
    await expect(copy).toMatchObject({ team: original.team, description: original.description, priority: 'high', dueDate: '2027-01-20', status: 'backlog', creator: getState().session.me, outside: true, importedPrivate: true })
    for (const field of ['source', 'files', 'reactions', 'delegate', 'declined', 'document', 'web'] as const) await expect(copy[field], field).toBeUndefined()
    await expect(copy.links).toEqual([])
  },
}

export const IssueFromMailWithoutTeam: Story = {
  ...page('/issue', { setup: () => {
    const to = channelRequest()
    update(s => ({ issues: s.issues.map(i => i.id === ID ? { ...i, team: null } : i) }))
    return to
  } }),
  name: 'Request from email in no team',
  play: async () => {
    const row = await screen.findByRole('button', { name: 'Team: No team' })
    await waitFor(() => expect(row).toBeVisible())
  },
}

export const IssueFromMailWithTeam: Story = {
  ...page('/issue', { setup: channelRequest }),
  name: 'Request from email in a team',
  play: async () => {
    const team = getState().teams.find(t => t.id === getState().issues.find(i => i.id === ID)?.team)!
    const row = await screen.findByRole('button', { name: `Team: ${team.name}` })
    await waitFor(() => expect(row).toBeVisible())
  },
}

const openMenuOf = async (name: string) => {
  await userEvent.click(await screen.findByRole('button', { name }))
  const menu = await screen.findByRole('menu')
  await waitFor(() => expect(menu).toBeVisible())
  return within(menu)
}

export const BuildModelPicker: Story = {
  ...page('/issue/ADV-1'),
  name: 'Build model picker',
  play: async () => {
    const chip = await screen.findByRole('button', { name: 'Build model: Claude Opus' })
    expect(chip).toHaveAttribute('aria-haspopup', 'menu')
    expect(chip).toHaveTextContent('Opus')
    await waitFor(() => expect(chip.getElementsByTagName('svg').length).toBeGreaterThan(1))
    const claudeMark = drawing(chip)
    expect(claudeMark).not.toBe(registered('asModel'))
    const models = await openMenuOf('Build model: Claude Opus')
    expect(models.getByRole('menuitemradio', { name: 'Claude Opus' })).toHaveAttribute('aria-checked', 'true')
    const defaults = { agent: getState().computer.agent, models: getState().computer.models }
    await userEvent.click(models.getByRole('menuitemradio', { name: 'GPT-6.3 Astra' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Build model: GPT-6.3 Astra' })).toBeInTheDocument())
    expect(drawing(screen.getByRole('button', { name: 'Build model: GPT-6.3 Astra' }))).not.toBe(claudeMark)
    expect({ agent: getState().computer.agent, models: getState().computer.models }).toEqual(defaults)
    const actions = await openMenuOf('More build actions')
    expect(actions.queryByRole('menuitemradio')).toBeNull()
    expect(actions.queryByRole('menuitemcheckbox')).toBeNull()
    expect(actions.getByRole('menuitem', { name: 'Plan the steps' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    navigate('/issue/ADV-82')
    expect(await screen.findByRole('button', { name: 'Build model: Claude Opus' })).toBeInTheDocument()
    navigate('/issue/ADV-1')
    expect(await screen.findByRole('button', { name: 'Build model: GPT-6.3 Astra' })).toBeInTheDocument()
  },
}
export const BuildModelPickerOpen: Story = {
  ...page('/issue/ADV-1'),
  name: 'Build model picker, open',
  decorators: [pressing(/^Build model: /)],
  play: async () => {
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Claude Opus' })).toBeVisible())
  },
}

export const BuildModelPickerDark: Story = { ...page('/issue/ADV-1'), name: 'Build model picker, dark', globals: { theme: 'dark' } }

export const BuildModelNoAgent: Story = {
  ...page('/issue/ADV-1', { setup: () => update({ computer: emptyComputer() }) }),
  name: 'Build model with no agent ready',
  play: async () => {
    const models = await openMenuOf('Build model: No agent ready')
    expect(models.getByRole('menuitem', { name: 'Set up a computer…' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
  },
}

const REPORTED_HAIKU = 'claude-haiku-4-5-20251001'
type RunEnd = { state: RunState; last: Pick<SessionActivity, 'type' | 'body' | 'signal' | 'title'> | null }
const RUN_ENDS = {
  running: { state: 'running', last: null },
  waiting_input: { state: 'waiting_input', last: { type: 'elicitation', body: 'Which date should the alert email use?' } },
  stopped: { state: 'stopped', last: { type: 'response', signal: 'stop', body: 'You stopped Legan.' } },
  failed: { state: 'failed', last: { type: 'error', title: 'Legan couldn’t finish', body: 'The agent exited.' } },
  lost: { state: 'lost', last: null },
} satisfies Record<string, RunEnd>
type RunEndState = keyof typeof RUN_ENDS
const serverSends = (state: RunEndState, startedAt: string) => {
  const { last }: RunEnd = RUN_ENDS[state]
  const run: SessionRun = { id: 'run-story-haiku', state, agent: 'claude', model: REPORTED_HAIKU, startedAt, ...(state !== 'running' && { endedAt: startedAt }) }
  const activities: SessionActivity[] = [
    { id: 'run-story-haiku-ask', runId: run.id, at: startedAt, type: 'prompt', body: 'Draft the alert email.' },
    ...(last ? [{ id: 'run-story-haiku-end', runId: run.id, at: startedAt, ...last }] : []),
  ]
  update(s => ({ agentSessions: [
    { id: 'ses-story-haiku', issue: 'ADV-1', title: 'Draft the alert email', agent: 'claude', createdAt: startedAt, sessionId: null, plan: null, runs: [run], activities } as AgentSession,
    ...s.agentSessions.filter(x => x.id !== 'ses-story-haiku'),
  ] }))
}

export const IssueCommentBesideChat: Story = {
  ...page('/issue/ADV-1', { setup: () => {
    serverSends('running', '2026-12-15T09:01:00.000Z')
    update(s => ({ activity: { ...s.activity, 'ADV-1': [{
      id: 'alert', kind: 'comment', who: 'ln', text: 'Draft the alert email.', session: 'ses-story-haiku', at: '2026-12-15T09:00:00.000Z',
      replies: [{ id: 'approval', who: s.session.me, text: 'Looks good', time: '9:00 AM' }], reactions: { '👍': [s.session.me] },
    }] } }))
  } }),
  name: 'A comment with a reply and a reaction beside its chat',
  play: async () => {
    const activity = within(await screen.findByRole('region', { name: 'Activity' }))
    await expect(await activity.findByRole('article', { name: 'Comment by Legan' })).toBeVisible()
    const comment = await activity.findByRole('article', { name: /^Comment by Lan\b/ })
    await expect(comment).toBeVisible()
    await expect(within(comment).getByText('Looks good')).toBeVisible()
    await expect(within(comment).getByRole('button', { name: '👍 1, remove your reaction' })).toBeVisible()
  },
}

const TALK = Array.from({ length: 14 }, (_, i): ActivityItem => ({
  id: 'talk-' + i, kind: 'comment', who: i % 2 ? 'mv' : 'ln', text: `Client group ${i + 1} is checked against the list.`, at: new Date(Date.UTC(2026, 11, 1, 8, i)).toISOString(),
  ...(i === 8 && { replies: [{ id: 'talk-reply', who: 'mv', text: 'Two of them asked to be left out.', at: '2026-12-01T09:00:00.000Z', time: '4:00 PM' }] }),
}))
const withTalk = () => update(s => ({ activity: { ...s.activity, 'ADV-1': [...(s.activity['ADV-1'] ?? []), ...TALK] } }))
const opensAt = (comment: string, role: 'article' | 'group', text: string): Partial<Story> => ({
  ...page('/issue/ADV-1?comment=' + comment, { setup: withTalk }),
  play: async ({ canvasElement }) => {
    const place = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLElement>('[data-pointed]')
      expect(found, 'a comment is marked').toBeTruthy()
      return found!
    }, { timeout: 5000 })
    await expect(place).toHaveTextContent(text)
    await expect(place).toBe(within(place.parentElement!).getAllByRole(role).find(one => one === place))
    await expect(document.activeElement).toBe(place)
    await expect(overlaps(box(place), box(place.closest('.iss-body')!))).toBe(true)
  },
})
export const IssueAtComment: Story = { ...opensAt('talk-6', 'article', 'Client group 7 '), name: 'Issue opened at a comment' }
export const IssueAtReply: Story = { ...opensAt('talk-reply', 'group', 'Two of them asked to be left out.'), name: 'Issue opened at a reply' }
export const IssueAtCommentGone: Story = {
  ...page('/issue/ADV-1?comment=gone', { setup: withTalk }),
  name: 'Issue opened at a comment that is gone',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelectorAll('.iss-activity article').length).toBeGreaterThan(TALK.length - 1), { timeout: 5000 })
    await expect(canvasElement.querySelector('[data-pointed]')).toBeNull()
    await expect(canvasElement.querySelector('.iss-body')!.scrollTop).toBe(0)
  },
}

export const BuildModelKeepsPick: Story = {
  ...page('/issue/ADV-1'),
  name: 'Build model keeps the pick once the run asks, stops, fails or loses contact',
  play: async () => {
    const models = await openMenuOf('Build model: Claude Opus')
    await userEvent.click(models.getByRole('menuitemradio', { name: 'Claude Haiku' }))
    await screen.findByRole('button', { name: 'Build model: Claude Haiku' })
    const startedAt = new Date(Date.now() + 1000).toISOString()
    const lost: string[] = []
    for (const state of Object.keys(RUN_ENDS) as RunEndState[]) {
      serverSends(state, startedAt)
      await waitFor(() => expect(getState().agentSessions[0]!.runs[0]!.state).toBe(state))
      const chip = await screen.findByRole('button', { name: /^Build model: / })
      if (chip.getAttribute('aria-label') !== 'Build model: Claude Haiku' || chip.textContent !== 'Haiku') lost.push(`${state}=${chip.textContent}`)
    }
    expect(lost.join(' ')).toBe('')
    const menu = await openMenuOf('Build model: Claude Haiku')
    expect(menu.getByRole('menuitemradio', { name: 'Claude Haiku' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.keyboard('{Escape}')
  },
}

const keepsPickStill = (state: RunEndState) => ({
  ...page('/issue/ADV-1', { setup: () => {
    update(s => ({ issues: s.issues.map(i => i.id === 'ADV-1' ? { ...i, build: { agent: 'claude', model: 'haiku', at: '2026-12-15T09:00:00.000Z' } } : i) }))
    serverSends(state, '2026-12-15T09:01:00.000Z')
  } }),
})

export const BuildModelAfterStop: Story = { ...keepsPickStill('stopped'), name: 'Build model after a stopped run' }
export const BuildModelAfterStopDark: Story = { ...keepsPickStill('stopped'), name: 'Build model after a stopped run, dark', globals: { theme: 'dark' } }

type StoryFn = Parameters<Decorator>[0]

const pairingCode = async () => ({ code: 'ABCD2345', expiresAt: new Date(Date.now() + 600_000).toISOString(), commands: { unix: 'curl -fsSL https://legan.app/install.sh | LEGAN_CODE=ABCD2345 bash', windows: "$env:LEGAN_CODE='ABCD2345'; irm https://legan.app/install.ps1 | iex" } })
function WithPairing({ Story }: { Story: StoryFn }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const machines = api().machines
    const before = machines.pairingCode
    machines.pairingCode = pairingCode
    setReady(true)
    return () => { machines.pairingCode = before }
  }, [])
  return ready && <Story />
}
const withPairing: Decorator = Story => <WithPairing Story={Story} />

export const BuildModelNoComputer: Story = {
  ...page('/issue/ADV-1', { setup: () => update({ computer: emptyComputer(), computers: [] }) }),
  name: 'Build model with no computer opens Add computer',
  decorators: [withPairing],
  play: async () => {
    await screen.findByRole('button', { name: 'Build model: No agent ready' })
    update({ computers: [{ id: 'mach_bare', name: 'Bare Mac', os: 'macOS 15.2', status: 'online', lastSeenAt: new Date().toISOString(), runnerVersion: '0.2.0', updateAvailable: false, agents: [] }] })
    const manage = await openMenuOf('Build model: No agent ready')
    await expect(drawing(manage.getByRole('menuitem', { name: 'Set up a computer…' }))).toBe(registered('arrowRight'))
    await userEvent.keyboard('{Escape}')
    update({ computers: [] })
    const models = await openMenuOf('Build model: No agent ready')
    const item = models.getByRole('menuitem', { name: 'Set up a computer…' })
    await expect(drawing(item)).toBe(registered('computerAdd'))
    await userEvent.click(item)
    const dialog = await screen.findByRole('dialog', { name: 'Add computer' })
    await waitFor(() => expect(dialog).toBeVisible())
    await expect(window.location.pathname).not.toMatch(/\/settings\//)
  },
}

function AddComputerOpen({ Story }: { Story: StoryFn }) {
  useEffect(() => { actions.addComputer?.() }, [])
  return <Story />
}

export const BuildModelNoComputerOpened: Story = {
  ...page('/issue/ADV-1', { setup: () => update({ computer: emptyComputer(), computers: [] }) }),
  name: 'Build model with no computer, Add computer open over the issue',
  decorators: [Story => <AddComputerOpen Story={Story} />, withPairing],
  play: async () => {
    const dialog = await screen.findByRole('dialog', { name: 'Add computer' })
    await waitFor(() => expect(dialog).toBeVisible())
    await expect(getRoute().path).toMatch(/^\/issue\//)
    await expect(screen.getByRole('button', { name: 'Build model: No agent ready', hidden: true })).toBeInTheDocument()
  },
}

const insideAndClear = (el: Element, area: Element, title: Element) => {
  const r = box(el)
  return r.left >= box(area).left - 0.5 && r.right <= box(area).right + 0.5 && !overlaps(r, box(title))
}

export const BuildSendsInlineKeepsBuildReachable: Story = {
  ...page('/issue/ADV-1'),
  name: 'With the agent panel open, Build sends leaves Build, its menu and the model chip on the page',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Agent' }))
    const model = await screen.findByRole('button', { name: 'Build model: Claude Opus' })
    await waitFor(() => expect(model.closest('.iss-tools')).not.toBeNull())
    const area = model.closest('.iss-page')!
    const title = screen.getByRole('textbox', { name: 'Title' })
    const sends = await screen.findByRole('group', { name: 'Build sends' })
    const out = [screen.getByRole('button', { name: 'Build' }), screen.getByRole('button', { name: 'More build actions' }), model]
      .filter(el => !insideAndClear(el, area, title)).map(el => el.textContent.trim() || el.getAttribute('aria-label'))
    expect(out.join(', ')).toBe('')
    expect(sends.closest('.iss-tools')).toBeNull()
    expect(sends.closest('.iss-main')).not.toBeNull()
    for (const chip of sends.querySelectorAll('.btn')) expect(overlaps(box(chip), box(title))).toBe(false)
  },
}

const settleFrames = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
const toolsAt = async (width: number) => {
  const page = document.querySelector<HTMLElement>('.iss-page')!
  page.style.flex = '0 0 ' + width + 'px'
  page.style.width = width + 'px'
  await settleFrames()
  await waitFor(() => expect(page.querySelector('.iss-tools .iss-build')).not.toBeNull())
  await settleFrames()
  const room = box(page)
  const cut = [...page.querySelectorAll('.iss-tools button')]
    .filter(el => { const r = box(el); return r.width > 0 && (r.left < room.left || r.right > room.right) })
    .map(el => el.getAttribute('aria-label') || el.textContent.trim())
  return { width, cut: cut.join(', ') }
}

const titleTop = () => Math.round(box(screen.getByRole('textbox', { name: 'Title' })).top - box(document.querySelector('.iss-page')!).top)

export const IssueToolsFitNarrow: Story = {
  ...page('/issue/ADV-1'),
  name: 'The issue toolbar fits whole at the room 320px and 390px leave',
  play: async () => {
    await screen.findByRole('button', { name: 'Build model: Claude Opus' })
    expect(screen.getByRole('button', { name: 'Copy issue URL' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy issue ID' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Agent' })).toHaveTextContent('Agent')
    const page = document.querySelector<HTMLElement>('.iss-page')!
    const wide = titleTop()
    try {
      await toolsAt(700)
      expect(screen.getByRole('button', { name: 'Copy issue URL' })).toBeInTheDocument()
      const unfolded = titleTop()
      expect([await toolsAt(272), await toolsAt(342)]).toEqual([{ width: 272, cut: '' }, { width: 342, cut: '' }])
      expect(screen.queryByRole('button', { name: 'Copy issue URL' })).toBeNull()
      expect(titleTop()).toBe(unfolded)
      const model = screen.getByRole('button', { name: 'Build model: Claude Opus' })
      model.focus()
      await toolsAt(272)
      expect(model).not.toHaveTextContent('Opus')
      expect(titleTop()).toBe(unfolded)
      expect(document.activeElement === model && model.isConnected).toBe(true)
      expect(screen.getByRole('button', { name: 'Agent' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Build' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'More build actions' })).toBeInTheDocument()
    } finally {
      page.style.flex = ''
      page.style.width = ''
      await settleFrames()
    }
    await waitFor(() => expect(titleTop()).toBe(wide))
    expect(screen.getByRole('button', { name: 'Copy issue URL' })).toBeInTheDocument()
  },
}

export const BuildModelWithAgentOpen: Story = {
  ...page('/issue/ADV-1'),
  name: 'Build model beside Build with the agent panel open',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Agent' }))
    const chip = await screen.findByRole('button', { name: 'Build model: Claude Opus' })
    expect(chip.closest('.iss-tools')).not.toBeNull()
  },
}

const SESSION_TITLE = 'Draft the client tax alert'
const withIssueSession = () => update(s => ({ agentSessions: s.agentSessions.map(x => x.id === 'email' ? { ...x, issue: 'ADV-1' } : x) }))

const expectSessionPanel = async () => {
  const panel = within(await screen.findByRole('complementary', { name: 'Agent' }))
  await waitFor(() => expect(panel.getByRole('button', { name: SESSION_TITLE + ', chat history' })).toBeVisible())
  expect(panel.queryByText('New chat')).toBeNull()
  expect(panel.getByRole('textbox')).toHaveAttribute('placeholder', 'Reply to Legan…')
}

export const AgentOpensIssueSession: Story = {
  ...page('/issue/ADV-1', { setup: withIssueSession }),
  name: 'Agent opens the issue’s session',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Agent' }))
    await expectSessionPanel()
  },
}

export const BuildOpensIssueSession: Story = {
  ...page('/issue/ADV-1', { setup: withIssueSession }),
  name: 'Open chat in place of Build',
  play: async () => {
    expect(screen.queryByRole('button', { name: 'Build' })).toBeNull()
    await userEvent.click(await screen.findByRole('button', { name: 'Open chat' }))
    await expectSessionPanel()
  },
}

export const BuildOpensIssueSessionDark: Story = { ...page('/issue/ADV-1', { setup: withIssueSession }), name: 'Open chat in place of Build, dark', globals: { theme: 'dark' } }

const ASKED_ABOVE = 'I would send the alert email on one of these dates:\n\n1. January 13, a week before the launch\n2. January 20, on launch day'
const ASKED = 'Which date should the alert email use?'

export const IssueQuestionWithTextAbove: Story = {
  ...page('/issue/ADV-1', { setup: () => {
    serverSends('waiting_input', '2026-12-15T09:01:00.000Z')
    update(s => ({ agentSessions: s.agentSessions.map(x => x.id === 'ses-story-haiku' ? { ...x, activities: [x.activities[0]!, { id: 'run-story-haiku:text-1', runId: 'run-story-haiku', at: '2026-12-15T09:01:00.000Z', type: 'response', body: ASKED_ABOVE }, ...x.activities.slice(1)] } : x) }))
  } }),
  name: 'Question with the text Legan wrote above it',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Open chat' }))
    const panel = within(await screen.findByRole('complementary', { name: 'Agent' }))
    const last = await panel.findByText(/January 20, on launch day/)
    const question = await panel.findByText(ASKED)
    await waitFor(() => expect(question).toBeVisible())
    expect(last).toBeVisible()
    before(last, question)
    expect(panel.queryByText(/LEGAN_QUESTION/)).toBeNull()
  },
}

export const AgentWithoutSession: Story = {
  ...page('/issue/ADV-1'),
  name: 'Agent on an issue with no session',
  play: async () => {
    expect(await screen.findByRole('button', { name: 'Build' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Agent' }))
    const panel = within(await screen.findByRole('complementary', { name: 'Agent' }))
    expect(panel.getByRole('textbox')).toHaveAttribute('placeholder', 'Ask Legan…')
  },
}

const firstId = () => getState().issues.find(i => i.team === 'mkt')!.id
const firstIssue = () => '/issue/' + firstId()

export const IssueKeysStayOutOfAgent: Story = {
  ...page('/issue', { setup: firstIssue }),
  name: 'Delete does nothing to the issue while focus is in the Agent panel',
  play: async ({ canvasElement }) => {
    const id = firstId()
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Agent' }))
    const close = within(await screen.findByRole('complementary', { name: 'Agent' })).getByRole('button', { name: 'Close agent' })
    close.focus()
    await userEvent.keyboard('{Control>}{Backspace}{/Control}')
    await expect(getState().issues.some(i => i.id === id)).toBe(true)
    await expect(getRoute().path).toBe('/issue/' + id)
    c.getByRole('button', { name: 'Issue options' }).focus()
    await userEvent.keyboard('{Control>}{Backspace}{/Control}')
    await waitFor(() => expect(getState().issues.some(i => i.id === id)).toBe(false))
  },
}

const FOLLOW_NAME = /^(un)?(subscribe|follow)\b/i
const followControls = () => [...screen.queryAllByRole('button', { name: FOLLOW_NAME }), ...screen.queryAllByRole('menuitem', { name: FOLLOW_NAME })]

export const OneFollowControl: Story = {
  ...page('/issue/ADV-1'),
  name: 'One follow control',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Issue options' }))
    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible())
    const follow = followControls()[0]!
    expect(followControls()).toHaveLength(1)
    expect(follow.closest('[role=menu]')).toBeNull()
    await userEvent.keyboard('{Escape}')
    const before = follow.textContent
    await userEvent.click(follow)
    await waitFor(() => expect(followControls()[0]!.textContent).not.toBe(before))
  },
}

export const IssueCopyKeys: Story = {
  ...page('/issue', { setup: firstIssue }),
  name: 'Copy the ID and the link from the keyboard',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const copied: string[] = []
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { copied.push(text) } }, configurable: true })
    try {
      await userEvent.hover(await c.findByRole('button', { name: 'Copy issue ID' }))
      await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(/\.$/))
      await userEvent.keyboard('{Control>}.{/Control}')
      await waitFor(() => expect(copied).toEqual([firstId()]))
      await userEvent.keyboard('{Control>}{Shift>}<{/Shift}{/Control}')
      await waitFor(() => expect(copied[1]).toMatch(new RegExp('/issue/' + firstId() + '$')))
    } finally {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
      else delete (navigator as { clipboard?: Clipboard }).clipboard
    }
  },
}
export const IssueDeleteKeys: Story = {
  ...page('/issue', { setup: firstIssue }),
  name: 'Delete from the keyboard, with Undo',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', { name: 'Issue options' })
    const id = firstId()
    await userEvent.keyboard('{Control>}{Backspace}{/Control}')
    await waitFor(() => expect(screen.getByText(id + ' deleted')).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(getRoute().path).toBe('/issue/' + id))
    await expect(getState().issues.some(i => i.id === id)).toBe(true)
  },
}

export const TriageButtons: Story = {
  ...page('/issue', { setup: channelRequest }),
  name: 'Accept and Decline read as buttons',
  play: async () => {
    const triage = within(await screen.findByRole('group', { name: 'Triage' }))
    for (const name of ['Accept', 'Decline']) {
      const button = triage.getByRole('button', { name })
      expect(button).not.toHaveClass('ghost')
      expect(button).toHaveClass('secondary')
    }
    const decline = triage.getByRole('button', { name: 'Decline' })
    expect(ring(decline)).toBeDefined()
    expect(ring(decline)).toBe(ring(triage.getByRole('button', { name: 'Accept' })))
  },
}

const patchRequest = (more: Partial<AppState['issues'][number]>) => update(s => ({ issues: s.issues.map(i => i.id === ID ? { ...i, ...more } : i) }))
const markedRequest = () => {
  const path = channelRequest()
  patchRequest({ outside: true, project: getState().projects[0]!.id, files: [{ fileId: 'file_story_notes', name: 'launch-notes.pdf', size: 48213, text: 'ok', lineCount: 40, truncated: false }] })
  return path
}

export const IssueWebBeforeWork: Story = {
  ...page('/issue', { setup: () => {
    update(s => ({
      issues: [...s.issues, { id: ID, title: 'Review the brief', team: s.teams[0]!.id, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], document: DOC }],
      documents: [...s.documents, { id: DOC, title: 'Brief', owner: null }],
    }))
    return '/issue/' + ID
  } }),
  name: 'Web access follows the attached document before the first run',
  play: async () => {
    await screen.findByRole('textbox', { name: 'Title' })
    expect(screen.queryByRole('group', { name: 'Web access' })).toBeNull()
    update(s => ({ documents: s.documents.map(d => d.id === DOC ? { ...d, outside: true } : d) }))
    const row = await screen.findByRole('group', { name: 'Web access' })
    expect(row).toHaveTextContent('Legan treats text or files here as from someone else, so it works without the web')
    await userEvent.click(within(row).getByRole('button', { name: 'Allow the web' }))
    expect(await screen.findByRole('dialog', { name: `Allow the web for ${ID}?` })).toHaveTextContent('its document: Brief')
  },
}

export const IssueWebFileBeforeWork: Story = {
  ...page('/issue', { setup: () => {
    const files = [{ fileId: 'file_story_notes', name: 'brief.txt', size: 128, text: 'ok', lineCount: 1, truncated: false }]
    update(s => ({ issues: [...s.issues, { id: ID, title: 'Review the file', team: s.teams[0]!.id, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], files }] }))
    return '/issue/' + ID
  } }),
  name: 'Web access follows an attached file before the first run',
  play: async () => {
    await screen.findByRole('group', { name: 'Web access' })
    const files = getState().issues.find(i => i.id === ID)!.files!
    const project = getState().projects[0]!.id
    const file = files[0]!
    update(s => ({ projects: s.projects.map(p => p.id === project ? { ...p, files: [{ ...file, id: file.fileId, kind: null, addedAt: at(9, 0), addedBy: 'me', usedByLegan: true }] } : p) }))
    patchRequest({ project })
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Web access' })).toBeNull())
    update(s => ({ projects: s.projects.map(p => p.id === project ? { ...p, files: p.files!.map(f => ({ ...f, outside: true })) } : p) }))
    await screen.findByRole('group', { name: 'Web access' })
    patchRequest({ files: [{ ...file, fileId: '' }] })
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Web access' })).toBeNull())
    patchRequest({ project: null, files })
    await screen.findByRole('group', { name: 'Web access' })
    patchRequest({ files: [] })
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Web access' })).toBeNull())
    patchRequest({ files })
    const row = await screen.findByRole('group', { name: 'Web access' })
    await userEvent.click(within(row).getByRole('button', { name: 'Allow the web' }))
    expect(await screen.findByRole('dialog', { name: `Allow the web for ${ID}?` })).toHaveTextContent('brief.txt')
  },
}

export const IssueWebProjectBeforeWork: Story = {
  ...page('/issue', { setup: () => {
    update(s => ({ issues: [...s.issues, { id: ID, title: 'Review the plan', team: s.teams[0]!.id, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: s.projects[0]!.id }] }))
    return '/issue/' + ID
  } }),
  name: 'Web access follows the text of the project before the first run',
  play: async () => {
    await screen.findByRole('textbox', { name: 'Title' })
    expect(screen.queryByRole('group', { name: 'Web access' })).toBeNull()
    const project = getState().projects[0]!
    update(s => ({ projects: s.projects.map(p => p.id === project.id ? { ...p, outside: true } : p) }))
    const row = await screen.findByRole('group', { name: 'Web access' })
    await userEvent.click(within(row).getByRole('button', { name: 'Allow the web' }))
    expect(await screen.findByRole('dialog', { name: `Allow the web for ${ID}?` })).toHaveTextContent(`the text of ${project.name}`)
  },
}

export const IssueWebAccess: Story = {
  ...page('/issue', { setup: markedRequest }),
  name: 'Allow the web for one issue, after reading what the run will read',
  play: async () => {
    const issues = api().issues
    const { allowWeb } = issues
    const asked: [string, boolean][] = []
    issues.allowWeb = async (id, allowed) => {
      asked.push([id, allowed])
      patchRequest({ web: allowed ? { by: 'me', at: at(10, 0) } : null })
    }
    try {
      const row = await screen.findByRole('group', { name: 'Web access' })
      expect(row).toHaveTextContent('Legan treats text or files here as from someone else, so it works without the web')
      await userEvent.click(within(row).getByRole('button', { name: 'Allow the web' }))
      const dialog = await screen.findByRole('dialog', { name: `Allow the web for ${ID}?` })
      expect(dialog).toHaveTextContent('launch-notes.pdf')
      expect(dialog).toHaveTextContent(`every file and note of ${getState().projects[0]!.name}`)
      expect(asked).toEqual([])
      await userEvent.click(within(dialog).getByRole('button', { name: 'Allow the web' }))
      await waitFor(() => expect(row).toHaveTextContent('You allowed Legan to use the web here'))
      const off = within(row).getByRole('button', { name: 'Turn off' })
      await waitFor(() => expect(off).toBeEnabled())
      await userEvent.click(off)
      await waitFor(() => expect(asked).toEqual([[ID, true], [ID, false]]))
    } finally { issues.allowWeb = allowWeb }
  },
}

export const IssueWebDialog: Story = {
  ...page('/issue', { setup: markedRequest }),
  name: 'Allow the web, the question',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Allow the web' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: `Allow the web for ${ID}?` })).toBeVisible())
  },
}

export const TriageButtonsDark: Story = { ...page('/issue', { setup: channelRequest }), name: 'Accept and Decline read as buttons, dark', globals: { theme: 'dark' } }

export const IssueNotFound: Story = {
  ...page('/issue/ZZZ-999'),
  name: 'Issue not found',
  play: async () => {
    const empty = (await screen.findByText('Issue not found')).closest<HTMLElement>('.empty')!
    expect(within(empty).getAllByRole('button')).toHaveLength(1)
    await userEvent.click(within(empty).getByRole('button', { name: 'Search issues' }))
    await waitFor(() => expect(getRoute().path).toBe('/search'))
    expect(getRoute().query['q']).toBe('ZZZ-999')
  },
}
const ARRIVES = 'ZZZ-998'
const answers = (status: string) => () => update({ remote: { status } })

export const IssueArrivesLate: Story = {
  ...page('/issue/' + ARRIVES, { setup: answers('starting') }),
  name: 'Issue arrives late',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.panel[aria-busy=true]')).not.toBeNull())
    expect(screen.queryByText('Issue not found')).toBeNull()
    await waitFor(() => expect(screen.getByRole('status', { name: 'Loading' })).toBeVisible(), { timeout: 3000 })
    expect(screen.queryByText('Issue not found')).toBeNull()
    update(s => ({ issues: [{ ...s.issues[0]!, id: ARRIVES, title: 'Call the venue' }, ...s.issues] }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Call the venue'))
  },
}

const unreachedSoon = () => {
  const real = window.setTimeout
  window.setTimeout = ((run: TimerHandler, ms?: number, ...rest: unknown[]) => real(run, ms === 10_000 ? 1100 : ms, ...rest)) as typeof window.setTimeout
  return () => { window.setTimeout = real }
}

export const IssueUnanswered: Story = {
  ...page('/issue/ZZZ-999', { setup: answers('connecting'), beforeEach: unreachedSoon }),
  name: 'Issue, the server doesn’t answer',
  play: async () => {
    await waitFor(() => expect(screen.getByText('Legan can’t be reached')).toBeVisible(), { timeout: 4000 })
    await expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible()
    expect(screen.queryByText('Issue not found')).toBeNull()
    answers('live')()
    await waitFor(() => expect(screen.getByText('Issue not found')).toBeVisible())
  },
}

export const IssueNotFoundDark: Story = { ...page('/issue/ZZZ-999'), name: 'Issue not found, dark', globals: { theme: 'dark' } }

const WORK_DOCS = { team: 'mkt', draft: false, owner: null, pinned: false, createdBy: 'legan', updatedAt: '2026-12-16T09:40:00.000Z', updatedBy: 'legan', body: [] }
const withWorkDocs = () => update(s => ({ computers: [{ id: 'mach-story', name: 'Studio Mac', status: 'online', agents: [{ id: 'claude', version: '2.1.347', model: 'sonnet' }] } as Computer], documents: [
  { ...WORK_DOCS, id: 'summary-report', title: 'Summary report', project: 'q1-launch', issue: null },
  { ...WORK_DOCS, id: 'deck-notes', title: 'Deck notes', project: null, issue: 'ADV-87' },
  { ...WORK_DOCS, id: 'webinar-plan', title: 'Webinar plan', project: 'q1-webinar', issue: null },
  ...s.documents,
] }))
type StartInput = { issueId?: string; sources?: string[] }
const startedSources = (issueId: string): string[] | null => {
  const s = getState()
  const session = s.agentSessions.find(x => x.issue === issueId)
  const pending = Object.values(s.pendingWork ?? {}).find(p => (p?.input as StartInput | undefined)?.issueId === issueId)
  if (session) return session.sources ?? []
  return (pending?.input as StartInput | undefined)?.sources ?? null
}
const expectWorkSources = async (issueId: string) => {
  await waitFor(() => expect(startedSources(issueId)).not.toBeNull())
  const sources = startedSources(issueId)
  expect(sources).toEqual(expect.arrayContaining(['summary-report', 'deck-notes', 'q1-brief']))
  expect(sources).not.toContain('webinar-plan')
}

export const BuildSendsWorkDocuments: Story = {
  ...page('/issue/ADV-87', { setup: withWorkDocs }),
  name: 'Build sends the work item and project documents',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Build' }))
    await expectWorkSources('ADV-87')
  },
}

const BUILD_FILES = [
  { fileId: 'file_story_data', name: 'report-data.csv', size: 4096, text: 'ok', lineCount: 80, truncated: false },
  { fileId: 'file_story_quote', name: 'venue-quote.pdf', size: 20480, text: 'ok', lineCount: 12, truncated: false },
]
const withBuildInputs = () => update(s => ({
  computers: [{ id: 'mach-story', name: 'Studio Mac', status: 'online', agents: [{ id: 'claude', version: '2.1.347', model: 'sonnet' }] } as Computer],
  projects: [...s.projects, { ...s.projects.find(p => p.id === 'q1-launch'), id: 'story-report', name: 'Launch report', resources: ['doc-story-voice'] } as Project],
  issues: s.issues.map(i => i.id === 'ADV-87' ? { ...i, project: 'story-report', files: BUILD_FILES } : i),
  documents: [
    { ...WORK_DOCS, id: 'doc-story-outline', title: 'Report outline', project: null, issue: 'ADV-87' },
    { ...WORK_DOCS, id: 'doc-story-voice', title: 'House style guide', project: null, issue: null },
    ...s.documents,
  ],
}))
const BUILD_LIST = ['ADV-87', 'Report outline', 'House style guide', '2 files']
const BUILD_FILE_NAMES = ['report-data.csv', 'venue-quote.pdf']
const listed = async (name: string) => {
  const group = await screen.findByRole('group', { name })
  const names = [...within(group).queryAllByRole('link'), ...within(group).queryAllByRole('button')].map(el => el.textContent.trim())
  await userEvent.click(within(group).getByRole('button', { name: '2 files' }))
  const menu = await screen.findByRole('menu')
  const files = within(menu).getAllByRole('menuitem').map(item => item.textContent.trim())
  await userEvent.keyboard('{Escape}')
  return { names: [...names].sort(), files: [...files].sort() }
}
const BUILT = { sessionId: 'ses-story-build', issueId: 'ADV-87', title: 'Share the alert results', sources: ['doc-story-outline', 'doc-story-voice'], files: BUILD_FILES.map(f => ({ fileId: f.fileId })) }
const serverRecords = (sources = BUILT.sources) => update(s => {
  const run = { id: 'run-story-build', state: 'done', agent: 'claude', startedAt: at(9, 0), endedAt: at(9, 2) }
  const names = new Map(BUILD_FILES.map(f => [f.fileId, f.name]))
  return {
    agentRuns: [...(s.agentRuns ?? []), { id: run.id, session: BUILT.sessionId, state: 'done', issue: BUILT.issueId, document: null, sources, inputs: BUILT.files.map(f => ({ fileId: f.fileId, path: 'inputs/' + names.get(f.fileId), text: 'ok' })) } as AgentRun],
    agentSessions: [{ id: BUILT.sessionId, issue: BUILT.issueId, title: BUILT.title, agent: 'claude', createdAt: run.startedAt, sessionId: null, plan: null, runs: [run], sources,
      activities: [{ id: run.id + '-end', runId: run.id, at: run.endedAt, type: 'response', body: 'The launch report is ready.' }] } as AgentSession, ...s.agentSessions],
  }
})

export const BuildListsInputs: Story = {
  ...page('/issue/ADV-87', { setup: withBuildInputs }),
  name: 'Before Build, the issue lists what Legan will get',
  play: async () => {
    expect(await listed('Build sends')).toEqual({ names: [...BUILD_LIST].sort(), files: BUILD_FILE_NAMES })
    expect(screen.queryByText(/Couldn’t read/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Build' }))
    await waitFor(() => expect(getState().agentSessions.find(x => x.issue === 'ADV-87')).toBeTruthy())
    expect([...getState().agentSessions.find(x => x.issue === 'ADV-87')!.sources!].sort()).toEqual([...BUILT.sources].sort())
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Build sends' })).toBeNull())
  },
}

export const SentWithMatchesBuildList: Story = {
  ...page('/issue/ADV-87', { setup: () => { withBuildInputs(); serverRecords() } }),
  name: 'After Build, Sent with names what the list before Build named',
  play: async () => {
    expect(await listed('Sent with')).toEqual({ names: [...BUILD_LIST].sort(), files: BUILD_FILE_NAMES })
    const group = screen.getByRole('group', { name: 'Sent with' })
    for (const chip of within(group).getAllByRole('link')) expect(getComputedStyle(chip).textDecorationLine).toBe('none')
  },
}

const LONG_TITLES = [
  'Northwind launch report outline with every section, owner and due date',
  'House style guide for partner newsletters and the spring webinar series',
  'Customer interview notes from the December research sprint',
  'Pricing page copy, second draft with legal comments',
  'Regional launch timeline for the APAC and EMEA offices',
]
const OUTLINE_LONG = LONG_TITLES[0] + ', with the appendix'
const SEVEN_IDS = ['doc-story-long-0', 'doc-story-long-1', 'doc-story-long-2', 'doc-story-long-3', 'doc-story-long-4', 'doc-story-outline', 'doc-story-voice']
const SEVEN_TITLES = [...LONG_TITLES, OUTLINE_LONG, 'House style guide']
const withManyInputs = () => {
  withBuildInputs()
  update(s => ({
    projects: s.projects.map(p => p.id === 'story-report' ? { ...p, resources: ['doc-story-voice', 'doc-story-long-0', 'doc-story-long-1', 'doc-story-long-2'] } : p),
    documents: [
      ...LONG_TITLES.map((title, n) => ({ ...WORK_DOCS, id: 'doc-story-long-' + n, title, project: null, issue: n > 2 ? 'ADV-87' : null })),
      ...s.documents.map(d => d.id === 'doc-story-outline' ? { ...d, title: OUTLINE_LONG } : d),
    ],
  }))
}
const chipsOf = (group: Element) => [...group.querySelectorAll('.btn')]
const expectCapped = async (name: string) => {
  const group = await screen.findByRole('group', { name })
  const docLinks = within(group).getAllByRole('link').filter(a => a.getAttribute('href')?.includes('/document/'))
  expect(docLinks.map(a => a.textContent.trim())).toEqual(SEVEN_TITLES.slice(0, 3))
  const more = within(group).getByRole('button', { name: '4 more documents' })
  expect(more.textContent.trim()).toBe('+4')
  const buttons = within(group).getAllByRole('button')
  expect(buttons.indexOf(more)).toBeLessThan(buttons.indexOf(within(group).getByRole('button', { name: '2 files' })))
  await userEvent.click(more)
  const menu = await screen.findByRole('menu', { name: '4 more documents' })
  expect(within(menu).getAllByRole('menuitem').map(item => item.textContent.trim())).toEqual(SEVEN_TITLES.slice(3))
  await userEvent.keyboard('{Escape}')
  return group
}

export const BuildListsManyInputs: Story = {
  ...page('/issue/ADV-87', { setup: withManyInputs }),
  name: 'Build sends shows three documents and folds the rest into +4',
  play: async () => {
    const group = await expectCapped('Build sends')
    const chips = chipsOf(group)
    const first = box(chips[0]!)
    const later = chips.map(box).filter(r => r.top > first.bottom - 1)
    for (const r of later) expect(r.left).toBeGreaterThanOrEqual(first.left - 0.5)
    if (later.length) expect(Math.min(...later.map(r => r.left))).toBeCloseTo(first.left, 0)
    const side = group.closest<HTMLElement>('.iss-side')!
    for (const chip of chips) expect(box(chip).right).toBeLessThanOrEqual(box(side).right + 0.5)
    const label = within(group).getByText('Build sends')
    expect(box(label).left).toBeCloseTo(box(side.querySelector('.proplist-icon')!).left, 0)
    const docs = within(group).getAllByRole('link').filter(a => a.getAttribute('href')?.includes('/document/'))
    const more = box(within(group).getByRole('button', { name: '4 more documents' }))
    expect(Math.abs(more.left - box(docs[0]!).left)).toBeLessThanOrEqual(1)
    expect(more.top).toBeGreaterThanOrEqual(box(docs[2]!).bottom)
    const properties = () => box(within(side).getByText('Properties')).top
    const withSeven = properties()
    update(s => ({ documents: s.documents.filter(d => !SEVEN_IDS.slice(3).includes(d.id)) }))
    await waitFor(() => expect(within(group).queryByRole('button', { name: /more documents?$/ })).toBeNull())
    expect(withSeven - properties()).toBeLessThanOrEqual(28)
  },
}

export const SentWithCapsDocuments: Story = {
  ...page('/issue/ADV-87', { setup: () => { withManyInputs(); serverRecords(SEVEN_IDS) } }),
  name: 'Sent with shows three documents and folds the rest into +4, as Build sends does',
  play: async () => {
    await expectCapped('Sent with')
  },
}

export const BuildListsManyInputsStill: Story = { ...page('/issue/ADV-87', { setup: withManyInputs }), name: 'Build sends with seven documents, still' }
export const BuildListsManyInputsStillDark: Story = { ...page('/issue/ADV-87', { setup: withManyInputs }), name: 'Build sends with seven documents, still, dark', globals: { theme: 'dark' } }

const buildListStill = { ...page('/issue/ADV-87', { setup: withBuildInputs }) }
export const BuildListsInputsStill: Story = { ...buildListStill, name: 'Build lists what Legan will get, still' }
export const BuildListsInputsStillDark: Story = { ...buildListStill, name: 'Build lists what Legan will get, still, dark', globals: { theme: 'dark' } }

export const ReplySendsWorkDocuments: Story = {
  ...page('/issue/ADV-87', { setup: withWorkDocs }),
  name: 'Asking Legan in Activity sends the work item and project documents',
  play: async () => {
    const box = await screen.findByRole('textbox', { name: /comment|reply/i })
    await userEvent.type(box, '@legan make the deck from the report')
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Comment' }))
    await expectWorkSources('ADV-87')
  },
}
export const ToastClearsAgentPanel: Story = {
  ...page('/issue/ADV-1'),
  name: 'A toast clears the agent panel',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Agent' }))
    const panel = await screen.findByRole('complementary', { name: 'Agent' })
    toast('VER-1 created', { action: 'View' })
    const shown = toastCard(await screen.findByText('VER-1 created'))
    await waitFor(() => expect(shown.getAnimations().filter(a => a.playState === 'running')).toEqual([]))
    const reply = box(replyBox(panel))
    const note = box(shown)
    expect(overlaps(note, reply)).toBe(false)
    const card = box(panel)
    expect(note.left).toBeGreaterThanOrEqual(card.left)
    expect(note.right).toBeLessThanOrEqual(card.right - 15.5)
    expect(note.top).toBeGreaterThanOrEqual(0)
    expect(note.bottom).toBeLessThanOrEqual(window.innerHeight)
  },
}

const panelWithToast = () => {
  update({ agentPanel: { key: 'toast-story', path: '/issue/ADV-1', issue: 'ADV-1' } })
  setTimeout(() => toast('VER-1 created', { action: 'View', duration: 600000 }), 400)
  return '/issue/ADV-1'
}

const toastBox = (text: Element) => getComputedStyle(text.closest('.toast')!)
const toastSettles = async () => {
  const text = await screen.findByText('VER-1 created')
  await waitFor(() => expect([toastBox(text).opacity, toastBox(text).transform]).toEqual(['1', 'none']), { timeout: 3000 })
}

export const ToastInsideAgentPanel: Story = { ...page('/issue/ADV-1', { setup: panelWithToast }), name: 'A toast sits inside the agent panel', play: toastSettles }
export const ToastInsideAgentPanelDark: Story = { ...page('/issue/ADV-1', { setup: panelWithToast }), name: 'A toast sits inside the agent panel, dark', globals: { theme: 'dark' }, play: toastSettles }

const AGENT_WORDS = '# Why\n\n- **one**\n- two\n\n<script>document.title = "changed"</script>\n[open](javascript:document.title="changed")'
const withAgentWords = () => update(s => ({
  issues: s.issues.map(i => (i.id === 'ADV-1' ? { ...i, description: AGENT_WORDS, outside: true } : i)),
  activity: { ...s.activity, 'ADV-1': [{ id: 'act-agent', issue: 'ADV-1', kind: 'comment', who: s.session.me, agent: { id: 'grant-helper', name: 'Helper' }, text: AGENT_WORDS, at: '2026-12-15T09:00:00.000Z', replies: [], attach: [], outside: true }] },
}))

export const AgentWordsAsWritten: Story = {
  ...page('/issue/ADV-1', { setup: withAgentWords }),
  name: 'What an agent wrote is shown as written',
  play: async ({ canvasElement }) => {
    const title = document.title
    await expect(await screen.findByRole('textbox', { name: 'Description' })).toHaveValue(AGENT_WORDS)
    const comment = canvasElement.querySelector('[data-comment="act-agent"]')
    await expect(comment?.textContent).toBe(AGENT_WORDS)
    await expect(comment?.children).toHaveLength(0)
    await expect(canvasElement.querySelectorAll('a[href^="javascript:"]')).toHaveLength(0)
    await expect(document.title).toBe(title)
  },
}

const ISSUE_FILES = [
  { fileId: 'file_story_notes', name: 'meeting-notes.txt', size: 2048, text: 'ok', lineCount: 40, truncated: false },
  { fileId: 'file_story_broken', name: 'broken.docx', size: 18432, text: 'failed', lineCount: 0, truncated: false },
  { fileId: 'file_story_big', name: 'customer-export.csv', size: 9437184, text: 'ok', lineCount: 20000, truncated: true },
  { fileId: 'file_story_scan', name: 'signed-contract.pdf', size: 524288, text: 'none', lineCount: 0, truncated: false },
  { fileId: 'file_story_long', name: 'Tax alert budget with every line item for Northwind and the webinar, final version.xlsx', size: 40960, text: 'ok', lineCount: 120, truncated: false },
]
const withIssueFiles = (files: IssueFile[]) => () => update(s => ({ issues: s.issues.map(i => i.id === 'ADV-1' ? { ...i, files } : i) }))
const fileRow = (name: string) => screen.findByRole('button', { name: new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '( |$)') })

export const IssueFiles: Story = {
  ...page('/issue/ADV-1', { setup: withIssueFiles(ISSUE_FILES) }),
  name: 'Files on a work item',
  play: async () => {
    for (const file of ISSUE_FILES) {
      const row = await fileRow(file.name)
      const note = fileNote(file)
      if (note) await expect(row).toHaveAccessibleName(new RegExp(note.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      else await expect(row).not.toHaveAccessibleName(/Legan|read/)
    }
    await userEvent.click(await fileRow('broken.docx'))
    const dialog = await screen.findByRole('dialog', { name: 'broken.docx' })
    await waitFor(() => expect(dialog).toBeVisible())
    expect(within(dialog).getByText('Text Legan reads')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }))
    const list = screen.getByRole('list', { name: 'Files' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows).toHaveLength(ISSUE_FILES.length)
    expect(new Set(rows.map(r => Math.round(r.getBoundingClientRect().width))).size).toBe(1)
    for (const row of rows) {
      const sub = row.querySelector('.reslink-sub')!
      const dot = sub.querySelector('.file-row-dot')
      if (dot) expect(sub.textContent.indexOf(dot.nextSibling?.textContent ?? '')).toBeGreaterThan(0)
    }
    await userEvent.pointer({ keys: '[MouseRight]', target: await fileRow('broken.docx') })
    const remove = await screen.findByRole('menuitem', { name: 'Remove from issue' })
    await waitFor(() => expect(remove).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Remove broken.docx' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^broken\.docx,/ })).toBeNull())
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(await fileRow('broken.docx')).toBeInTheDocument()
  },
}

export const IssueFilesDark: Story = { ...page('/issue/ADV-1', { setup: withIssueFiles(ISSUE_FILES) }), name: 'Files on a work item, dark', globals: { theme: 'dark' } }

export const IssueOneFile: Story = {
  ...page('/issue/ADV-1', { setup: withIssueFiles(ISSUE_FILES.slice(1, 2)) }),
  name: 'One unreadable file on a work item',
  play: async () => {
    const row = await fileRow('broken.docx')
    expect(row.hasAttribute('aria-label')).toBe(false)
    await expect(row).toHaveAccessibleName(`broken.docx ${formatSize(ISSUE_FILES[1]!.size)}, ${fileNote(ISSUE_FILES[1])!.text}`)
  },
}

const PARTLY_FILES = [
  { fileId: 'file_story_partly', name: 'supplier-contract.docx', size: 18432, text: 'ok', lineCount: 2, truncated: false, damaged: true as const },
  { fileId: 'file_story_whole', name: 'opening-hours.txt', size: 2048, text: 'ok', lineCount: 1, truncated: false },
]

export const IssueFilePartlyRead: Story = {
  ...page('/issue/ADV-1', { setup: withIssueFiles(PARTLY_FILES) }),
  name: 'A file with a part Legan could not read, on a work item',
  play: async () => {
    await expect(await fileRow('supplier-contract.docx')).toHaveAccessibleName(expect.stringContaining('Part of this file couldn’t be read'))
    await expect(await fileRow('opening-hours.txt')).not.toHaveAccessibleName(/read/)
  },
}

const WAITING_FILES = [
  { fileId: 'file_story_waits', name: 'lease.pdf', size: 524288, text: 'waiting', lineCount: 0, truncated: false },
  { fileId: 'file_story_gave_up', name: 'market-plan.docx', size: 18432, text: 'waiting', lineCount: 0, truncated: false },
  { fileId: 'file_story_read_since', name: 'opening-hours.txt', size: 2048, text: 'waiting', lineCount: 0, truncated: false },
  { fileId: 'file_story_unread', name: 'orders.csv', size: 40960, text: 'unread', lineCount: 0, truncated: false },
]
const WAITS = 'Legan can’t read this file right now and will try again'
const GAVE_UP = 'Legan couldn’t read this file. Upload it again later'
const readNow = { status: 'ok', lines: [{ text: 'Open from 9 to 5' }], truncated: false }
const nowSaid = new Map<string, Record<string, unknown>>()
const askedFor = new Set<string>()

const answerForFiles = () => {
  const stored = api().files
  const { text } = stored
  nowSaid.clear()
  askedFor.clear()
  nowSaid.set('file_story_waits', { status: 'waiting', lines: [], truncated: false })
  nowSaid.set('file_story_gave_up', { status: 'unread', lines: [], truncated: false })
  nowSaid.set('file_story_read_since', readNow)
  stored.text = async fileId => {
    askedFor.add(fileId)
    return nowSaid.get(fileId) ?? { status: 'failed', lines: [], truncated: false }
  }
  return () => { stored.text = text }
}

export const IssueFilesWaiting: Story = {
  ...page('/issue/ADV-1', { setup: withIssueFiles(WAITING_FILES), beforeEach: answerForFiles }),
  name: 'Files Legan could not read right now, on a work item',
  play: async () => {
    const says = (name: string, words: string) => waitFor(async () => expect(await fileRow(name)).toHaveAccessibleName(expect.stringContaining(words)))
    const saysNothing = (name: string) => waitFor(async () => expect(await fileRow(name)).not.toHaveAccessibleName(/Legan|read/))
    await says('lease.pdf', WAITS)
    await says('market-plan.docx', GAVE_UP)
    await saysNothing('opening-hours.txt')
    await says('orders.csv', GAVE_UP)
    await expect([...askedFor].toSorted()).toEqual(['file_story_gave_up', 'file_story_read_since', 'file_story_waits'])
    nowSaid.set('file_story_waits', readNow)
    await says('lease.pdf', WAITS)
    navigate('/issues')
    await waitFor(() => expect(screen.queryByRole('button', { name: /^lease\.pdf/ })).toBeNull())
    navigate('/issue/ADV-1')
    await saysNothing('lease.pdf')
    await says('orders.csv', GAVE_UP)
  },
}

const READING_FILES = [
  { fileId: 'file_story_reading', name: 'lease-agreement.pdf', size: 524288, text: 'waiting', lineCount: 0, truncated: false },
  { fileId: 'file_story_read', name: 'opening-hours.txt', size: 2048, text: 'ok', lineCount: 1, truncated: false },
]
const heldText: { answer: (text: Record<string, unknown>) => void; asked: number } = { answer: () => {}, asked: 0 }
const holdText = () => {
  const stored = api().files
  const { text } = stored
  const { promise, resolve } = Promise.withResolvers<Record<string, unknown>>()
  heldText.answer = resolve
  heldText.asked = 0
  stored.text = () => {
    heldText.asked++
    return promise
  }
  return () => { stored.text = text }
}
const READING = 'Reading the text…'

export const IssueFilesReading: Story = {
  ...page('/issue/ADV-1', { setup: withIssueFiles(READING_FILES), beforeEach: holdText }),
  name: 'A file Legan is still reading, on a work item',
  play: async () => {
    await waitFor(async () => expect(await fileRow('lease-agreement.pdf')).toHaveAccessibleName(expect.stringContaining(READING)))
    await expect(await fileRow('opening-hours.txt')).not.toHaveAccessibleName(expect.stringContaining(READING))
  },
}

export const IssueFilesReadingDark: Story = { ...IssueFilesReading, name: 'A file Legan is still reading, on a work item, dark', globals: { theme: 'dark' } }

export const IssueFilesReadingAt390: Story = {
  ...inFrame('pages--issue-files-reading', 390, 'A file still being read, at 390px'),
  name: 'At 390px the row of a file is as high while Legan reads it as after',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--issue-files-reading', (found: Document) => found.querySelector('.file-row-sep') !== null && found.querySelectorAll('.file-row').length === 2)
    const heights = [...doc.querySelectorAll('.file-row')].map(row => row.getBoundingClientRect().height)
    expect(heights[0]).toBeGreaterThan(0)
    expect(heights[0]).toBe(heights[1])
  },
}

export const IssueFilesReadingEnds: Story = {
  ...page('/issue/ADV-1', { setup: withIssueFiles(READING_FILES), beforeEach: holdText }),
  name: 'A file on a work item once Legan has read it',
  play: async () => {
    await waitFor(async () => expect(await fileRow('lease-agreement.pdf')).toHaveAccessibleName(expect.stringContaining(READING)))
    heldText.answer(readNow)
    await waitFor(async () => expect(await fileRow('lease-agreement.pdf')).not.toHaveAccessibleName(/Legan|read/i))
    const { asked } = heldText
    navigate('/issues')
    await waitFor(() => expect(screen.queryByRole('button', { name: /^lease-agreement\.pdf/ })).toBeNull())
    navigate('/issue/ADV-1')
    await waitFor(async () => expect(await fileRow('lease-agreement.pdf')).not.toHaveAccessibleName(/Legan|read/i))
    await expect(heldText.asked).toBe(asked)
    await expect(getState().issues.find(issue => issue.id === 'ADV-1')?.files?.map(file => file.text)).toEqual(['waiting', 'ok'])
  },
}

const SIZELESS = [
  { fileId: 'file_story_live', name: 'live-desc.csv', text: 'ok', lineCount: 12, truncated: false },
  { fileId: 'file_story_zero', name: 'renewals.csv', size: 0, text: 'ok', lineCount: 8, truncated: false },
  { fileId: 'file_story_null', name: 'quotes.csv', size: null, text: 'none', lineCount: 0, truncated: false },
]

export const IssueFilesWithoutSize: Story = {
  ...page('/issue/ADV-1', { setup: withIssueFiles(SIZELESS as IssueFile[]) }),
  name: 'Files on a work item with no size',
  play: async ({ canvasElement }) => {
    const live = await fileRow('live-desc.csv')
    await expect(live).toHaveAccessibleName('live-desc.csv')
    await expect(await fileRow('renewals.csv')).toHaveAccessibleName('renewals.csv')
    await expect(await fileRow('quotes.csv')).toHaveAccessibleName(`quotes.csv ${fileNote(SIZELESS[2])!.text}`)
    await expect(canvasElement.ownerDocument.body.textContent).not.toMatch(/NaN|undefined|null B/)
    await userEvent.click(live)
    const dialog = await screen.findByRole('dialog', { name: 'live-desc.csv' })
    await expect(dialog.textContent).not.toMatch(/NaN|undefined/)
  },
}

const LATE = 'act-in_story_late'
const LATE_TEXT = 'One more thing: add the venue cost, $2k, to the budget.'
const LATE_FILE = { fileId: 'file_story_venue', path: 'inputs/venue-quote.pdf', name: 'venue-quote.pdf' }
const withUnsent = (fields: Partial<ActivityItem> = {}) => () => {
  const path = channelRequest()
  update(s => ({ activity: { ...s.activity, [ID]: [...s.activity[ID]!, {
    id: LATE, issue: ID, kind: 'comment', who: null, text: LATE_TEXT, at: at(9, 30), replies: [], attach: [LATE_FILE], source: telegram, unsent: true, ...fields,
  }] } }))
  return path
}
const withOnlyUnsent = () => {
  const path = withUnsent()()
  update(s => ({ agentSessions: s.agentSessions.filter(x => x.id !== SESSION), activity: { ...s.activity, [ID]: s.activity[ID]!.filter(a => a.id === 'act-' + MAIL || a.id === LATE) } }))
  return path
}
const lateRecord = () => getState().activity[ID]!.find(a => a.id === LATE)!
const lateComment = async () => (await screen.findByText(LATE_TEXT)).closest('article')!
const showLate = async () => (await lateComment()).scrollIntoView({ block: 'center' })
const lastAsk = () => getState().agentSessions.find(x => x.id === SESSION)?.activities.filter(a => a.type === 'prompt').at(-1)

export const UnsentChannelMessage: Story = {
  ...page('/issue', { setup: withOnlyUnsent }),
  name: 'A channel message not sent to Legan yet',
  play: async () => {
    const comment = within(await lateComment())
    expect(comment.getByText('Not sent to Legan yet')).toBeInTheDocument()
    expect(comment.getAllByRole('button', { name: 'Send to Legan' })).toHaveLength(1)
    expect(comment.getByText('venue-quote.pdf')).toBeInTheDocument()
    expect(screen.getAllByText('Not sent to Legan yet')).toHaveLength(1)
    await showLate()
  },
}
export const UnsentChannelMessageDark: Story = { ...page('/issue', { setup: withOnlyUnsent }), name: 'A channel message not sent to Legan yet, dark', globals: { theme: 'dark' }, play: () => showLate() }

export const UnsentChannelMessageSending: Story = {
  ...page('/issue', { setup: withUnsent() }),
  name: 'Sending a channel message to Legan',
  play: async () => {
    const comment = within(await lateComment())
    await userEvent.click(comment.getByRole('button', { name: 'Send to Legan' }))
    await waitFor(() => expect(lateRecord().unsent).toBeNull())
    expect(lastAsk()?.body).toContain(LATE_TEXT)
    expect(lastAsk()?.files).toEqual([LATE_FILE.name])
    expect(screen.queryByText('Not sent to Legan yet')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Send to Legan' })).toBeNull()
  },
}

export const UnsentChannelMessageSent: Story = {
  ...page('/issue', { setup: withUnsent({ unsent: null }) }),
  name: 'A channel message already sent to Legan',
  play: async () => {
    const comment = within(await lateComment())
    expect(comment.queryByText('Not sent to Legan yet')).toBeNull()
    expect(comment.queryByRole('button', { name: 'Send to Legan' })).toBeNull()
  },
}

export const UnsentChannelMessageNoAgent: Story = {
  ...page('/issue', { setup: () => { const path = withUnsent()(); update(s => ({ computer: { ...s.computer, enabled: { claude: false, codex: false } } })); return path } }),
  name: 'Sending a channel message to Legan with every agent off',
  play: async () => {
    const comment = within(await lateComment())
    await userEvent.click(comment.getByRole('button', { name: 'Send to Legan' }))
    expect(await screen.findByText(/No agent on this computer can run this yet/)).toBeInTheDocument()
    expect(lastAsk()?.body).toContain(LATE_TEXT)
  },
}

const issueRecord = (id: string) => getState().issues.find(i => i.id === id)
const withHaikuRun = () => update(s => ({ agentSessions: [{
  id: 'ses-haiku', issue: 'ADV-82', document: null, project: 'q1-launch', title: 'Review the client FAQ', creator: s.session.me, createdAt: '2026-12-16T09:00:00.000Z',
  agent: 'claude', sessionId: null, plan: null, folder: 'ADV-82-haiku',
  activities: [{ id: 'act-haiku', runId: 'run-haiku', at: '2026-12-16T09:04:00.000Z', type: 'response', body: 'The FAQ answers all twelve questions from the launch brief.' }],
  runs: [{ id: 'run-haiku', state: 'done', agent: 'claude', model: 'haiku', startedAt: '2026-12-16T09:00:05.000Z', endedAt: '2026-12-16T09:04:00.000Z' }],
}, ...s.agentSessions] }))

export const BuildPickIsKept: Story = {
  ...page('/issue/ADV-82'),
  name: 'A Build model pick is kept on the work item',
  play: async () => {
    const models = await openMenuOf('Build model: Claude Opus')
    await userEvent.click(models.getByRole('menuitemradio', { name: 'Claude Haiku' }))
    await waitFor(() => expect(issueRecord('ADV-82')!.build).toEqual(expect.objectContaining({ agent: 'claude', model: 'haiku' })))
    expect(await screen.findByRole('button', { name: 'Build model: Claude Haiku' })).toBeInTheDocument()
  },
}

export const BuildChipShowsRunModel: Story = {
  ...page('/issue/ADV-82', { setup: withHaikuRun }),
  name: 'The Build model chip shows the model the last run used',
  play: async () => {
    expect(await screen.findByRole('button', { name: 'Build model: Claude Haiku' })).toBeInTheDocument()
    const models = await openMenuOf('Build model: Claude Haiku')
    await userEvent.click(models.getByRole('menuitemradio', { name: 'Claude Sonnet' }))
    expect(await screen.findByRole('button', { name: 'Build model: Claude Sonnet' })).toBeInTheDocument()
    await waitFor(() => expect(getState().agentSessions.find(x => x.id === 'ses-haiku')!.model).toBe('sonnet'))
  },
}

const replyRecord = (run: string, minute: number, delivery: Delivery, text: string, attach: ActivityFile[] = []) => ({ id: 'act-reply-' + run, issue: ID, kind: 'event', who: null, text, at: at(9, minute), attach, delivery }) satisfies ActivityItem
const DELIVERIES = [
  replyRecord('run_story_sent', 40, { channel: 'email', what: 'result', outcome: 'sent', reason: null }, 'Legan replied by email with the brief.', [{ fileId: 'file_story_brief', name: 'q1-launch-brief.pdf' }]),
  replyRecord('run_story_refused', 41, { channel: 'telegram', what: 'question', outcome: 'not_sent', reason: 'not_connected' }, 'Legan’s question could not be sent on Telegram because Telegram is not connected.'),
  replyRecord('run_story_lost', 42, { channel: 'telegram', what: 'result', outcome: 'unknown', reason: 'lost_contact' }, 'Legan lost contact with Telegram while sending its reply, so it may not have arrived.'),
  replyRecord('run_story_part', 43, { channel: 'telegram', what: 'result', outcome: 'part', reason: 'held_back' }, 'Sent part of the result on Telegram. Legan held back the rest because it can no longer be shared.'),
]
const withDeliveries = () => {
  const path = channelRequest()
  update(s => ({ agentSessions: s.agentSessions.filter(x => x.id !== SESSION), activity: { ...s.activity, [ID]: [...s.activity[ID]!.filter(a => a.id === 'act-' + MAIL), ...DELIVERIES] } }))
  return path
}
const deliveryRow = async (text: string) => (await screen.findByText(text)).closest('li')!

export const ChannelReplies: Story = {
  ...page('/issue', { setup: withDeliveries }),
  name: 'What happened to each reply on a channel',
  play: async () => {
    const outcomes: (string | undefined)[] = []
    for (const r of DELIVERIES) {
      const row = await deliveryRow(r.text)
      const mark = row.querySelector('.ev-delivery')
      expect(mark).not.toBeNull()
      outcomes.push([...mark!.classList].find(c => c.startsWith('is-')))
      if (r.delivery.outcome === 'sent') expect(within(row).getByText('q1-launch-brief.pdf')).toBeInTheDocument()
    }
    expect(outcomes).toEqual(['is-sent', 'is-not_sent', 'is-unknown', 'is-part'])
    const shapes = DELIVERIES.map(r => screen.getByText(r.text).closest('li')!.querySelector('.ev-delivery')!.innerHTML)
    expect(new Set(shapes).size).toBe(4)
  },
}
export const ChannelRepliesDark: Story = { ...page('/issue', { setup: withDeliveries }), name: 'What happened to each reply on a channel, dark', globals: { theme: 'dark' } }

export const IssueToolbarPhone: Story = { ...page('/issue/ADV-1'), name: 'Issue toolbar, phone base' }

const shownIn = (el: Element | null | undefined): boolean => !!el && el.checkVisibility() && el.getClientRects().length > 0

const TOOLBAR_BASE = 'pages--issue-toolbar-phone'

const toolbarAt = (width: number): Story => ({
  ...inFrame(TOOLBAR_BASE, width, 'Issue toolbar at ' + width + 'px'),
  name: 'Issue toolbar in a ' + width + 'px window keeps Build whole, Build and Agent labelled, and Copy in Issue options',
  play: async ({ canvasElement }) => {
    const { frame, doc } = await frameReady(canvasElement, TOOLBAR_BASE, (found: Document) => !!found.querySelector('.iss-tools .iss-build'))
    const tools = doc.querySelector<HTMLElement>('.iss-tools')!
    const body = tools.closest<HTMLElement>('.iss-body')!
    const panel = tools.closest('.panel')!
    await waitFor(() => {
      const edge = box(panel)
      const left = edge.left + panel.clientLeft
      const right = left + panel.clientWidth
      for (const part of tools.children) {
        if (!shownIn(part)) continue
        const at = box(part)
        expect(at.left, (part.className || part.tagName) + ' starts inside the page').toBeGreaterThanOrEqual(left - .5)
        expect(at.right, (part.className || part.tagName) + ' ends inside the page').toBeLessThanOrEqual(right + .5)
      }
      expect(tools.scrollWidth, 'the toolbar row does not overflow').toBeLessThanOrEqual(tools.clientWidth)
      expect(body.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(body.clientWidth)
    }, { timeout: 3000 })
    const build = tools.querySelector('.iss-run')!
    const mark = build.querySelector('.ico')!
    expect(box(mark).left, 'the Build mark is whole').toBeGreaterThanOrEqual(box(panel).left + panel.clientLeft - .5)
    expect(build.textContent).toContain('Build')
    expect(shownIn(tools.querySelector('.iss-agent .agent-label')), 'Agent keeps its label').toBe(true)
    expect(shownIn(tools.querySelector('.iss-model')), 'the model picker stays').toBe(true)
    doc.querySelector<HTMLElement>('[aria-label="Issue options"]')!.click()
    const copy = await waitFor(() => {
      const found = [...doc.querySelectorAll('[role=menuitem]')].find(item => /^Copy\b/.test(item.textContent.trim()) && item.getAttribute('aria-haspopup') === 'menu')
      expect(found, 'Issue options still offers Copy').toBeTruthy()
      return found
    })
    expect(copy).toBeTruthy()
    doc.dispatchEvent(new (frame.contentWindow as Window & typeof globalThis).KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  },
})

export const IssueToolbarAt390 = toolbarAt(390)
export const IssueToolbarAt320 = toolbarAt(320)

export const IssueToolbarWide: Story = {
  ...page('/issue/ADV-1'),
  name: 'Issue toolbar at full width shows every label',
  play: async () => {
    const tools = await waitFor(() => {
      const found = document.querySelector('.iss-tools')
      expect(found).toBeTruthy()
      return found!
    })
    if (innerWidth < 1200) return
    for (const label of ['Copy issue URL', 'Copy issue ID']) expect(shownIn(tools.querySelector('[aria-label="' + label + '"]')), label).toBe(true)
    expect(shownIn(tools.querySelector('.iss-agent .agent-label'))).toBe(true)
    const name = await waitFor(() => {
      const found = document.querySelector('.iss-model .iss-model-name')
      expect(shownIn(found), 'the model shows its name').toBe(true)
      return found!
    })
    expect(name.textContent.trim().length).toBeGreaterThan(0)
    expect(document.querySelector('.iss-run')!.textContent).toContain('Build')
  },
}

const MANY_LABELS = ([
  ['ml-launch', '🚀 Ra mắt sản phẩm', '#43987C'],
  ['ml-enterprise', 'Khách hàng doanh nghiệp lớn', '#CD8654'],
  ['ml-mail', '📧 Thư khách hàng', '#BA6666'],
  ['ml-top', 'Ưu tiên cao nhất quý này', '#7394B8'],
  ['ml-legal', 'Pháp lý & hợp đồng', '#43987C'],
  ['ml-money', '💰 Tài chính', '#CD8654'],
  ['ml-region', 'Đông Nam Á', '#BA6666'],
  ['ml-review', 'Cần Tuấn duyệt', '#7394B8'],
  ['ml-bill', '🧾 Hoá đơn', '#43987C'],
  ['ml-wait', 'Chờ phản hồi từ khách', '#CD8654'],
  ['ml-report', 'Báo cáo', '#BA6666'],
  ['ml-late', '🔥 Trễ hạn', '#7394B8'],
] satisfies [string, string, string][]).map(([id, name, color]) => ({ id, name, color }))

const withLabels = (ids: string[]) => () => update(s => ({
  labels: [...s.labels, ...MANY_LABELS],
  issues: s.issues.map(i => i.id === 'ADV-1' ? { ...i, labels: ids } : i),
}))

export const IssueTwelveLabels: Story = { ...page('/issue/ADV-1', { setup: withLabels(MANY_LABELS.map(l => l.id)) }), name: 'A work item with twelve labels' }
export const IssueThreeLabels: Story = { ...page('/issue/ADV-1', { setup: withLabels(['email', 'audience', 'invoice']) }), name: 'A work item with three labels' }

const labelsIn = async (canvasElement: HTMLElement, id: string) => {
  const { frame, doc } = await frameReady(canvasElement, id, (found: Document) => found.querySelectorAll('.iss-inline .iss-label').length > 0 && !!found.querySelector('.iss-desc'))
  return { frame, doc, labels: [...doc.querySelectorAll('.iss-inline .iss-label')], add: doc.querySelector<HTMLElement>('.iss-inline [aria-label="Add label"]')! }
}

const labelsClear = async (canvasElement: HTMLElement, id: string, count: number) => {
  const { frame, doc, labels, add } = await labelsIn(canvasElement, id)
  expect(labels).toHaveLength(count)
  const chips = [...doc.querySelectorAll('.iss-inline :is(.proplist-row, .iss-label)'), add]
  const boxes = chips.map(box)
  const clash: string[] = []
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b, j) => { if (overlaps(a, b)) clash.push((chips[i]!.textContent || 'Add label') + ' / ' + (chips[i + 1 + j]!.textContent || 'Add label')) }))
  expect(clash.join(', '), 'no two chips overlap').toBe('')
  const next = doc.querySelector('.iss-main > .iss-sends') ?? doc.querySelector('.iss-desc')
  const end = Math.max(...boxes.map(r => r.bottom))
  expect(end, 'the chips end above ' + next!.className).toBeLessThanOrEqual(box(next!).top + .5)
  const column = box(doc.querySelector('.iss-main')!)
  for (const r of boxes) expect(r.right, 'every chip ends inside the column').toBeLessThanOrEqual(column.right + .5)
  return { frame, doc, labels, add }
}

const twelveLabelsAt = (width: number): Story => ({
  ...inFrame('pages--issue-twelve-labels', width, 'Twelve labels at ' + width + 'px'),
  name: 'Twelve labels at ' + width + 'px wrap clear of each other and of what follows, and + opens the labels menu at itself',
  play: async ({ canvasElement }) => {
    const { frame, doc, add } = await labelsClear(canvasElement, 'pages--issue-twelve-labels', 12)
    add.scrollIntoView({ block: 'center' })
    add.click()
    const menu = await waitFor(() => {
      const found = doc.querySelector('[role=menu]')
      expect(found, 'the labels menu opens').toBeTruthy()
      return found!
    })
    const at = box(add)
    const shown = box(menu)
    const apart = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, b0 - a1, a0 - b1)
    expect(apart(at.top, at.bottom, shown.top, shown.bottom), 'the menu opens at + top to bottom').toBeLessThanOrEqual(12)
    expect(apart(at.left, at.right, shown.left, shown.right), 'the menu opens at + side to side').toBeLessThanOrEqual(12)
    doc.dispatchEvent(new (frame.contentWindow as Window & typeof globalThis).KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  },
})

export const IssueInline12LabelsAt768 = twelveLabelsAt(768)
export const IssueInline12LabelsAt390 = twelveLabelsAt(390)
export const IssueInline12LabelsAt320 = twelveLabelsAt(320)

export const IssueInline3LabelsAt390: Story = {
  ...inFrame('pages--issue-three-labels', 390, 'Three labels at 390px'),
  name: 'Three labels at 390px keep the chip height and stay clear of what follows',
  play: async ({ canvasElement }) => {
    const { labels, add } = await labelsClear(canvasElement, 'pages--issue-three-labels', 3)
    for (const label of labels) expect(Math.round(box(label).height)).toBe(Math.round(box(add).height))
  },
}

const LONG_LINKS = [
  'Biên bản họp hội đồng quản trị về kế hoạch mở rộng thị trường Đông Nam Á giai đoạn 2027–2030',
  'Phân tích doanh thu theo từng khu vực và từng dòng sản phẩm, bản sửa đổi lần thứ ba',
  'Hợp_đồng_dịch_vụ_Northwind_Industries_Holdings_số_0042_bản_ký_cuối_cùng',
]

const withLongLinks = () => update(s => ({
  documents: [...s.documents, ...LONG_LINKS.map((title, n) => ({ ...WORK_DOCS, id: 'doc-story-link-' + n, title, project: null, issue: 'ADV-1' }))],
  issues: s.issues.map(i => i.id === 'ADV-1' ? { ...i, links: ['Tax alert brief', ...LONG_LINKS] } : i),
}))

export const IssueLongLinks: Story = { ...page('/issue/ADV-1', { setup: withLongLinks }), name: 'A work item linking documents with long names' }

const tipOf = (doc: Document) => doc.querySelector('[role=tooltip]')?.textContent ?? null
const hoverChip = (doc: Document, chip: Element) => {
  const win = doc.defaultView!
  chip.dispatchEvent(new win.MouseEvent('mouseover', { bubbles: true, relatedTarget: doc.body }))
  chip.dispatchEvent(new win.MouseEvent('mouseenter', { relatedTarget: doc.body }))
}
const leaveChip = (doc: Document, chip: Element) => {
  const win = doc.defaultView!
  chip.dispatchEvent(new win.MouseEvent('mouseout', { bubbles: true, relatedTarget: doc.body }))
  chip.dispatchEvent(new win.MouseEvent('mouseleave', { relatedTarget: doc.body }))
}
const tabTo = (doc: Document, chip: HTMLElement) => {
  ;(doc.activeElement || doc.body).dispatchEvent(new doc.defaultView!.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
  chip.focus()
}
const linkChips = async (canvasElement: HTMLElement) => {
  const { doc } = await frameReady(canvasElement, 'pages--issue-long-links', (found: Document) => found.querySelectorAll('.iss-links .chip').length === 4)
  return { doc, chips: [...doc.querySelectorAll<HTMLElement>('.iss-links .chip')] }
}

export const IssueLongLinksAt320: Story = {
  ...inFrame('pages--issue-long-links', 320, 'Long document links at 320px'),
  name: 'Linked documents with long names fit a 320px column, end in an ellipsis, and name themselves in a tooltip on hover and on focus',
  play: async ({ canvasElement }) => {
    const { doc, chips } = await linkChips(canvasElement)
    const column = box(doc.querySelector('.iss-main')!)
    for (const chip of chips) expect(box(chip).right, chip.textContent + ' ends inside the column').toBeLessThanOrEqual(column.right + .5)
    for (const name of LONG_LINKS) {
      const chip = chips.find(el => el.textContent.includes(name))!
      expect(chip, name + ' is linked').toBeTruthy()
      expect(chip.hasAttribute('title'), 'no native tooltip').toBe(false)
      const text = [...chip.children].find(el => !el.classList.contains('ico') && el.textContent === name)!
      expect(text, 'the name sits in its own box').toBeTruthy()
      const style = getComputedStyle(text)
      expect(style.textOverflow).toBe('ellipsis')
      expect(['clip', 'hidden']).toContain(style.overflowX)
      expect(text.scrollWidth, 'the long name is cut short').toBeGreaterThan(text.clientWidth)
    }
    const short = chips.find(el => el.textContent.includes('Tax alert brief'))!
    expect(short.scrollWidth, 'a short name is whole').toBeLessThanOrEqual(short.clientWidth)
    const cut = chips.find(el => el.textContent.includes(LONG_LINKS[0]!))!
    hoverChip(doc, cut)
    await waitFor(() => expect(tipOf(doc), 'the cut chip names itself on hover').toBe(LONG_LINKS[0]), { timeout: 3000 })
    expect(doc.querySelectorAll('[role=tooltip]').length, 'the cut chip has one tooltip').toBe(1)
    leaveChip(doc, cut)
    await waitFor(() => expect(tipOf(doc), 'the hover tooltip closes').toBeNull())
    tabTo(doc, cut)
    await waitFor(() => expect(tipOf(doc), 'the cut chip names itself on keyboard focus').toBe(LONG_LINKS[0]), { timeout: 3000 })
    cut.blur()
    await waitFor(() => expect(tipOf(doc)).toBeNull())
  },
}

export const IssueLongLinksWhole: Story = {
  ...inFrame('pages--issue-long-links', 1440, 'Long document links at 1440px'),
  name: 'At 1440px linked documents show their whole names and no tooltip',
  play: async ({ canvasElement }) => {
    const { doc, chips } = await linkChips(canvasElement)
    const nameOf = (chip: Element) => [...chip.children].find(el => !el.classList.contains('ico'))!
    const whole = chips.find(el => LONG_LINKS.some(name => el.textContent.includes(name)) && nameOf(el).scrollWidth <= nameOf(el).clientWidth)!
    expect(whole, 'a long name shows whole at 1440px').toBeTruthy()
    hoverChip(doc, whole)
    await new Promise(done => setTimeout(done, 900))
    expect(tipOf(doc), 'no tooltip on hover').toBeNull()
    leaveChip(doc, whole)
    tabTo(doc, whole)
    await new Promise(done => setTimeout(done, 300))
    expect(tipOf(doc), 'no tooltip on focus').toBeNull()
  },
}

const LONG_SUB = 'Kiểm tra lại số liệu doanh thu khu vực Đông Nam Á và đối chiếu với hoá đơn đã gửi cho khách hàng doanh nghiệp trong quý IV'

const withLongSub = () => update(s => ({ issues: s.issues.map(i => i.id === 'ADV-92' ? { ...i, title: LONG_SUB } : i) }))

export const IssueLongSubIssue: Story = { ...page('/issue/ADV-1', { setup: withLongSub }), name: 'A sub-issue with a long title' }

const subSpacing = (doc: Document) => {
  const row = [...doc.querySelectorAll('.iss-sub')].find(el => el.textContent.includes(LONG_SUB.slice(0, 20)))!
  const title = row.querySelector('.iss-sub-title')!
  const avatar = row.lastElementChild!
  return { status: Math.round(box(title).left - box(row.querySelector('.iss-sub-st')!).right), avatar: box(avatar).left - box(title).right, cut: title.scrollWidth > title.clientWidth }
}

const checkSubSpacing = (spacing: ReturnType<typeof subSpacing>) => {
  expect(spacing.cut, 'the long title is cut short').toBe(true)
  expect(spacing.avatar, 'the title stops at least 8px before the avatar').toBeGreaterThanOrEqual(8)
  expect(spacing.status, 'the status keeps 12px to the title').toBe(12)
}

export const IssueLongSubIssueGap: Story = {
  ...page('/issue/ADV-1', { setup: withLongSub }),
  name: 'A long sub-issue title stops 8px before its avatar and keeps 12px after its status',
  play: async () => {
    await screen.findByText(LONG_SUB)
    checkSubSpacing(subSpacing(document))
  },
}

export const IssueLongSubIssueAt320: Story = {
  ...inFrame('pages--issue-long-sub-issue', 320, 'A long sub-issue at 320px'),
  name: 'At 320px a long sub-issue title stops 8px before its avatar and keeps 12px after its status',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--issue-long-sub-issue', (found: Document) => [...found.querySelectorAll('.iss-sub-title')].some(el => el.textContent === LONG_SUB))
    checkSubSpacing(subSpacing(doc))
  },
}

const LONG_PERSON = 'Nguyễn Thị Phương Thảo Trần-Hoàng Bảo Ngọc'
const LONG_FILE = 'Hợp_đồng_dịch_vụ_Northwind_Industries_Holdings_số_0042_bản_ký_cuối_cùng'

const withLongActivity = () => update(s => ({
  people: [...s.people, { id: 'wc-long', name: LONG_PERSON, first: 'Thảo', initials: 'NW', color: '#68628B', email: 'thao@northwind.example', title: 'Kế toán trưởng', role: 'Member', teams: ['mkt'], online: false } as Person],
  activity: {
    ...s.activity,
    'ADV-1': [
      ...(s.activity['ADV-1'] || []),
      { id: 'wc-e1', kind: 'event', who: 'wc-long', text: 'đã liên kết tài liệu ' + LONG_FILE, time: 'Mar 1, 2024' },
      { id: 'wc-c1', kind: 'comment', who: 'wc-long', text: 'Đoạn 99: số liệu đã đối chiếu xong.', time: 'Mar 2, 2024' },
    ],
  },
}))

const DATED_CODE = 'BIENBANDOICHIEUQ4NORTHWIND24'
const withDatedActivity = () => {
  withLongActivity()
  update(s => ({ activity: { ...s.activity, 'ADV-1': [...s.activity['ADV-1']!, { id: 'wc-e2', kind: 'event', who: 'wc-long', text: 'đã gửi biên bản ' + DATED_CODE, time: 'Mar 3, 2024' }] } }))
}

export const IssueLongActivityDated: Story = {
  ...page('/issue/ADV-1', { setup: withDatedActivity }),
  name: 'Activity whose last event ends in a long code, so its date has no room beside it',
  play: async () => {
    const event = await waitFor(() => {
      const found = [...document.querySelectorAll('.actfeed-event')].find(el => el.textContent.includes(DATED_CODE))
      expect(found).toBeTruthy()
      return found!
    })
    event.scrollIntoView({ block: 'center' })
  },
}

export const IssueLongActivity: Story = {
  ...page('/issue/ADV-1', { setup: withLongActivity }),
  name: 'Activity from a person with a long name about a long file',
  play: async () => {
    const card = await waitFor(() => {
      const found = [...document.querySelectorAll('.actfeed-card')].find(el => el.textContent.includes('Đoạn 99'))
      expect(found).toBeTruthy()
      return found!
    })
    card.scrollIntoView({ block: 'center' })
  },
}

export const IssueLongActivityAt320: Story = {
  ...inFrame('pages--issue-long-activity', 320, 'Long activity at 320px'),
  name: 'At 320px an activity line wraps a long file name and keeps its date, and a comment keeps 12 letters of a long name and the full date',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--issue-long-activity', (found: Document) => [...found.querySelectorAll('.actfeed-event')].some(el => el.textContent.includes(LONG_FILE)))
    const event = [...doc.querySelectorAll('.actfeed-event')].find(el => el.textContent.includes(LONG_FILE))!
    const text = event.querySelector('.actfeed-text')!
    const feed = box(event)
    expect(text.scrollWidth, 'the event line is not clipped').toBeLessThanOrEqual(text.clientWidth + 1)
    expect(box(text).right, 'the event line ends inside the feed').toBeLessThanOrEqual(feed.right + .5)
    const date = event.querySelector('.actfeed-time')!
    expect(date.textContent).toBe('Mar 1, 2024')
    expect(box(date).right, 'the event date shows inside the feed').toBeLessThanOrEqual(feed.right + .5)
    expect(box(date).width).toBeGreaterThan(20)
    const card = [...doc.querySelectorAll('.actfeed-card')].find(el => el.textContent.includes('Đoạn 99'))!
    const actor = card.querySelector('.actfeed-card-head .actfeed-actor')!
    const probe = doc.createElement('span')
    probe.style.cssText = 'position: absolute; visibility: hidden; white-space: nowrap'
    probe.textContent = LONG_PERSON.slice(0, 12)
    actor.after(probe)
    const twelve = box(probe).width
    probe.remove()
    expect(box(actor).width, 'the comment keeps at least 12 letters of the name').toBeGreaterThanOrEqual(twelve)
    const time = card.querySelector('.actfeed-card-head .actfeed-time')!
    expect(time.textContent).toBe('Mar 2, 2024')
    expect(time.scrollWidth, 'the full date shows').toBeLessThanOrEqual(time.clientWidth)
    expect(box(time).right, 'the date ends inside the card').toBeLessThanOrEqual(box(card).right + .5)
    for (const part of card.querySelectorAll('.actfeed-card-head > *')) expect(box(part).right, (part.className || part.tagName) + ' ends inside the card').toBeLessThanOrEqual(box(card).right + .5)
    const glyph = card.querySelector('.actfeed-card-head .actfeed-glyph')!
    expect(Math.abs((box(glyph).top + box(glyph).bottom) / 2 - (box(actor).top + box(actor).bottom) / 2), 'the name stays on the avatar\'s row').toBeLessThanOrEqual(2)
  },
}

const breaksIn = (el: Element) => {
  const doc = el.ownerDocument
  const walker = doc.createTreeWalker(el, 4)
  const chars: { ch: string; top: number | null }[] = []
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.parentElement!.closest('time')) continue
    for (let i = 0; i < node.length; i++) {
      const range = doc.createRange()
      range.setStart(node, i)
      range.setEnd(node, i + 1)
      chars.push({ ch: node.data[i]!, top: range.getClientRects()[0]?.top ?? null })
    }
  }
  const breaks: { before: string; next: string }[] = []
  let last: number | null = null
  chars.forEach((c, i) => {
    if (c.top == null) return
    if (last != null && c.top > last + 2) breaks.push({ before: chars.slice(0, i).map(x => x.ch).join(''), next: c.ch })
    last = c.top
  })
  return breaks
}

const fileBreaks = (width: number): Story => ({
  ...inFrame('pages--issue-long-activity', width, `Long file name at ${width}px`),
  name: `At ${width}px a long file name in an activity line breaks only before its underscores, never inside a word, and reads the same`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--issue-long-activity', (found: Document) => [...found.querySelectorAll('.actfeed-event')].some(el => el.textContent.includes(LONG_FILE)))
    const text = [...doc.querySelectorAll('.actfeed-event')].find(el => el.textContent.includes(LONG_FILE))!.querySelector('.actfeed-text')!
    expect(text.textContent).toContain('đã liên kết tài liệu ' + LONG_FILE)
    const from = text.textContent.indexOf(LONG_FILE)
    const breaks = breaksIn(text)
    for (const { before, next } of breaks) expect(/[\s-]$/.test(before) || '_-./'.includes(next), `the line breaks between "${before.slice(-24)}" and "${next}"`).toBe(true)
    const inFile = breaks.filter(({ before }) => before.length > from && before.length < from + LONG_FILE.length)
    expect(inFile.length, 'the file name wraps').toBeGreaterThan(0)
    for (const { before, next } of inFile) expect(next, `the file name's line after "${before.slice(-16)}" starts with _`).toBe('_')
  },
})
export const IssueLongFileBreaksAt320 = fileBreaks(320)
export const IssueLongFileBreaksAt390 = fileBreaks(390)

export const IssueLongActivityGlyphAt320: Story = {
  ...inFrame('pages--issue-long-activity', 320, 'Long activity glyph at 320px'),
  name: 'At 320px the avatar of a wrapped activity line sits on the line with the name',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--issue-long-activity', (found: Document) => [...found.querySelectorAll('.actfeed-event')].some(el => el.textContent.includes(LONG_FILE)))
    const event = [...doc.querySelectorAll('.actfeed-event')].find(el => el.textContent.includes(LONG_FILE))!
    const text = event.querySelector('.actfeed-text')!
    const line = parseFloat(getComputedStyle(text).lineHeight)
    expect(box(text).height / line, 'the event wraps onto several lines').toBeGreaterThanOrEqual(3)
    const first = event.querySelector('.actfeed-actor')!.getClientRects()[0]!
    const glyph = box(event.querySelector('.actfeed-glyph')!)
    expect(Math.abs((glyph.top + glyph.bottom) / 2 - (first.top + first.bottom) / 2), 'the avatar is centred on the first line').toBeLessThanOrEqual(1)
  },
}

export const IssueComposerPlaceholder: Story = {
  ...page('/issue/ADV-1'),
  name: 'Issue comment box, scrolled into view',
  play: async () => {
    const composer = await waitFor(() => {
      const found = document.querySelector('.composer.comment')
      expect(found).toBeTruthy()
      return found!
    })
    const frame = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    let last: number | null = null
    for (let i = 0; i < 20; i++) {
      composer.scrollIntoView({ block: 'end' })
      await frame()
      const bottom = composer.getBoundingClientRect().bottom
      if (bottom === last) break
      last = bottom
    }
  },
}

export const IssueComposerPlaceholderAt320: Story = {
  ...inFrame('pages--issue-composer-placeholder', 320, 'Comment composer at 320px'),
  name: 'At 320px the comment and reply boxes drop their avatar, so the whole placeholder fits on one line and the boxes match',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--issue-composer-placeholder', (found: Document) => !!found.querySelector('.composer.comment .composer-input') && !!found.querySelector('.composer.reply .composer-input'))
    const comment = doc.querySelector<HTMLTextAreaElement>('.composer.comment .composer-input')!
    const reply = doc.querySelector<HTMLTextAreaElement>('.composer.reply .composer-input')!
    expect(comment.value).toBe('')
    expect(comment.placeholder).toBe('Leave a comment…')
    for (const input of [comment, reply]) {
      const style = getComputedStyle(input)
      const copy = doc.createElement('span')
      copy.style.cssText = 'position: absolute; visibility: hidden; white-space: pre'
      copy.style.font = style.font
      copy.style.letterSpacing = style.letterSpacing
      copy.style.fontFeatureSettings = style.fontFeatureSettings
      copy.textContent = input.placeholder
      doc.body.append(copy)
      const range = doc.createRange()
      range.selectNodeContents(copy)
      const text = range.getBoundingClientRect().width
      copy.remove()
      const room = box(input).width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      const card = input.closest('.composer-card')!
      const parts = [...card.children].map(el => (el.className || el.tagName) + ' ' + box(el).width.toFixed(2)).join(', ')
      expect(text, `"${input.placeholder}" is ${text.toFixed(2)}px in ${room.toFixed(2)}px of room; card ${box(card).width.toFixed(2)}px: ${parts}`).toBeLessThanOrEqual(room)
      expect(getComputedStyle(input.closest('.composer')!.querySelector('.composer-lead')!).display, 'the avatar is hidden at 320px').toBe('none')
    }
    const line = parseFloat(getComputedStyle(comment).lineHeight)
    await waitFor(() => expect(box(comment).height, 'the comment box is one line tall').toBeCloseTo(line, 0))
    expect(box(comment).height, 'the comment box matches a reply box').toBeCloseTo(box(reply).height, 0)
    const composer = comment.closest<HTMLElement>('.composer')!
    const lead = composer.querySelector('.composer-lead')!
    const view = doc.defaultView!
    const setValue = (value: string) => {
      Object.getOwnPropertyDescriptor(view.HTMLTextAreaElement.prototype, 'value')!.set!.call(comment, value)
      comment.dispatchEvent(new view.Event('input', { bubbles: true }))
    }
    try {
      for (const [width, shown] of [[270, false], [279, false], [280, true], [290, true]]) {
        composer.style.width = width + 'px'
        expect(getComputedStyle(lead).display !== 'none', `the avatar is ${shown ? 'shown' : 'hidden'} at ${width}px`).toBe(shown)
      }
      composer.style.width = ''
      comment.focus()
      expect(doc.activeElement, 'the comment box takes focus').toBe(comment)
      setValue('Đã kiểm tra danh sách người nhận, các liên kết và tiêu đề; bản sửa 2 sẵn sàng để gửi vào ngày 15.')
      await waitFor(() => expect(box(comment).height, 'a long comment wraps').toBeGreaterThan(line * 2))
      const send = composer.querySelector<HTMLButtonElement>('.composer-send')!
      expect(send.disabled || send.getAttribute('aria-disabled') === 'true', 'send is ready').toBe(false)
    } finally {
      composer.style.width = ''
      setValue('')
      comment.blur()
    }
    await waitFor(() => expect(box(comment).height).toBeCloseTo(line, 0))
  },
}

const textBefore = (date: Element) => {
  let node = date.previousSibling
  while (node && !node.textContent!.trim()) node = node.previousSibling
  const range = date.ownerDocument.createRange()
  range.selectNodeContents(node!)
  const rects = range.getClientRects()
  return rects[rects.length - 1]!
}

export const IssueLongActivityDateAt390: Story = {
  ...inFrame('pages--issue-long-activity-dated', 390, 'Long activity dates at 390px'),
  name: 'At 390px an activity date follows a real space, starts its own line flush when it wraps, and keeps its gap on a shared line',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--issue-long-activity-dated', (found: Document) => [...found.querySelectorAll('.actfeed-event')].some(el => el.textContent.includes(DATED_CODE)))
    const events = [...doc.querySelectorAll('.actfeed-event')]
    expect(events.find(el => el.textContent.includes(LONG_FILE))!.querySelector('.actfeed-text')!.textContent, 'a space comes before the date').toContain(LONG_FILE + ' Mar 1, 2024')
    const long = events.find(el => el.textContent.includes(DATED_CODE))!
    const text = long.querySelector('.actfeed-text')!
    const date = long.querySelector('.actfeed-time')!
    const before = textBefore(date)
    expect(box(date).top, 'the date wraps onto its own line').toBeGreaterThan(before.top + 4)
    expect(Math.abs(box(date).left - box(text).left), 'a wrapped date starts at the line\'s left edge').toBeLessThanOrEqual(.5)
    const shared = events.map(el => el.querySelector('.actfeed-time')!).filter(Boolean).filter(d => Math.abs(textBefore(d).top - box(d).top) < 4)
    expect(shared, 'the file name\'s date fits beside its last line').toContain(events.find(el => el.textContent.includes(LONG_FILE))!.querySelector('.actfeed-time'))
    for (const d of shared) {
      const gap = box(d).left - textBefore(d).right
      expect(gap, d.textContent + ' keeps its gap').toBeGreaterThanOrEqual(7)
      expect(gap, d.textContent + ' keeps its gap').toBeLessThanOrEqual(9)
    }
  },
}

export const IssueCommentDraft: Story = {
  ...page('/issue/ADV-1'),
  name: 'A comment reply links its draft and the compare view',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.rp-draft')).toBeTruthy())
    canvasElement.querySelector('.rp-draft')!.closest('.rp')!.scrollIntoView({ block: 'center' })
  },
}

const lineBoxes = (el: Element) => {
  const range = el.ownerDocument.createRange()
  range.selectNodeContents(el)
  const rects = [...range.getClientRects()].filter(r => r.width > 0)
  const first = rects.reduce((a, b) => (b.top < a.top - 1 || (Math.abs(b.top - a.top) <= 1 && b.left < a.left) ? b : a))
  return { first, lines: new Set(rects.map(r => Math.round(r.top))).size }
}
const draftLinkWhole = (width: number, oneLine: boolean | null): Story => ({
  ...inFrame('pages--issue-comment-draft', width, `Comment draft link at ${width}px`),
  name: `A comment's draft link at ${width}px keeps "revision 2" and "Compare edits" whole${oneLine === true ? ' on one line' : oneLine === false ? ', moving Compare edits under the name' : ''}`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--issue-comment-draft', (found: Document) => found.querySelectorAll('.rp-draft a').length === 2)
    await waitFor(() => {
      const draft = doc.querySelector('.rp-draft')!
      const [name, compare] = [...draft.querySelectorAll('a')] as [HTMLAnchorElement, HTMLAnchorElement]
      expect(name.textContent).toBe('Tax alert email, revision 2')
      expect(compare.textContent).toBe('Compare edits')
      expect(getComputedStyle(name).textOverflow, 'the name has no ellipsis').not.toBe('ellipsis')
      expect(name.scrollWidth, 'the name shows whole').toBeLessThanOrEqual(name.clientWidth || name.scrollWidth)
      const n = lineBoxes(name)
      const c = lineBoxes(compare)
      expect(c.lines, 'Compare edits stays on one line').toBe(1)
      const beside = Math.abs(c.first.top - n.first.top) <= 1
      const room = box(draft)
      const seen = `reply ${Math.round(room.left)}-${Math.round(room.right)}, name ${Math.round(n.first.left)}-${Math.round(box(name).right)} on ${n.lines} lines, Compare edits ${Math.round(c.first.left)}-${Math.round(box(compare).right)} on ${c.lines} lines`
      expect(box(compare).right, 'Compare edits ends inside the reply: ' + seen).toBeLessThanOrEqual(room.right + .5)
      expect(box(name).right, 'the name ends inside the reply: ' + seen).toBeLessThanOrEqual(room.right + .5)
      if (!beside) {
        expect(c.first.top, 'Compare edits sits under the name').toBeGreaterThan(n.first.top)
        expect(Math.abs(c.first.left - n.first.left), `Compare edits starts ${c.first.left - n.first.left}px from the name's left edge`).toBeLessThanOrEqual(1)
        const apart = (box(compare).top + box(compare).bottom) / 2 - (box(name).top + box(name).bottom) / 2
        expect(apart, `the stacked links' centres are ${apart}px apart, at least 24px for touch`).toBeGreaterThanOrEqual(24)
      }
      expect(n.lines === 1 || !beside, `the name breaks over ${n.lines} lines with Compare edits beside it`).toBe(true)
      const icon = box(draft.querySelector('.ico')!).top + box(draft.querySelector('.ico')!).height / 2
      const line = n.first.top + n.first.height / 2
      expect(Math.abs(icon - line), `the mail icon's middle is ${icon - line}px from the first line's middle`).toBeLessThanOrEqual(1.5)
      if (oneLine === true) expect(beside && n.lines === 1, 'name and Compare edits share one line').toBe(true)
      if (oneLine === false) expect(beside, 'at this width Compare edits moves under the name: ' + seen).toBe(false)
    })
  },
})
export const IssueCommentDraftAt320 = draftLinkWhole(320, false)
export const IssueCommentDraftAt390 = draftLinkWhole(390, null)
export const IssueCommentDraftAt1440 = draftLinkWhole(1440, true)

const LONG_ASSIGNEE = 'Nguyễn Thị Phương Thảo Trần-Hoàng (thao.tranhoang.ketoan@northwind-industries.example)'
const withLongAssignee = () => update(s => ({
  people: [...s.people, { id: 'wc-assignee', name: LONG_ASSIGNEE, first: 'Thảo', initials: 'NT', color: '#5B7F6A', email: 'thao.tranhoang.ketoan@northwind-industries.example', title: 'Kế toán', role: 'Member', teams: ['mkt'], online: false } as Person],
  issues: s.issues.map(i => i.id === 'ADV-1' ? { ...i, assignee: 'wc-assignee' } : i),
}))

export const IssueLongAssignee: Story = { ...page('/issue/ADV-1', { setup: withLongAssignee }), name: 'A work item assigned to someone with a long name' }

export const IssueLongAssigneeHover: Story = {
  ...page('/issue/ADV-1', { setup: withLongAssignee }),
  name: 'A work item assigned to someone with a long name, with the pointer on the assignee chip',
  play: async () => {
    const find = () => waitFor(() => {
      const found = [...document.querySelectorAll('.proplist-row')].find(el => el.textContent.includes(LONG_ASSIGNEE) && el.checkVisibility())
      expect(found).toBeTruthy()
      return found!
    })
    await find()
    await new Promise(done => setTimeout(done, 500))
    const chip = await find()
    const name = [...chip.querySelectorAll('.proplist-value, .proplist-value *')].reverse().find(el => el.textContent === LONG_ASSIGNEE)!
    await userEvent.hover(chip)
    if (name.scrollWidth > name.clientWidth) await expect(await screen.findByRole('tooltip')).toHaveTextContent(LONG_ASSIGNEE)
    await new Promise(done => setTimeout(done, 1200))
    await expect(chip).toBeVisible()
  },
}

const assigneeChip = async (canvasElement: HTMLElement) => {
  const { doc } = await frameReady(canvasElement, 'pages--issue-long-assignee', (found: Document) => [...found.querySelectorAll('.iss-inline .proplist-row')].some(el => el.textContent.includes(LONG_ASSIGNEE)))
  const chip = [...doc.querySelectorAll<HTMLElement>('.iss-inline .proplist-row')].find(el => el.textContent.includes(LONG_ASSIGNEE))!
  const name = [...chip.querySelectorAll('.proplist-value, .proplist-value *')].reverse().find(el => el.textContent === LONG_ASSIGNEE)!
  return { doc, chip, name }
}

export const IssueLongAssigneeAt320: Story = {
  ...inFrame('pages--issue-long-assignee', 320, 'Long assignee at 320px'),
  name: 'At 320px a cut assignee chip names the whole person in a tooltip on hover and on keyboard focus',
  play: async ({ canvasElement }) => {
    const { doc, chip, name } = await assigneeChip(canvasElement)
    expect(box(chip).right, 'the chip ends inside the column').toBeLessThanOrEqual(box(doc.querySelector('.iss-main')!).right + .5)
    expect(getComputedStyle(name).textOverflow, 'the name ends in an ellipsis').toBe('ellipsis')
    expect(name.scrollWidth, 'the long name is cut short').toBeGreaterThan(name.clientWidth)
    expect(chip.hasAttribute('title'), 'no native tooltip').toBe(false)
    hoverChip(doc, chip)
    await waitFor(() => expect(tipOf(doc), 'the cut assignee shows on hover').toBe(LONG_ASSIGNEE), { timeout: 3000 })
    leaveChip(doc, chip)
    await waitFor(() => expect(tipOf(doc), 'the hover tooltip closes').toBeNull())
    tabTo(doc, chip)
    await waitFor(() => expect(tipOf(doc), 'the cut assignee shows on keyboard focus').toBe(LONG_ASSIGNEE), { timeout: 3000 })
    chip.blur()
    await waitFor(() => expect(tipOf(doc)).toBeNull())
  },
}

export const IssueShortAssigneeNoTip: Story = {
  ...inFrame('pages--issue-toolbar-phone', 320, 'Short assignee at 320px'),
  name: 'At 320px a whole assignee chip has no tooltip',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--issue-toolbar-phone', (found: Document) => !!found.querySelector('.iss-inline .proplist-row'))
    const chip = [...doc.querySelectorAll<HTMLElement>('.iss-inline .proplist-row')].find(el => el.textContent.includes('Tuấn Đỗ'))!
    expect(chip, 'the assignee chip shows').toBeTruthy()
    hoverChip(doc, chip)
    await new Promise(done => setTimeout(done, 900))
    expect(tipOf(doc), 'no tooltip on hover').toBeNull()
    leaveChip(doc, chip)
    tabTo(doc, chip)
    await new Promise(done => setTimeout(done, 300))
    expect(tipOf(doc), 'no tooltip on focus').toBeNull()
    chip.blur()
  },
}

export const IssueOpensResult: Story = {
  ...page('/issue/ADV-87', { setup: () => serverRecords() }),
  name: 'Opening an issue marks its finished result as opened',
  play: async () => {
    await screen.findByText('The launch report is ready.')
    await waitFor(() => expect(getState().agentSessions.find(x => x.id === BUILT.sessionId)!.seenAt).toBe(at(9, 2)))
  },
}

export const IssueTitleTooLong: Story = {
  ...page('/issue/ADV-1'),
  name: 'Issue title over the limit',
  play: async ({ canvasElement }) => {
    const field = await within(canvasElement).findByRole('textbox', { name: 'Title' })
    const stored = () => getState().issues.find(issue => issue.id === 'ADV-1')!.title
    const before = stored()
    await userEvent.click(field)
    await userEvent.clear(field)
    await userEvent.paste('Plan '.repeat(120))
    await userEvent.tab()
    await expect(await within(canvasElement).findByRole('alert')).toHaveTextContent('This title is too long to save. The most is 500 characters.')
    await expect(field, 'the typed title stays').toHaveValue('Plan '.repeat(120))
    await expect(stored()).toBe(before)
    await userEvent.click(field)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(within(canvasElement).queryByRole('alert')).toBeNull())
    await expect(field).toHaveValue(before)
    await userEvent.clear(field)
    await userEvent.type(field, 'Discard me')
    fireEvent.keyDown(field, { key: 'Escape', isComposing: true })
    await expect(field, 'Escape while a word is composed belongs to the input method').toHaveFocus()
    await expect(field).toHaveValue('Discard me')
    await userEvent.keyboard('{Escape}')
    await expect(field).not.toHaveFocus()
    await expect(field).toHaveValue(before)
    await expect(stored()).toBe(before)
    await userEvent.clear(field)
    await userEvent.type(field, 'Send draft{Enter}')
    await expect(stored()).toBe('Send draft')
    await userEvent.clear(field)
    await userEvent.type(field, 'Send report{Tab}')
    await expect(stored()).toBe('Send report')
  },
}

export const IssueNewProjectNameTooLong: Story = {
  ...page('/issue/ADV-1'),
  name: 'New project from the issue, name over the limit',
  play: async ({ canvasElement }) => {
    const toasts = within(document.querySelector<HTMLElement>('.toasts')!)
    const made = async (typed: string) => {
      await userEvent.click(canvasElement.querySelector<HTMLElement>('.iss-proj')!.closest('button')!)
      await userEvent.click(await screen.findByRole('textbox', { name: 'Move to project…' }))
      await userEvent.paste(typed)
      await userEvent.click(await screen.findByRole('menuitem', { name: /^Create new project/ }))
      const id = getState().issues.find(issue => issue.id === 'ADV-1')!.project
      return getState().projects.find(p => p.id === id)?.name
    }
    await expect(await made('a'.repeat(500)), 'a name at the limit stays whole').toBe('a'.repeat(500))
    await expect(toasts.queryByText('Name shortened to 500 characters')).toBeNull()
    await expect(await made('b'.repeat(501))).toBe('b'.repeat(499) + '…')
    await waitFor(() => expect(toasts.getByText('Name shortened to 500 characters')).toBeVisible())
  },
}

const drawn = { times: 0 }
const WATCHED = 'Figures checked against the ledger.'
const withWatchedComment = () => {
  const watched = Object.defineProperty({ id: 'drawn-c1', kind: 'comment', who: getState().session.me, text: WATCHED, time: 'Mar 2, 2024', replies: [] }, 'reactions', { get: () => { drawn.times++ } })
  update(s => ({ activity: { ...s.activity, 'ADV-1': [...(s.activity['ADV-1'] || []), watched as ActivityItem] } }))
}

export const TypingLeavesCommentsAsDrawn: Story = {
  ...page('/issue/ADV-1', { setup: withWatchedComment }),
  name: 'Typing a comment or the title draws no comment again',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText(WATCHED)
    const before = drawn.times
    await expect(before, 'the comment was drawn').toBeGreaterThan(0)
    await userEvent.type(canvas.getByPlaceholderText('Leave a comment…'), 'abc')
    const title = canvas.getByRole('textbox', { name: 'Title' })
    const was = (title as HTMLTextAreaElement).value
    await userEvent.type(title, 'x')
    await expect(title).toHaveValue(was + 'x')
    await expect(drawn.times, 'no key drew the comment again').toBe(before)
  },
}

const OWN = 'The client list is final.'
const withOwnComment = (replies: ActivityItem['replies'] = []) => update(s => ({ activity: { ...s.activity, 'ADV-1': [
  { id: 'own-before', kind: 'comment', who: 'ln', text: 'Is the client list final?', at: '2026-12-15T08:55:00.000Z', replies: [] },
  { id: 'own', kind: 'comment', who: s.session.me, text: OWN, at: '2026-12-15T09:00:00.000Z', replies },
] } }))
const LAN = { id: 'own-reply', who: 'ln', text: 'Two clients left on Friday.', at: '2026-12-15T09:05:00.000Z', time: '4:05 PM' }
const withOwnThread = () => withOwnComment([LAN])
const savedComments = () => getState().activity['ADV-1']!.map(a => a.id)

const asksToDelete = async (root: HTMLElement) => {
  const comment = (await within(root).findByText(OWN)).closest('article')!
  const options = within(comment).getByRole('button', { name: 'Comment options' })
  await userEvent.click(options)
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete comment' }))
  const dialog = await screen.findByRole('alertdialog', { name: 'Delete this comment?' })
  await expect(savedComments(), 'nothing is deleted before the answer').toContain('own')
  return { options, dialog, words: dialog.querySelector('.dialog-body')! }
}

export const IssueCommentDelete: Story = {
  ...page('/issue/ADV-1', { setup: withOwnThread }),
  name: 'Deleting a comment asks first, and takes along a reply that arrives while it asks',
  play: async ({ canvasElement }) => {
    const { dialog, words } = await asksToDelete(canvasElement)
    await expect(words).toHaveTextContent(/^Its reply is deleted too\. This can’t be undone\.$/)
    update(s => ({ activity: { ...s.activity, 'ADV-1': s.activity['ADV-1']!.map(a => (a.id === 'own' ? { ...a, replies: [...a.replies!, { ...LAN, id: 'own-late', text: 'One more left today.' }] } : a)) } }))
    await within(canvasElement).findByText('One more left today.')
    await waitFor(() => expect(words).toHaveTextContent(/^Its replies are deleted too\. This can’t be undone\.$/))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete comment' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await expect(savedComments()).toEqual(['own-before'])
    for (const text of [OWN, LAN.text, 'One more left today.']) await expect(within(canvasElement).queryByText(text)).toBeNull()
    await waitFor(() => expect(within(canvasElement).getByRole('textbox', { name: 'Leave a comment…' })).toHaveFocus())
  },
}

export const IssueCommentDeleteCanceled: Story = {
  ...page('/issue/ADV-1', { setup: () => withOwnComment() }),
  name: 'Cancel keeps the comment and gives the focus back to its options',
  play: async ({ canvasElement }) => {
    const { options, dialog, words } = await asksToDelete(canvasElement)
    await expect(words).toHaveTextContent(/^This can’t be undone\.$/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await expect(savedComments()).toEqual(['own-before', 'own'])
    await expect(within(canvasElement).getByText(OWN)).toBeVisible()
    await waitFor(() => expect(options).toHaveFocus())
  },
}

export const IssueCommentDeleteAsks: Story = {
  ...page('/issue/ADV-1', { setup: withOwnThread }),
  name: 'The question before a comment with a reply is deleted, still',
  play: async ({ canvasElement }) => {
    const { dialog } = await asksToDelete(canvasElement)
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus())
  },
}

export const SubIssueTip: Story = {
  ...page('/issue/ADV-1', { setup: withLongSub }),
  name: 'A cut sub-issue title is shown in full in a tooltip, by pointer and by keyboard',
  play: async ({ canvasElement }) => {
    const title = await within(canvasElement).findByRole('link', { name: LONG_SUB })
    await expect(title.scrollWidth, 'the title is cut').toBeGreaterThan(title.clientWidth)
    await userEvent.hover(title)
    await expect(await screen.findByRole('tooltip', {}, { timeout: 2000 })).toHaveTextContent(LONG_SUB)
    await userEvent.unhover(title)
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    title.focus()
    await userEvent.tab({ shift: true })
    await userEvent.tab()
    await expect(title).toHaveFocus()
    await expect(await screen.findByRole('tooltip', {}, { timeout: 2000 })).toHaveTextContent(LONG_SUB)
  },
}

export const SubIssueAssigneeName: Story = {
  ...page('/issue/ADV-1'),
  name: 'The assignee of a sub-issue is read by name',
  play: async ({ canvasElement }) => {
    const title = await within(canvasElement).findByRole('link', { name: 'Confirm the 248 recipients' })
    await expect(within(title.closest<HTMLElement>('.iss-sub')!).getByRole('img', { name: 'Assignee: Lan Nguyễn' })).toBeVisible()
  },
}

export const IssueWatcherNames: Story = {
  ...page('/issue/ADV-1', { setup: () => update(s => ({ issues: s.issues.map(i => i.id === 'ADV-1' ? { ...i, assignee: 'ln', creator: 'hp' } : i) })) }),
  name: 'The people who follow an issue are read by name',
  play: async ({ canvasElement }) => {
    const activity = await within(canvasElement).findByRole('region', { name: 'Activity' })
    await expect(within(activity).getByRole('img', { name: /Lan Nguyễn, / })).toBeVisible()
  },
}

const FILE = 'Signed scan.pdf'

export const CommentWithFileOnly: Story = {
  ...page('/issue/ADV-1'),
  name: 'A comment and a reply can be a file without text',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const send = await c.findByRole('button', { name: 'Comment' })
    await expect(send, 'an empty comment is not sent').toBeDisabled()
    await userEvent.upload(c.getByLabelText('Attach files to the comment'), new File(['Signed'], FILE, { type: 'application/pdf' }))
    await waitFor(() => expect(send, 'a file is enough').toBeEnabled())
    await userEvent.click(send)
    const sent = await waitFor(() => {
      const card = c.getAllByRole('article').find(el => el.textContent.includes(FILE))
      expect(card, 'the comment is in the activity').toBeTruthy()
      return within(card!)
    })
    await waitFor(() => expect(send, 'the field is empty again').toBeDisabled())
    await userEvent.click(sent.getByRole('button', { name: 'Comment options' }))
    await screen.findByRole('menuitem', { name: 'New issue from comment…' })
    await expect(screen.queryByRole('menuitem', { name: 'Copy text' }), 'without text there is nothing to copy').toBeNull()
    await userEvent.keyboard('{Escape}')
    const reply = sent.getByRole('button', { name: 'Reply' })
    await expect(reply, 'an empty reply is not sent').toBeDisabled()
    await userEvent.upload(sent.getByLabelText('Attach files to the reply'), new File(['Signed'], 'Second scan.pdf', { type: 'application/pdf' }))
    await waitFor(() => expect(reply, 'a file is enough for a reply').toBeEnabled())
  },
}

const withMyComment = () => update(s => ({
  activity: { ...s.activity, 'ADV-1': [...(s.activity['ADV-1'] ?? []), { id: 'mine-1', kind: 'comment', who: 'mv', text: 'Bản nháp đã xong.', time: 'Jan 13' }] },
}))

export const CommentEditFocus: Story = {
  ...page('/issue/ADV-1', { setup: withMyComment }),
  name: 'After Enter or Escape in an edited comment the focus is on the options of that comment',
  play: async ({ canvasElement }) => {
    const card = (await within(canvasElement).findByText('Bản nháp đã xong.')).closest<HTMLElement>('.actfeed-card')!
    const comment = within(card)
    const options = comment.getByRole('button', { name: 'Comment options' })
    const edit = async () => {
      await userEvent.click(options)
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit…' }))
      return comment.findByRole('textbox', { name: 'Edit comment' })
    }
    await userEvent.type(await edit(), ' Xin xem lại.{Enter}')
    await expect(await comment.findByText('Bản nháp đã xong. Xin xem lại.')).toBeInTheDocument()
    await waitFor(() => expect(options, 'after Enter').toHaveFocus())
    await userEvent.type(await edit(), ' Bỏ.{Escape}')
    await expect(await comment.findByText('Bản nháp đã xong. Xin xem lại.'), 'Escape drops the change').toBeInTheDocument()
    await waitFor(() => expect(options, 'after Escape').toHaveFocus())
  },
}

export const ReactionButtonExpanded: Story = {
  ...page('/issue/ADV-1'),
  name: 'Add reaction says whether its reactions are open',
  play: async ({ canvasElement }) => {
    const [trigger] = await within(canvasElement).findAllByRole('button', { name: 'Add reaction' })
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(trigger!)
    await screen.findByRole('dialog', { name: 'Add reaction' })
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  },
}

export const ReactionHeldEnter: Story = {
  ...page('/issue/ADV-1'),
  name: 'Enter held down on Add reaction acts once',
  play: async ({ canvasElement }) => {
    const [trigger] = await within(canvasElement).findAllByRole('button', { name: 'Add reaction' })
    const acts = (el: Element, repeat: boolean) => fireEvent.keyDown(el, { key: 'Enter', repeat })
    await expect(await acts(trigger!, false), 'the first Enter acts').toBe(true)
    await expect(await acts(trigger!, true), 'a repeated Enter on the button does nothing').toBe(false)
    await userEvent.click(trigger!)
    const thumb = within(await screen.findByRole('dialog', { name: 'Add reaction' })).getByRole('button', { name: 'React with 👍' })
    await expect(await acts(thumb, false), 'the first Enter picks').toBe(true)
    await expect(await acts(thumb, true), 'a repeated Enter on a reaction does nothing').toBe(false)
  },
}

const NAMES = 'pages--issue-worst-names'

export const FileChipCorners: Story = {
  ...inFrame(NAMES, 320, 'Long file names at 320px'),
  name: 'At 320px the words of a long file name stay inside the round corners of its chip',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, NAMES, (found: Document) => !!found.querySelector('.cm-files .ni-file') && !!found.querySelector('.ev-files .ni-file'))
    await doc.fonts.ready
    for (const chip of doc.querySelectorAll('.cm-files .ni-file, .ev-files .ni-file')) {
      const { width, height } = chip.getBoundingClientRect()
      const style = win.getComputedStyle(chip)
      const radius = Math.min(parseFloat(style.borderTopRightRadius), width / 2, height / 2)
      const down = parseFloat(style.fontSize) / 3
      const corner = radius - Math.sqrt(radius ** 2 - (radius - down) ** 2)
      await expect(height, 'the name takes more than one line').toBeGreaterThan(30)
      await expect(corner, 'the corner ends before the words start').toBeLessThanOrEqual(parseFloat(style.paddingRight) + .5)
    }
  },
}
