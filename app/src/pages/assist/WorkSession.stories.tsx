import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import type { queries } from 'storybook/test'
import type { AgentAccount, AgentRun, AgentSession, Block, Computer, Doc, DocumentVersion, FileTextStatus, ParagraphBlock, ProjectFile, RunFile, RunRead, RunState, SessionActivity, SessionRun, ThisComputer } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, reset, update } from '../../lib/store.ts'
import { getRoute, navigate } from '../../lib/router.ts'
import { newRun, patchRun } from './runs.ts'
import { transport } from '../../lib/agent/agentTransport.ts'
import { retryStart, runAgain } from './sessions.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'
import { DURATION, toast } from '../../design-system/index.ts'
import { addCongVan, addServerDocuments } from '../workspace/documents/storySetups.ts'
import { requestReview } from '../workspace/documents/index.ts'
import { replyDraftKey, scriptRuns, sendReply } from './replies.ts'
import { saveDraft } from './drafts.ts'
import { SessionActivities, SessionBody } from './SessionView.tsx'
import { openAgentPanel } from './AgentPanel.tsx'
import { applyEvent } from '../../lib/agent/agentSession.ts'
import { expectMotion, expectNoEntranceOnLoad, expectNoReplay, settled, watchEntrances } from '../../design-system/testing/motion.ts'

const leadLine = (text: string | RegExp) => (_: string, el: Element | null) => !!el?.classList?.contains('ws-review-lead-wide') && (typeof text === 'string' ? el!.textContent === text : text.test(el!.textContent))
const leadState = (lead: HTMLElement) => {
  const view = lead.ownerDocument.defaultView!
  const spans = [...lead.querySelectorAll<HTMLElement>('.ws-review-lead-wide, .ws-review-lead-narrow')].filter(span => view.getComputedStyle(span).display !== 'none')
  if (spans.length !== 1) return { shown: spans.length }
  const box = lead.querySelector<HTMLElement>('.ws-review-lead-text')!
  const range = lead.ownerDocument.createRange()
  range.selectNodeContents(spans[0]!)
  const style = view.getComputedStyle(box)
  const ends = style.textOverflow === 'ellipsis' && style.overflowX === 'hidden' && style.whiteSpace === 'nowrap' && !/flex|grid/.test(style.display)
  const fit = range.getBoundingClientRect().width <= box.getBoundingClientRect().width + 0.5 ? 'whole' : ends ? 'ellipsis' : 'cut off'
  return { shown: 1, text: spans[0]!.textContent, fit }
}
const expectLead = (lead: HTMLElement, sentence: string, fit?: string) => {
  const found = leadState(lead)
  expect(found.shown, 'exactly one lead sentence is shown, and so read').toBe(1)
  expect(found.text, 'the shown lead sentence').toBe(sentence)
  if (fit === 'whole') expect(found.fit, 'the lead sentence fits whole').toBe('whole')
  else expect(found.fit, 'the lead sentence fits whole or ends in an ellipsis').not.toBe('cut off')
}

export default {
  title: 'Pages/Work session',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

type Activity = SessionActivity

type Run = SessionRun

type Session = AgentSession

type Canvas = ReturnType<typeof within<typeof queries>>

type Play = NonNullable<Story['play']>

type ComputerStatus = 'online' | 'offline'

type CodeSession = { live?: boolean; starting?: boolean; stopping?: boolean; stopped?: boolean; failed?: boolean | 'restarted' | 'limit' | 'private'; lost?: boolean; interrupted?: boolean; asking?: boolean; rerun?: boolean; computer?: ComputerStatus | null; runs?: number; withDocument?: boolean; waiting?: keyof typeof REASON | null; issue?: string | null }

type StepState = NonNullable<Activity['action']>['state']

const fixture = <T,>(value: Partial<T>): T => value as T

type HostedRuns = NonNullable<Parameters<typeof scriptRuns>[0]>

type RunReply = Awaited<ReturnType<HostedRuns['start']>>

const hosted = (runs: Partial<HostedRuns> & { get?: (runId: string) => Promise<unknown> }): HostedRuns => runs as HostedRuns

const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()
const step = (runId: string, n: number, label: string, detail = '', state: StepState = 'done'): Activity => ({ id: `${runId}:s${n}`, runId, at: ago(30), type: 'action', action: { tool: 'Read', label, detail, state } })
const said = (runId: string, n: number, body: string, type: Activity['type'] = 'thought'): Activity => ({ id: `${runId}:t${n}`, runId, at: ago(30), type, body })

const REASON = {
  no_computer: 'No computer is connected yet. Connect one in Router, and the work begins.',
  all_offline: 'None of your computers is online. Wake one up. If one is on already, start Legan again there, and the work begins.',
  chosen_removed: 'The computer chosen for this work was removed, so it runs on another of your computers. None of your computers is online yet.',
  hub_off: 'The hub on “Desktop” doesn’t answer. Check that its computer is awake and the hub is on, and the work begins.',
  hub_limit: 'Your limit on Mira’s hub is reached. Wait until it starts again, or ask its owner for a higher one, and the work begins.',
  still_held: '“Bàn làm việc” took this work but hasn’t reported back. Stop it, then send it again.',
}

function codeSession({ live = false, starting = false, stopping = false, stopped = false, failed = false, lost = false, interrupted = false, asking = false, rerun = false, computer = null, runs = 1, withDocument = false, waiting = null, issue = null }: CodeSession = {}) {
  const id = 'story-theme'
  const first = 'run-story-1'
  const activities: Activity[] = [
    { id: first + '-ask', runId: first, at: ago(42), type: 'prompt', body: 'Draft a two-page memo on the land use rights for the Long An factory, and list the documents we still need.' },
    said(first, 1, 'I’ll read the land certificate and the lease first, then check both against the share purchase agreement.'),
    step(first, 1, 'Looked for files', 'data-room/land/*'),
    step(first, 2, 'Read Land use certificate.pdf'),
    step(first, 3, 'Searched files for “thời hạn sử dụng đất”', '*.pdf'),
    said(first, 2, 'The land term runs to 2046 and the lease allows a transfer. I’ll say both in the first paragraph, with clause numbers.'),
    step(first, 4, 'Edited Land rights memo.md'),
    step(first, 5, 'Edited Open documents.md', '', 'failed'),
    step(first, 6, 'Edited Open documents.md'),
    step(first, 7, 'Wrote Sources.docx', '18 lines'),
    { id: first + '-end', runId: first, at: ago(31), type: 'response', body: 'The memo is ready. The certificate runs to **2046**, and the land can transfer with the shares.\n\nTwo documents are still missing: the 2024 land rent receipt and the fire safety approval. I listed my sources on the last page.' },
  ]
  const list: Run[] = [{ id: first, state: 'done', startedAt: ago(42), endedAt: ago(31), agent: 'claude', model: 'sonnet' }]
  for (let i = 2; i <= runs; i++) {
    const run = `run-story-${i}`
    const last = i === runs
    const state: RunState = last && (waiting || starting) ? 'queued' : last && live ? 'running' : last && stopping ? 'stopping' : last && (stopped || interrupted) ? 'stopped' : last && failed ? 'failed' : last && lost ? 'lost' : last && asking ? 'waiting_input' : 'done'
    const unclaimed = last && failed === 'private'
    const claimedAt = ago(30 - i)
    const lostAt = new Date(Date.parse(claimedAt) + 42000).toISOString()
    list.push({ id: run, state, startedAt: claimedAt, ...(!unclaimed && { claimedAt }), ...(state === 'lost' ? { lostAt } : state !== 'running' && state !== 'stopping' && { endedAt: ago(29 - i) }), ...(last && interrupted && { interrupted: true }), ...(state === 'failed' && failed === 'limit' && { reason: 'plan_limit', limit: { window: 'five_hour', resetsAt: ago(-120) } }), agent: 'claude', model: 'sonnet' })
    if (!(last && rerun)) activities.push({ id: run + '-ask', runId: run, at: ago(30 - i), type: 'prompt', body: i === 2 ? 'Add a short Risks section, like our other due diligence memos.' : `Check the clause numbers again, pass ${i}.` })
    if (state === 'queued') continue
    if (!unclaimed) activities.push(
      said(run, 1, 'I’ll add the section and check that our other memos use the same order.'),
      step(run, 1, 'Searched files for “Risks”', 'data-room/memos'),
      step(run, 2, 'Edited Land rights memo.md', '', last && (live || stopping) ? 'active' : 'done'),
    )
    if (state === 'done') activities.push({ id: run + '-end', runId: run, at: ago(29 - i), type: 'response', body: 'The memo has a **Risks** section now, in the same order as our other memos.' })
    if (state === 'waiting_input') activities.push({ id: run + '-end', runId: run, at: ago(29 - i), type: 'elicitation', body: 'Should the risks sit under Findings, or in a section of their own?' })
    if (state === 'lost') activities.push({ id: run + '-end', runId: run, at: lostAt, type: 'error', signal: 'lost', computer: 'Bàn làm việc', title: 'Lost contact with “Bàn làm việc”', body: 'Legan stopped hearing from this computer. It may have done part of the work.' })
    if (state === 'failed') activities.push({ id: run + '-end', runId: run, at: ago(29 - i), type: 'error', body: failed === 'restarted' ? RESTARTED : failed === 'limit' ? 'Claude usage limit reached.' : failed === 'private' ? EARLIER_ISSUE_PRIVATE : 'The land certificate could not be read.', ...(failed === 'restarted' && { reason: 'runner_restarted' }), ...(failed === 'limit' && { reason: 'plan_limit' }), ...(failed === 'private' && { reason: 'issue_private' }) })
    if (state === 'stopped') activities.push({ id: run + '-end', runId: run, at: ago(29 - i), type: 'response', signal: 'stop', body: 'Stopped before finishing.' })
  }
  if (computer) update(s => ({ computer: { ...s.computer, name: 'Bàn làm việc', status: computer as ThisComputer['status'] } }))
  update(s => ({
    ...(waiting && { agentRuns: [fixture<AgentRun>({ id: list.at(-1)!.id, state: 'queued', queuedCause: waiting, queuedReason: REASON[waiting] })] }),
    agentSessions: [{
      id, issue, document: withDocument ? s.documents.find(d => d.kind !== 'deck')?.id ?? null : null, project: null, title: 'Draft the land rights memo', creator: s.session.me, createdAt: ago(42), seenAt: ago(1),
      agent: 'claude', sessionId: 'story-theme', plan: null, folder: 'work-story-theme', runs: list, activities,
    }, ...s.agentSessions],
  }))
  return issue ? '/issue/' + issue : '/work/' + id
}

function chat() {
  const id = newRun({ prompt: 'Which issues are blocking the tax alert email?' })
  patchRun(id!, {
    messages: [
      { id: 'story-m1', role: 'user', text: 'Which issues are blocking the tax alert email?', time: '9:12 AM' },
      {
        id: 'story-m2', role: 'agent', worked: 6, text: 'ADV-1, Draft the client tax alert, is in review and due Jan 15. Nothing else blocks it.',
        cites: [{ kind: 'issue', id: 'ADV-1', label: 'ADV-1', to: '/issue/ADV-1' }],
        steps: [{ title: 'Searched your work', detail: '“Which issues are blocking the Q1…”' }, { title: 'Looked at issues', detail: 'ADV-1' }],
      },
    ],
  })
  return '/work/' + id
}

export const SessionFinished: Story = { ...page('/work', { setup: () => codeSession() }), name: 'Session finished' }
export const SessionStepsOpen: Story = {
  ...page('/work', { setup: () => codeSession() }),
  name: 'Session finished, steps open',
  play: async ({ canvasElement }) => {
    const worked = await within(thread(canvasElement)).findByRole('button', { name: /^Worked for/ })
    await userEvent.click(worked)
    const fold = worked.closest<HTMLElement>('.as-worked')!
    await waitFor(() => expect(within(fold).getAllByRole('list', { name: 'Tool steps' })[0]).toBeVisible())
    await expect(fold.querySelectorAll<HTMLElement>('.as-fold-head')).toHaveLength(1)
    const lists = within(fold).getAllByRole('list', { name: 'Tool steps' })
    await expect(lists).toHaveLength(2)
    const rows = within(lists[1]!).getAllByRole('listitem')
    await expect(rows.map(r => r.textContent)).toEqual(['Edited Land rights memo.md', 'Edited Open documents.mdTried', 'Edited Open documents.md', 'Wrote Sources.docx18 lines'])
    await expect(fold).not.toHaveTextContent('Failed')
  },
}
export const SessionFailedStepsOpen: Story = {
  ...page('/work', { setup: () => {
    const to = codeSession({ runs: 2, failed: true })
    update(s => ({ agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? { ...x, activities: x.activities.map((a): Activity => a.runId === 'run-story-2' && a.action?.label === 'Edited Land rights memo.md' ? { ...a, action: { ...a.action, state: 'failed' } } : a) } : x) }))
    return to
  } }),
  name: 'Session that failed, steps open',
  play: async ({ canvasElement }) => {
    const ends = within(thread(canvasElement))
    await expect(await ends.findByText('Legan couldn’t finish')).toBeVisible()
    const worked = ends.getAllByRole('button', { name: /^Worked for/ }).at(-1)!
    await userEvent.click(worked)
    const fold = worked.closest<HTMLElement>('.as-worked')!
    const list = await waitFor(() => within(fold).getByRole('list', { name: 'Tool steps' }))
    await waitFor(() => expect(within(list).getAllByRole('listitem').map(r => r.textContent)).toEqual(['Edited Land rights memo.mdFailed', 'Searched files for “Risks”data-room/memos']))
  },
}
function OpenWorkedFor({ children }: { children: ReactNode }) {
  useEffect(() => {
    let stop = false
    const look = () => {
      if (stop) return
      const head = [...document.querySelectorAll<HTMLElement>('.as-worked > .as-fold-head[aria-expanded="false"]')].at(-1)
      if (head) head.click()
      else setTimeout(look, 50)
    }
    look()
    return () => { stop = true }
  }, [])
  return children
}

export const SessionStepsOpenStill: Story = {
  ...page('/work', { setup: () => codeSession() }),
  name: 'Session finished, steps open, still',
  decorators: [Story => <OpenWorkedFor><Story /></OpenWorkedFor>],
}
const answerEnds = (runId: string, line: string) => update(s => ({
  agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? {
    ...x,
    activities: x.activities.map((a): Activity => a.id === runId + '-end' ? { ...a, body: `${a.body}\n\n${line}` } : a),
  } : x),
}))
const TOO_LONG_NAMED = 'Legan didn’t read “Factory rules 2025” and “Long An site survey”, because there was too much text for this work.'
export const SessionNamesUnread: Story = {
  ...page('/work', { setup: () => {
    const to = codeSession()
    answerEnds('run-story-1', TOO_LONG_NAMED)
    return to
  } }),
  name: 'Session names the documents that did not fit',
  play: async ({ canvasElement }) => {
    const line = await within(thread(canvasElement)).findByText(TOO_LONG_NAMED)
    await expect(line).toBeVisible()
    await expect(line.tagName).toBe('P')
  },
}
export const SessionFollowUp: Story = { ...page('/work', { setup: () => codeSession({ runs: 2 }) }), name: 'Session with a follow-up' }
const pushStep = (n: number, label: string, detail: string) => update(s => ({
  agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? {
    ...x,
    activities: [...x.activities.map((a): Activity => a.action?.state === 'active' ? { ...a, action: { ...a.action, state: 'done' as const } } : a), step('run-story-2', n, label, detail, 'active')],
  } : x),
}))
const holdStop = (behave: typeof transport.stop) => () => {
  const real = transport.stop
  transport.stop = behave
  return () => { transport.stop = real }
}
let folder: Awaited<ReturnType<typeof transport.files>> = []
let folderReads = 0
const holdFolder = (...names: string[]) => () => {
  const real = transport.files
  folder = names.map(folderFile)
  folderReads = 0
  transport.files = async () => { folderReads++; return folder }
  return () => { transport.files = real }
}
const folderFile = (name: string) => ({ name, size: 2048, modified: STORY_NOW })
const cssName = (a: Animation) => (a as CSSAnimation).animationName
const thread = (canvasElement: HTMLElement) => canvasElement.querySelector<HTMLElement>('.as-sess-scroll')!
const runStatus = (scope: Canvas) => {
  const shown = scope.getAllByRole('status').filter(el => !el.matches('.ses-thread > [role="status"]'))
  if (shown.length !== 1) throw new Error(`Expected one run status, found ${shown.length}`)
  return shown[0]!
}
const sidebarRow = async (c: Canvas, title: string) => (await c.findByRole('link', { name: new RegExp('^' + title) })).closest<HTMLElement>('.wsess-item')!
const RESTARTED = 'The runner on this computer restarted while this run was working, so the run did not finish. Run it again.'
const EARLIER_ISSUE_PRIVATE = 'An issue from earlier in this chat became private before the work started. Share it with Legan, then try again.'
const computersLink = (el: HTMLElement) => within(el).queryByRole('link', { name: /^Open / })
const END_ACTION = /^(Continue|Try again|Run again)$/
const endActions = (canvasElement: HTMLElement) => within(thread(canvasElement)).queryAllByRole('button', { name: END_ACTION }).map(b => b.textContent)
const issueCard = async (c: Canvas, doing: string) => (await c.findByText(doing, { selector: '.ses-state' })).closest<HTMLElement>('.ses-card')!
const STOP_FAILED = 'Legan couldn’t stop. Try again.'

export const SessionRunning: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, live: true }) }),
  name: 'Session running',
  beforeEach: holdStop(() => new Promise(() => {})),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const line = await c.findByText('Edited Land rights memo.md', { selector: '.as-shimmer' })
    await Promise.all(line.getAnimations().filter(a => cssName(a) !== 'shimmer-sweep').map(a => a.finished))
    pushStep(3, 'Read Open documents.md', '42 lines')
    await new Promise(ok => setTimeout(ok, 100))
    pushStep(4, 'Searched files for “land rent”', 'data-room/**/*.pdf')
    const shimmer = canvasElement.querySelector<HTMLElement>('.ses-status .as-shimmer')!
    await waitFor(() => expect(shimmer).toHaveTextContent('Searched files for “land rent”'))
    await expect(shimmer).toBe(line)
    await expect(within(shimmer).getByText('data-room/**/*.pdf')).toHaveClass('as-shimmer-detail')
    await expect(within(shimmer).getByText('Searched files for “land rent”')).toHaveClass('as-shimmer-label')
    await expect(shimmer.getAnimations().map(cssName)).toEqual(['shimmer-sweep'])
    const stop = c.getByRole('button', { name: 'Stop responding' })
    const said = shimmer.textContent
    await userEvent.click(stop)
    await waitFor(() => expect(stop).toHaveAttribute('aria-disabled', 'true'))
    await expect(stop).toHaveAccessibleName('Stopping…')
    await expect(runStatus(within(thread(canvasElement)))).toBe(shimmer)
    await expect(shimmer).toHaveTextContent(said)
    await userEvent.click(stop)
    await expect(getState().agentSessions.find(s => s.id === 'story-theme')!.runs.at(-1)!.state).toBe('running')
  },
}

export const SessionOpenedWithFiles: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, live: true }) }),
  name: 'Session opened with files moves nothing',
  beforeEach: holdFolder('Land rights memo.md'),
  play: async ({ canvasElement }) => {
    const files = await waitFor(() => {
      const found = canvasElement.querySelector('.as-ses-col > .ses-files')
      expect(found).not.toBeNull()
      return found!
    })
    await expectNoEntranceOnLoad(files)
  },
}

export const SessionFirstFileArrives: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, live: true }) }),
  name: 'Session’s first file slides in once',
  beforeEach: holdFolder(),
  play: async ({ canvasElement }) => {
    const column = await waitFor(() => {
      const found = canvasElement.querySelector('.as-ses-col')
      expect(found).not.toBeNull()
      return found!
    })
    await waitFor(() => expect(folderReads).toBeGreaterThan(0))
    await new Promise(ok => setTimeout(ok, 100))
    expect(column.querySelector('.ses-files')).toBeNull()
    const watch = watchEntrances(column)
    const sections = () => watch.entered.filter(el => el.matches('.ses-files'))
    folder = [folderFile('Land rights memo.md')]
    pushStep(3, 'Read Open documents.md', '42 lines')
    await waitFor(() => expect(sections()).toHaveLength(1))
    const files = column.querySelector('.ses-files')!
    folder = [...folder, folderFile('Open documents.md')]
    pushStep(4, 'Searched files for “land rent”', 'data-room/**/*.pdf')
    await waitFor(() => expect(files).toHaveTextContent('Open documents.md'))
    await new Promise(ok => setTimeout(ok, 250))
    watch.stop()
    expect(sections()).toEqual([files])
  },
}

export const SessionStopFails: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, live: true }) }),
  name: 'Session stop fails',
  beforeEach: holdStop(() => Promise.reject(new Error('Network down'))),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Stop responding' }))
    await waitFor(() => expect(screen.getByText(STOP_FAILED)).toBeVisible())
    const stop = c.getByRole('button', { name: 'Stop responding' })
    await waitFor(() => expect(stop).not.toHaveAttribute('aria-disabled'))
    await expect(getState().agentSessions.find(s => s.id === 'story-theme')!.runs.at(-1)!.state).toBe('running')
  },
}

const PENDING = 'ses-story-pending'
const PENDING_RUN = 'run-story-pending'
const hold = () => {
  let resolve: (value: RunReply & { requestId?: string }) => void
  const promise = new Promise<RunReply & { requestId?: string }>(done => { resolve = done })
  return { promise, resolve: resolve! }
}
const held: { start?: ReturnType<typeof hold>; stop?: ReturnType<typeof hold>; stopped?: string | null } = {}
const holdRemoteRuns = () => {
  held.start = hold()
  held.stop = hold()
  held.stopped = null
  scriptRuns(hosted({ start: () => held.start!.promise, stop: runId => { held.stopped = runId; return held.stop!.promise } }))
  return () => scriptRuns(null)
}

const stoppedSession = (s: AppState): Session => ({
  id: PENDING, issue: null, document: null, project: null, title: 'Count the weekly stock', creator: s.session.me, createdAt: ago(0), agent: 'claude', sessionId: null, plan: null,
  runs: [{ id: PENDING_RUN, state: 'stopped', startedAt: ago(0), endedAt: ago(0), agent: 'claude' }],
  activities: [
    { id: PENDING_RUN + '-ask', runId: PENDING_RUN, at: ago(0), type: 'prompt', body: 'Count the weekly stock in the shop' },
    { id: PENDING_RUN + '-end', runId: PENDING_RUN, at: ago(0), type: 'response', signal: 'stop', body: 'Stopped before finishing.' },
  ],
})

export const SessionPendingStop: Story = {
  ...page('/work/' + PENDING, {
    setup: () => {
      update(s => ({ pendingWork: { ...s.pendingWork, [PENDING]: { input: { title: 'Count the weekly stock', message: 'Count the weekly stock in the shop', agent: 'claude' }, at: ago(0), error: 'Not sent yet' } } }))
      retryStart(PENDING)
    },
  }),
  name: 'Session stopped before it started',
  beforeEach: holdRemoteRuns,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const stop = await c.findByRole('button', { name: 'Stop responding' })
    await userEvent.click(stop)
    await waitFor(() => expect(getState().pendingWork![PENDING]).toBeUndefined())
    await waitFor(() => expect(within(thread(canvasElement)).getByText('Stopping…')).toBeVisible())
    await expect(stop).toHaveAttribute('aria-disabled', 'true')
    await waitFor(async () => expect(await sidebarRow(c, 'Count the weekly stock')).toHaveTextContent('Stopping…'))
    await waitFor(() => expect(c.getByRole('link', { name: /^Count the weekly stock/ })).toHaveAccessibleName(/^Count the weekly stock\s*, Stopping\b/))
    held.start!.resolve({ id: PENDING_RUN, state: 'queued' })
    held.stop!.resolve({ id: PENDING_RUN, state: 'stopped' })
    await waitFor(() => expect(within(thread(canvasElement)).getByText('You stopped Legan.', { selector: '.ses-note' })).toBeVisible())
    await waitFor(async () => expect(await sidebarRow(c, 'Count the weekly stock')).toHaveTextContent('Stopped'))
    await expect(c.getByRole('button', { name: 'Send' })).toBeVisible()
    update(s => ({ agentSessions: [stoppedSession(s), ...s.agentSessions] }))
    await waitFor(() => expect(getState().stoppedWork?.[PENDING]).toBeUndefined())
    await waitFor(() => expect(within(thread(canvasElement)).getByText('You stopped Legan.', { selector: '.ses-note' })).toBeVisible())
    await waitFor(async () => expect(await sidebarRow(c, 'Count the weekly stock')).toHaveTextContent('Stopped'))
    await waitFor(() => expect(c.getByRole('link', { name: /^Count the weekly stock/ })).toHaveAccessibleName(/^Count the weekly stock\s*, Stopped\b/))
  },
}
const LAST_THOUGHT = 'The memo has a **Risks** section now, in the same order as our other memos.'
const playRun = (...events: Parameters<typeof applyEvent>[2][]) => update(s => ({
  agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? events.reduce((next, event) => applyEvent(next, 'run-story-2', event), x) : x),
}))
const stillRunning = (el: Element) => el.getAnimations({ subtree: true }).filter(a => a.effect?.getComputedTiming().iterations !== Infinity && a.playState === 'running')
  .map(a => `${(a.effect as KeyframeEffect).target!.className} ${cssName(a) ?? (a as CSSTransition).transitionProperty} ${a.playState} ${Math.round(a.currentTime as number)}`)

export const SessionRunningThenDone: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, live: true }) }),
  name: 'Session running then done',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector<HTMLElement>('.ses-status')).toHaveTextContent('Edited Land rights memo.md'))
    playRun({ type: 'stepDone', id: 's2', ok: true }, { type: 'text', text: LAST_THOUGHT })
    const thought = await waitFor(() => {
      const found = [...canvasElement.querySelectorAll<HTMLElement>('.ses-thought')].find(node => node.textContent.startsWith('The memo has a'))
      expect(found).toBeTruthy()
      return found!
    })
    await waitFor(() => expect(stillRunning(thought)).toEqual([]))
    await expectNoReplay(thought, async () => {
      playRun({ type: 'done', text: LAST_THOUGHT })
      await waitFor(() => expect(thought).toHaveClass('ses-response'))
    })
    await expect([...canvasElement.querySelectorAll<HTMLElement>('.ses-response')].at(-1)).toBe(thought)
    const fold = thought.closest<HTMLElement>('.ses-seg')!.querySelector<HTMLElement>('.as-worked')!
    await expectMotion(fold.querySelector<HTMLElement>('.collapse')!, { property: 'grid-template-rows', duration: '--duration-shift', easing: '--ease-out' })
    await expect(canvasElement.querySelector<HTMLElement>('.ses-status:not(.exit-ghost)')).toBeNull()
    await waitFor(() => expect(within(fold).getByRole('button', { name: /^Worked for/ })).toHaveAttribute('aria-expanded', 'false'))
    await waitFor(() => expect(stillRunning(canvasElement)).toEqual([]))
    await waitFor(() => expect(canvasElement.querySelector<HTMLElement>('.exit-ghost')).toBeNull())
    await expect(getComputedStyle(within(fold).getByRole('button', { name: /^Worked for/ })).opacity).toBe('1')
    await expect(thought).not.toHaveClass('ses-late')
  },
}
export const SessionStopped: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, stopped: true }) }),
  name: 'Session stopped',
  play: async ({ canvasElement }) => {
    const t = within(thread(canvasElement))
    await waitFor(() => expect(t.getByText('You stopped Legan.', { selector: '.ses-note' })).toBeVisible())
    await expect(t.queryByText('Stopped before finishing.')).toBeNull()
    await expect(endActions(canvasElement)).toEqual(['Continue'])
    await userEvent.click(t.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(getState().agentSessions.find(s => s.id === 'story-theme')!.runs.length).toBe(3))
  },
}

export const SessionRerun: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, rerun: true }) }),
  name: 'Session ran again',
  play: async ({ canvasElement }) => {
    const t = within(thread(canvasElement))
    const line = await t.findByText(/^First try finished at \d{1,2}:\d{2}\s[AP]M\. Ran again at \d{1,2}:\d{2}\s[AP]M\.$/)
    await expect(line).toBeVisible()
  },
}

const TOO_LONG = 'Legan left one or more documents out of this work, because there was too much text.'
export const SessionRerunLeftOut: Story = {
  ...page('/work', { setup: () => {
    const to = codeSession({ runs: 2, rerun: true })
    answerEnds('run-story-2', TOO_LONG)
    return to
  } }),
  name: 'Session ran again and says that documents were left out',
  play: async ({ canvasElement }) => {
    const line = await within(thread(canvasElement)).findByText(TOO_LONG)
    await expect(line).toBeVisible()
    await expect(line.tagName).toBe('P')
  },
}

export const SessionRerunRefused: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, failed: true }) }),
  name: 'Session run again refused',
  beforeEach: () => {
    scriptRuns(hosted({ rerun: () => Promise.reject(new Error('This computer can’t take work right now.')) }))
    return () => scriptRuns(null)
  },
  play: async ({ canvasElement }) => {
    const t = within(thread(canvasElement))
    await userEvent.click(await t.findByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(t.getByText('This computer can’t take work right now.')).toBeVisible())
  },
}
const AGAIN_RUN = 'run-story-3'
const FOLDED = /^First try couldn’t finish at \d{1,2}:\d{2}\s[AP]M\. Ran again at \d{1,2}:\d{2}\s[AP]M\.$/
const rerunRun = (at: string, fields: Partial<Run> & Pick<Run, 'state'>) => update(s => ({
  agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? {
    ...x,
    runs: [...x.runs.filter(r => r.id !== AGAIN_RUN), { id: AGAIN_RUN, startedAt: at, agent: 'claude', model: 'sonnet', ...fields }],
    activities: fields.state === 'running' ? [...x.activities.filter(a => a.runId !== AGAIN_RUN), step(AGAIN_RUN, 1, 'Read Land use certificate.pdf', '', 'active')] : x.activities,
  } : x),
}))

export const SessionRerunLineLive: Story & { server?: { ok?(value: unknown): void } } = {
  ...page('/work', { setup: () => codeSession({ runs: 2, failed: true }) }),
  name: 'Session ran again, line from the click on',
  beforeEach: () => {
    const server: { ok?(value: unknown): void } = {}
    scriptRuns(hosted({ rerun: () => new Promise(ok => { server.ok = ok }) }))
    SessionRerunLineLive.server = server
    return () => scriptRuns(null)
  },
  play: async ({ canvasElement }) => {
    const root = thread(canvasElement)
    const t = within(root)
    await t.findByText('The land certificate could not be read.')
    await userEvent.click(await t.findByRole('button', { name: 'Try again' }))
    const line = await waitFor(() => { const el = root.querySelector<HTMLElement>('.ses-rerun')!; expect(el).not.toBeNull(); return el })
    const text = line.textContent
    const tried = line.closest<HTMLElement>('.ses-seg')!.previousElementSibling!
    const gap = () => line.getBoundingClientRect().top - tried.getBoundingClientRect().top
    const where = gap()
    const holds = async () => {
      await expect(root.querySelector<HTMLElement>('.ses-rerun')).toBe(line)
      await expect(line.isConnected).toBe(true)
      await expect(tried.isConnected).toBe(true)
      await expect(line).toHaveTextContent(text)
      await expect(gap()).toBe(where)
      await expect(t.queryByText('The land certificate could not be read.')).toBeNull()
      await expect(endActions(canvasElement)).toEqual([])
    }
    await expect(text).toMatch(FOLDED)
    await holds()
    const at = getState().rerunning?.['story-theme']?.at ?? new Date().toISOString()
    SessionRerunLineLive.server!.ok!({ run: { id: AGAIN_RUN, state: 'queued' } })
    await new Promise(ok => setTimeout(ok, 100))
    await holds()
    rerunRun(at, { state: 'queued' })
    await new Promise(ok => setTimeout(ok, 100))
    await holds()
    rerunRun(at, { state: 'queued', claimedAt: at })
    await new Promise(ok => setTimeout(ok, 100))
    await holds()
    rerunRun(at, { state: 'running', claimedAt: at })
    const first = await t.findByText('Read Land use certificate.pdf')
    await holds()
    await expect(line.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  },
}

export const SessionRerunPendingStill: Story = {
  ...page('/work', { setup: () => { const to = codeSession({ runs: 2, failed: true }); runAgain('story-theme'); return to } }),
  name: 'Session ran again, pending, still',
  beforeEach: () => {
    scriptRuns(hosted({ rerun: () => new Promise(() => {}) }))
    return () => scriptRuns(null)
  },
  play: async ({ canvasElement }) => {
    const t = within(thread(canvasElement))
    await t.findByText(FOLDED)
    await expect(t.queryByText('The land certificate could not be read.')).toBeNull()
    await expect(endActions(canvasElement)).toEqual([])
    const row = await sidebarRow(within(canvasElement), 'Draft the land rights memo')
    await waitFor(() => expect(row).toHaveClass('is-running'))
    await expect(row).toHaveTextContent('Starting…')
    await expect(row.querySelector<HTMLElement>('.wsess-spinner')).not.toBeNull()
    await expect(row.querySelector<HTMLElement>('.wsess-dot.is-failed')).toBeNull()
    await expect(canvasElement.querySelector<HTMLElement>('.as-sess-mark .wsess-spinner')).not.toBeNull()
  },
}

export const SessionRerunPendingStillDark: Story = { ...SessionRerunPendingStill, name: 'Session ran again, pending, still, dark', globals: { theme: 'dark' } }

export const SessionRerunRunningStill: Story = {
  ...page('/work', { setup: () => { const to = codeSession({ runs: 2, failed: true }); const at = new Date().toISOString(); rerunRun(at, { state: 'running', claimedAt: at }); return to } }),
  name: 'Session ran again, running, still',
  play: async ({ canvasElement }) => {
    const t = within(thread(canvasElement))
    const line = await t.findByText(FOLDED)
    const first = await t.findByText('Read Land use certificate.pdf')
    await expect(line.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await expect(t.queryByText('The land certificate could not be read.')).toBeNull()
    await expect(endActions(canvasElement)).toEqual([])
  },
}

export const SessionRerunRunningStillDark: Story = { ...SessionRerunRunningStill, name: 'Session ran again, running, still, dark', globals: { theme: 'dark' } }

export const IssueSessionRerunRunningStill: Story = {
  ...page('/work', { now: atClock(STORY_NOW), setup: () => { const to = codeSession({ runs: 2, failed: true, issue: 'ADV-84' }); rerunRun(ago(3), { state: 'running', claimedAt: ago(2) }); return to } }),
  name: 'Issue session ran again, running, still',
  play: async ({ canvasElement }) => {
    const card = await issueCard(within(canvasElement), 'is working')
    const inside = within(card)
    const run = getState().agentSessions.find(x => x.id === 'story-theme')!.runs.at(-1)
    await expect((await inside.findAllByText(clockOf(run!.claimedAt)))[0]).toBeVisible()
    await inside.findByText(FOLDED)
    await expect(inside.queryByText('The land certificate could not be read.')).toBeNull()
  },
}

export const IssueSessionRerunRunningStillDark: Story = { ...IssueSessionRerunRunningStill, name: 'Issue session ran again, running, still, dark', globals: { theme: 'dark' } }

const clockOf = (at: string | undefined) => new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(at!))
const RECOVERED_END = 'The checklist has twenty steps now, each with a short reason.'

function recovered({ issue = null, tries = ['restarted'], late }: { issue?: string | null; tries?: string[]; late?: NonNullable<AgentRun['late']> } = {}) {
  const id = 'story-recovered'
  const runs: Run[] = []
  const activities: Activity[] = [{ id: 'rec-1-ask', runId: 'rec-1', at: ago(30), type: 'prompt', body: 'Write the opening checklist for the shop.' }]
  tries.forEach((how, n) => {
    const run = 'rec-' + (n + 1)
    const startedAt = ago(30 - n * 4)
    const endedAt = ago(28 - n * 4)
    runs.push({ id: run, state: how === 'lost' ? 'lost' : 'failed', startedAt, claimedAt: startedAt, ...(how === 'lost' ? { lostAt: endedAt } : { endedAt }), agent: 'claude', model: 'sonnet' })
    activities.push(step(run, 1, 'Read opening notes', '', 'done'))
    activities.push(how === 'lost'
      ? { id: run + '-end', runId: run, at: endedAt, type: 'error', signal: 'lost', computer: 'Máy quầy', title: 'Lost contact with “Máy quầy”', body: 'Legan stopped hearing from this computer. It may have done part of the work.' }
      : { id: run + '-end', runId: run, at: endedAt, type: 'error', body: how === 'restarted' ? '“Máy quầy” restarted while Legan was working, so this did not finish.' : 'The checklist could not be written.', ...(how === 'restarted' && { reason: 'runner_restarted' }) })
  })
  const last = 'rec-' + (tries.length + 1)
  runs.push({ id: last, state: 'done', startedAt: ago(10), claimedAt: ago(10), endedAt: ago(9), agent: 'claude', model: 'sonnet' })
  activities.push(step(last, 1, 'Wrote checklist.md', '', 'done'), { id: last + '-end', runId: last, at: ago(9), type: 'response', body: RECOVERED_END })
  update(s => ({
    computers: [fixture<Computer>({ id: 'm-quay', name: 'Máy quầy', os: 'mac', status: 'online' })],
    agentRuns: runs.map((r, n) => fixture<AgentRun>({ id: r.id, machine: 'm-quay', state: r.state, ...(n === 0 && late && { late }) })),
    agentSessions: [{ id, issue, document: null, project: null, title: 'Write the opening checklist', creator: s.session.me, createdAt: ago(30), seenAt: ago(0), agent: 'claude', sessionId: id, plan: null, folder: 'work-' + id, runs, activities }, ...s.agentSessions],
  }))
  return issue ? '/issue/' + issue : '/work/' + id
}

const recoveredRuns = () => getState().agentSessions.find(x => x.id === 'story-recovered')!.runs
const noFailure = (scope: HTMLElement) => expect(within(scope).queryByText(/Legan couldn’t finish|could not be written|Lost contact with/)).toBeNull()

export const SessionRecovered: Story = {
  ...page('/work', { now: atClock(STORY_NOW), setup: () => recovered() }),
  name: 'Session ran again after a restart and finished',
  play: async ({ canvasElement }) => {
    const t = within(thread(canvasElement))
    await t.findByText(RECOVERED_END)
    const line = canvasElement.querySelector<HTMLElement>('.ses-rerun')
    const [first, again] = recoveredRuns()
    await expect(line).toHaveTextContent(`First try stopped at ${clockOf(first!.endedAt)} when Máy quầy restarted. Ran again at ${clockOf(again!.claimedAt)}.`)
    await noFailure(thread(canvasElement))
    await expect(endActions(canvasElement)).toEqual([])
  },
}

const continued = () => {
  const session = codeSession({ runs: 2 })
  update(s => ({ agentSessions: s.agentSessions.map(x => x.id === 'story-theme' ? { ...x, runs: x.runs.map(r => r.id === 'run-story-2' ? { ...r, continued: true as const } : r) } : x) }))
  return session
}

export const SessionContinuedFromText: Story = {
  ...page('/work', { setup: () => continued() }),
  name: 'Session continued from the saved text',
  play: async ({ canvasElement }) => {
    const root = thread(canvasElement)
    const line = await within(root).findByText('Continued from the saved text.')
    const asked = within(root).getByText(/^Add a short Risks section/)
    await expect(asked.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await noFailure(root)
  },
}

const mailed = () => {
  const session = codeSession({ runs: 2 })
  update(s => ({ agentSessions: s.agentSessions.map(x => x.id === 'story-theme' ? { ...x, runs: x.runs.map(r => r.id === 'run-story-2' ? { ...r, startedFrom: MAILED_FROM } : r) } : x) }))
  return session
}

const MAILED_FROM = 'orders.and.deliveries.for.the.northern.region@a-long-company-name.example.com'

export const SessionSentByEmail: Story = {
  ...page('/work', { setup: () => mailed() }),
  name: 'Session with a message sent by email from a long address',
  play: async ({ canvasElement }) => {
    const root = thread(canvasElement)
    const line = await within(root).findByText(`Sent by email from ${MAILED_FROM}.`)
    await expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth)
    await expect(within(root).getAllByText(/^Sent by email from/)).toHaveLength(1)
  },
}

const readCode = (read: RunRead) => () => {
  const session = codeSession({ runs: 2 })
  update(s => ({ agentSessions: s.agentSessions.map(x => x.id === 'story-theme' ? { ...x, runs: x.runs.map(r => r.id === 'run-story-2' ? { ...r, read } : r) } : x) }))
  return session
}

export const SessionReadTheCode: Story = {
  ...page('/work', { setup: readCode({ repository: 'github.com/kestrel/portal', commit: '4f1d2c9'.padEnd(40, '0'), leftOut: 2 }) }),
  name: 'Session that could read the code says which commit',
  play: async ({ canvasElement }) => {
    await expect(await within(thread(canvasElement)).findByText('Could read kestrel/portal at 4f1d2c9. 2 files that may hold keys or passwords were left out.')).toBeVisible()
  },
}

export const PausedRepository: Story = {
  ...page('/work', { setup: readCode({ repository: 'github.com/kestrel/portal', reason: 'paused', computer: 'Studio Mac' }) }),
  play: async ({ canvasElement }) => {
    await expect(await within(thread(canvasElement)).findByText('Answered without the code. kestrel/portal is on “Studio Mac”, which is paused. Resume it in Router, then ask again.')).toBeVisible()
  },
}

export const PausedRepositoryDark: Story = { ...PausedRepository, globals: { theme: 'dark' } }

export const SessionWithoutTheCode: Story = {
  ...page('/work', { setup: readCode({ repository: 'github.com/kestrel/portal', reason: 'signed_out', computer: 'Studio Mac' }) }),
  name: 'Session without the code says why and what to do',
  play: async ({ canvasElement }) => {
    await expect(await within(thread(canvasElement)).findByText('Answered without the code. kestrel/portal is on “Studio Mac”, where Claude Code needs a sign-in. Sign in there, then ask again.')).toBeVisible()
  },
}

const startedWith = (first: object, second: object) => {
  const session = codeSession({ runs: 2 })
  update(s => ({ agentSessions: s.agentSessions.map(x => x.id === 'story-theme' ? { ...x, runs: x.runs.map((r, i) => ({ ...r, ...(i ? second : first) })) } : x) }))
  return session
}

export const SessionStartedElsewhere: Story = {
  ...page('/work', { setup: () => startedWith({ startedIn: 'telegram' }, { startedAgain: 'mail' }) }),
  name: 'Session started from Telegram and again from a link in an email',
  play: async ({ canvasElement }) => {
    const root = thread(canvasElement)
    await within(root).findByText('Started from Telegram.')
    await expect(within(root).getByText('Started again from the link in an email.')).toBeInTheDocument()
    await expect(within(root).queryByText(/^Sent by email/)).toBeNull()
  },
}

export const SessionRecoveredDark: Story = { ...SessionRecovered, name: 'Session ran again after a restart and finished, dark', globals: { theme: 'dark' } }

export const IssueSessionRecovered: Story = {
  ...page('/work', { now: atClock(STORY_NOW), setup: () => recovered({ issue: 'ADV-84' }) }),
  name: 'Issue session ran again after a restart and finished',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const card = await issueCard(c, 'finished')
    await within(card).findByText(RECOVERED_END)
    await expect(within(card).getByText(clockOf(recoveredRuns().at(-1)!.endedAt))).toBeVisible()
    await expect(card.querySelector<HTMLElement>('.ses-rerun')).toHaveTextContent(/^First try stopped at .+ when Máy quầy restarted\. Ran again at /)
    await noFailure(card)
  },
}

export const IssueSessionRecoveredDark: Story = { ...IssueSessionRecovered, name: 'Issue session ran again after a restart and finished, dark', globals: { theme: 'dark' } }

export const SessionRecoveredThirdTry: Story = {
  ...page('/work', { setup: () => recovered({ tries: ['lost', 'failed'] }) }),
  name: 'Session finished on its third try',
  play: async ({ canvasElement }) => {
    const t = within(thread(canvasElement))
    await t.findByText(RECOVERED_END)
    const lines = [...canvasElement.querySelectorAll<HTMLElement>('.ses-rerun')].map(l => l.textContent)
    await expect(lines).toHaveLength(2)
    await expect(lines[0]).toMatch(/^First try lost contact with Máy quầy at .+\. Ran again at /)
    await expect(lines[1]).toMatch(/^Second try couldn’t finish at .+\. Ran again at /)
    await noFailure(thread(canvasElement))
  },
}

const LATE = { at: ago(7), text: 'The checklist has fifteen steps. The till comes **before** the lights.', again: true } as const

export const SessionLateAnswer: Story = {
  ...page('/work', { setup: () => recovered({ tries: ['lost'], late: { ...LATE, files: [{ fileId: 'fil_late', path: 'opening-checklist.pdf' }] } }) }),
  name: 'Session with an answer that came in late',
  play: async ({ canvasElement }) => {
    const t = within(thread(canvasElement))
    await t.findByText(RECOVERED_END)
    const late = t.getByRole('region', { name: 'Late answer' })
    await expect(within(late).getByText('This answer came in after you ran the job again.')).toBeVisible()
    await expect(within(late).getByText(/The checklist has fifteen steps/)).toBeVisible()
    await expect(within(late).getByText('opening-checklist.pdf')).toBeVisible()
    await expect(late.compareDocumentPosition(t.getByText(RECOVERED_END))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  },
}

export const SessionLateAnswerWithoutFiles: Story = {
  ...page('/work', { setup: () => recovered({ tries: ['lost'], late: { ...LATE, files: [], missing: true } }) }),
  name: 'Session with an answer that came in late, without its files',
  play: async ({ canvasElement }) => {
    const t = within(thread(canvasElement))
    await expect(await t.findByText('This answer came in after you ran the job again. Its files were not kept.')).toBeVisible()
  },
}

export const SessionFailed: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, failed: true }) }),
  name: 'Session failed',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const row = await sidebarRow(c, 'Draft the land rights memo')
    await waitFor(() => expect(row).toHaveClass('is-failed'))
    await expect(row).toHaveTextContent('The land certificate could not be read.')
    await waitFor(() => expect(within(thread(canvasElement)).getByText('The land certificate could not be read.')).toBeVisible())
    await expect(endActions(canvasElement)).toEqual(['Try again'])
  },
}

export const SessionEarlierIssuePrivate: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, failed: 'private' }) }),
  name: 'Session ended, an earlier issue is private',
  play: async ({ canvasElement }) => {
    const t = await waitFor(() => within(thread(canvasElement)))
    await waitFor(() => expect(t.getByText('Legan couldn’t finish')).toBeVisible())
    await expect(t.getByText(EARLIER_ISSUE_PRIVATE)).toBeVisible()
    await expect(endActions(canvasElement)).toEqual(['Try again'])
  },
}

const sandboxFailure = (agent: 'grok' | 'codex'): Story => {
  const label = agent === 'grok' ? 'Grok Build' : 'Codex'
  return {
    ...page('/work', { setup: () => {
      const path = codeSession({ runs: 2, failed: true })
      const id = 'run-story-2'
      const machine = 'desk'
      update(s => ({
        computers: [{ id: machine, name: 'Desk', os: 'Debian', status: 'online', lastSeenAt: ago(1), runnerVersion: '0.3.0', updateAvailable: false,
          agents: [{ id: agent, name: label, version: '1.0.121', model: null, problem: 'sandbox' }] }],
        agentRuns: [fixture<AgentRun>({ id, machine, state: 'failed', agent, session: 'story-theme' })],
        agentSessions: s.agentSessions.map(session => session.id !== 'story-theme' ? session : {
          ...session,
          runs: session.runs.map(run => run.id === id ? { ...run, agent, reason: 'sandbox' } : run),
          activities: session.activities.map(a => a.runId === id && a.type === 'error' ? { ...a, reason: 'sandbox', body: `${label} can’t start its safety sandbox on that computer.` } : a),
        }),
      }))
      return path
    } }),
    name: `${label} can’t start its sandbox`,
    play: async ({ canvasElement }) => {
      const t = await waitFor(() => within(thread(canvasElement)))
      await expect(await t.findByText(agent === 'grok' ? 'Grok Build can’t start' : 'Codex can’t write files')).toBeVisible()
      const repair = t.queryByRole('button', { name: 'Fix in Router' })
      if (agent === 'codex') await expect(repair).toBeVisible()
      else {
        await expect(repair).toBeNull()
        await expect(t.queryByText(/Codex/)).toBeNull()
      }
    },
  }
}

export const SessionGrokSandbox = sandboxFailure('grok')
export const SessionCodexSandbox = sandboxFailure('codex')

export const SessionAtPlanLimit: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, failed: 'limit' }) }),
  name: 'Session at the plan’s limit',
  play: async ({ canvasElement }) => {
    const t = await waitFor(() => within(thread(canvasElement)))
    await waitFor(() => expect(t.getByText('Stopped at your plan’s five-hour limit')).toBeVisible())
    await expect(t.getByText(/^It resets (tomorrow )?at \d{1,2}:\d{2}\s[AP]M\.$/)).toBeVisible()
    await expect(t.getByText('Claude usage limit reached.')).toBeVisible()
    await expect(endActions(canvasElement)).toEqual(['Try again'])
  },
}

export const SessionLost: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, lost: true, computer: 'offline' }) }),
  name: 'Session lost contact',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const row = await sidebarRow(c, 'Draft the land rights memo')
    await waitFor(() => expect(row).toHaveTextContent('Lost contact'))
    await expect(row).not.toHaveTextContent('Not responding')
    await expect(row).not.toHaveTextContent('Legan stopped hearing')
    await waitFor(() => expect(within(thread(canvasElement)).getByText('Worked for 42 seconds')).toBeVisible())
    const t = within(thread(canvasElement))
    const block = t.getByText('Lost contact with “Bàn làm việc”').closest<HTMLElement>('.ses-end')!
    await expect(within(block).getByText('Legan stopped hearing from this computer. It may have done part of the work.')).toBeVisible()
    await expect(within(block).getByText(/^\d{1,2}:\d{2}\s[AP]M$/)).toBeVisible()
    await expect(t.getAllByText(/Lost contact/)).toHaveLength(1)
    await expect(thread(canvasElement).querySelector<HTMLElement>('.callout.tone-error')).toBeNull()
    await expect(computersLink(block)).toBeVisible()
    await expect(within(block).queryAllByRole('button')).toHaveLength(0)
    await expect(endActions(canvasElement)).toEqual([])
  },
}

const lostOnDesk = (stopRequested: boolean) => update({
  computers: [{ ...DESK_MAC, status: 'offline' }],
  agentRuns: [{ ...chosenRun('run-story-2', 'lost', undefined), stopRequested, lostWhile: stopRequested ? 'stopping' : 'running' }],
})
export const SessionLostStop: Story = {
  ...page('/work', {
    setup: () => {
      const to = codeSession({ runs: 2, lost: true, computer: 'offline' })
      lostOnDesk(false)
      return to
    },
    beforeEach: () => {
      scriptRuns(hosted({ stop: async runId => { lostOnDesk(true); return { id: runId, state: 'lost' } } }))
      return () => scriptRuns(null)
    },
  }),
  name: 'Session lost contact, then stopped',
  play: async ({ canvasElement }) => {
    const t = within(thread(canvasElement))
    const block = within((await t.findByText('Lost contact with “Bàn làm việc”')).closest<HTMLElement>('.ses-end')!)
    await userEvent.click(await block.findByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(block.getByText('It stops when Bàn làm việc is back.')).toBeVisible())
    await expect(block.queryByRole('button', { name: 'Stop' })).toBeNull()
  },
}

export const SessionLostComputerBack: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, lost: true, computer: 'online' }) }),
  name: 'Session lost contact, its computer back',
  play: async ({ canvasElement }) => {
    const block = (await within(thread(canvasElement)).findByText('Lost contact with “Bàn làm việc”')).closest<HTMLElement>('.ses-end')!
    await expect(computersLink(block)).toBeVisible()
    await waitFor(() => expect(endActions(canvasElement)).toEqual(['Run again']))
  },
}

export const SessionRestarted: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, failed: 'restarted', computer: 'online' }) }),
  name: 'Session ended by a runner restart',
  play: async ({ canvasElement }) => {
    await within(thread(canvasElement)).findByText(RESTARTED)
    await waitFor(() => expect(endActions(canvasElement)).toEqual(['Run again']))
  },
}

const cardActions = (card: HTMLElement) => within(card).queryAllByRole('button', { name: END_ACTION }).map(b => b.textContent)

export const IssueSessionLostComputerBack: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, lost: true, issue: 'ADV-84', computer: 'online' }) }),
  name: 'Issue session lost contact, its computer back',
  play: async ({ canvasElement }) => {
    const card = await issueCard(within(canvasElement), 'lost contact')
    await expect(within(card).getByText('Legan stopped hearing from this computer. It may have done part of the work.')).toBeVisible()
    await expect(computersLink(card)).toBeVisible()
    await waitFor(() => expect(cardActions(card)).toEqual(['Run again']))
  },
}

export const IssueSessionRestarted: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, failed: 'restarted', issue: 'ADV-84', computer: 'online' }) }),
  name: 'Issue session ended by a runner restart',
  play: async ({ canvasElement }) => {
    const card = (await within(canvasElement).findByText(RESTARTED)).closest<HTMLElement>('.ses-card')!
    await waitFor(() => expect(cardActions(card)).toEqual(['Run again']))
  },
}

export const SessionLostResumes: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, lost: true, computer: 'online' }) }),
  name: 'Session lost contact, then its computer comes back',
  play: async ({ canvasElement }) => {
    const t = within(thread(canvasElement))
    await t.findByText('Lost contact with “Bàn làm việc”')
    await waitFor(() => expect(endActions(canvasElement)).toEqual(['Run again']))
    update(s => ({
      agentSessions: s.agentSessions.map((x): Session => x.id !== 'story-theme' ? x : {
        ...x,
        runs: x.runs.map((r, i): Run => i === x.runs.length - 1 ? { ...r, state: 'running', lostAt: undefined } : r),
        activities: x.activities.filter(a => a.signal !== 'lost'),
      }),
    }))
    await waitFor(() => expect(t.queryByText(/Lost contact/)).toBeNull())
    await expect(endActions(canvasElement)).toEqual([])
    await waitFor(() => expect(thread(canvasElement).querySelector<HTMLElement>('.ses-status')).not.toBeNull())
  },
}

export const SessionInterrupted: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, interrupted: true }) }),
  name: 'Session stopped before finishing',
  play: async ({ canvasElement }) => {
    const row = await sidebarRow(within(canvasElement), 'Draft the land rights memo')
    await waitFor(() => expect(row).toHaveTextContent('Stopped before finishing'))
    const t = within(thread(canvasElement))
    await expect(t.getByText('Stopped before finishing.')).toBeVisible()
    await expect(t.queryByText('You stopped Legan.')).toBeNull()
    await expect(endActions(canvasElement)).toEqual(['Continue'])
  },
}

export const IssueSessionInterrupted: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, interrupted: true, issue: 'ADV-84' }) }),
  name: 'Issue session stopped before finishing',
  play: async ({ canvasElement }) => {
    const card = await issueCard(within(canvasElement), 'stopped before finishing')
    await expect(within(card).queryByText('was stopped')).toBeNull()
  },
}

export const IssueSessionLost: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, lost: true, issue: 'ADV-84', computer: 'offline' }) }),
  name: 'Issue session lost contact',
  play: async ({ canvasElement }) => {
    const card = await issueCard(within(canvasElement), 'lost contact')
    await expect(computersLink(card)).toBeVisible()
    await expect(cardActions(card)).toEqual([])
    await expect(within(card).queryByText(/stopped responding|stale/i)).toBeNull()
    await expect(within(card).getByText('Lost contact with “Bàn làm việc”')).toBeVisible()
  },
}

const QUESTION = 'Keep the send on Jan 15, or move it to Jan 19 with the briefing?'
const questionCard = async (scope: HTMLElement, text: string) => (await within(scope).findByText(text)).closest<HTMLElement>('.callout')!

export const SessionNeedsInput: Story = {
  ...page('/work/brief'),
  name: 'Session needs input',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const card = await questionCard(thread(canvasElement), QUESTION)
    await expect(within(card).getByRole('button', { name: 'Reply to this question' })).toHaveTextContent(/^Reply$/)
    await expect(within(card).queryByRole('button', { name: 'Reply' })).toBeNull()
    await userEvent.click(within(card).getByRole('button', { name: 'Reply to this question' }))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Reply' })).toHaveFocus())
    await waitFor(() => expect(within(c.getByRole('group', { name: 'Asking about' })).getByText(/^Keep the send on Jan 15/)).toBeVisible())
  },
}

export const IssueSessionNeedsInput: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, asking: true, issue: 'ADV-84' }) }),
  name: 'Issue session needs input',
  play: async ({ canvasElement }) => {
    const card = await issueCard(within(canvasElement), 'needs your input')
    const question = await questionCard(card, 'Should the risks sit under Findings, or in a section of their own?')
    await userEvent.click(within(question).getByRole('button', { name: 'Reply to this question' }))
    await waitFor(() => expect(within(card).getByRole('textbox')).toHaveFocus())
  },
}

function BareQuestion() {
  const [session] = useState(() => {
    reset()
    codeSession({ runs: 2, asking: true })
    return getState().agentSessions.find(s => s.id === 'story-theme')!
  })
  return <div className="ses-body" style={{ padding: 24 }}><SessionActivities session={session} /></div>
}

export const SessionQuestionNoReplyBox: Story = {
  render: () => <BareQuestion />,
  name: 'Session question without a reply box',
  play: async ({ canvasElement }) => {
    const card = await questionCard(canvasElement, 'Should the risks sit under Findings, or in a section of their own?')
    expect(within(card).queryByRole('button', { name: 'Reply to this question' })).toBeNull()
  },
}

function HostedBodies() {
  const [answered, setAnswered] = useState(0)
  const [sessions] = useState(() => {
    reset()
    return [{ asking: true }, { failed: true }, { stopped: true }].map((state, i) => {
      codeSession({ runs: 2, ...state })
      return { ...getState().agentSessions.find(s => s.id === 'story-theme')!, id: `story-hosted-${i}` }
    })
  })
  return (
    <div style={{ padding: 24 }}>
      {sessions.map(session => <SessionBody key={session.id} session={session} hideEnding onReply={() => setAnswered(n => n + 1)} />)}
      <p>Asked to answer {answered} times</p>
    </div>
  )
}

export const SessionBodyInAnotherCard: Story = {
  render: () => <HostedBodies />,
  name: 'Session body in a card that says how it ended',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const card = await questionCard(canvasElement, 'Should the risks sit under Findings, or in a section of their own?')
    await userEvent.click(within(card).getByRole('button', { name: 'Reply to this question' }))
    await expect(c.getByText('Asked to answer 1 times')).toBeVisible()
    for (const ended of ['story-hosted-1', 'story-hosted-2']) await expect(within(canvasElement.querySelector<HTMLElement>(`[data-session="${ended}"]`)!).getAllByRole('button', { name: /^(Worked for|Stopped after)/ })).toHaveLength(2)
    await expect(c.queryByText('The land certificate could not be read.')).toBeNull()
    await expect(c.queryByText('Stopped before finishing.')).toBeNull()
    await expect(c.queryByRole('button', { name: END_ACTION })).toBeNull()
  },
}

const REPLY = 'Move the send to Jan 19 with the briefing.'

function replyServer() {
  const server: { calls: ({ runId: string } & Parameters<HostedRuns['answer']>[1])[]; settle: { ok(value: unknown): void; fail(reason: unknown): void } | null; runs?: HostedRuns } = { calls: [], settle: null }
  server.runs = hosted({
    answer: (runId, input) => {
      server.calls.push({ runId, ...input })
      return new Promise((ok, fail) => { server.settle = { ok, fail } })
    },
  })
  return server
}

let replies: ReturnType<typeof replyServer> | null = null

function hostedQuestion() {
  scriptRuns(replies!.runs!)
  update(s => ({ agentSessions: s.agentSessions.map((x): Session => x.id === 'brief' ? { ...x, runs: x.runs.map((r): Run => ({ ...r, state: 'waiting_input' })) } : x) }))
  return '/work/brief'
}

const replyStory = (name: string, play: Play): Story => ({
  ...page('/work', { setup: hostedQuestion }),
  name,
  beforeEach: () => {
    replies = replyServer()
    return () => scriptRuns(null)
  },
  play,
})

const SHORT_QUESTION = 'Which month should the report focus on?'
const askShort = () => update(s => ({ agentSessions: s.agentSessions.map((x): Session => x.id === 'brief' ? { ...x, activities: x.activities.map((a): Activity => a.type === 'elicitation' ? { ...a, body: SHORT_QUESTION } : a) } : x) }))
const timesIn = (el: Element, text: string) => el.textContent.split(text).length - 1

export const SessionQuestionQuotedOnce: Story = {
  ...replyStory('Session reply to a question quotes it once', async ({ canvasElement }) => {
    const c = within(canvasElement)
    const card = await questionCard(thread(canvasElement), SHORT_QUESTION)
    await userEvent.click(within(card).getByRole('button', { name: 'Reply to this question' }))
    const box = c.getByRole('textbox', { name: 'Reply' })
    await waitFor(() => expect(box).toHaveFocus())
    await userEvent.type(box, 'The large one.')
    await userEvent.keyboard('{Enter}')
    const bubble = (await c.findAllByText('The large one.', { exact: false, selector: '.as-bubble, .as-bubble *' })).at(-1)!.closest<HTMLElement>('.ses-prompt')!
    await expect(timesIn(bubble, SHORT_QUESTION)).toBe(1)
  }),
  ...page('/work', { setup: () => { askShort(); return hostedQuestion() } }),
}

export const SessionQuestionQuotedOnceStill: Story = {
  ...page('/work', {
    setup: () => {
      askShort()
      update(s => ({ agentSessions: s.agentSessions.map((x): Session => x.id === 'brief' ? { ...x, runs: [...x.runs, { id: 'run-brief-answer', state: 'done', startedAt: ago(1), endedAt: ago(0), agent: 'claude', model: 'sonnet' }], activities: [...x.activities, { id: 'run-brief-answer-ask', runId: 'run-brief-answer', at: ago(1), type: 'prompt', body: `> **${SHORT_QUESTION}**\n> ${SHORT_QUESTION}\n\nThe large one.` }] } : x) }))
      return '/work/brief'
    },
  }),
  name: 'Session reply to a question quotes it once, still',
  play: async ({ canvasElement }) => {
    const bubble = (await within(canvasElement).findAllByText('The large one.', { exact: false, selector: '.as-bubble, .as-bubble *' })).at(-1)!.closest<HTMLElement>('.ses-prompt')!
    await expect(timesIn(bubble, SHORT_QUESTION)).toBe(1)
  },
}

export const SessionQuestionQuotedOnceStillDark: Story = { ...SessionQuestionQuotedOnceStill, name: 'Session reply to a question quotes it once, still, dark', globals: { theme: 'dark' } }

async function typeReply(canvasElement: HTMLElement) {
  const c = within(canvasElement)
  const box = await c.findByRole('textbox', { name: 'Reply' })
  await userEvent.type(box, REPLY)
  await userEvent.keyboard('{Enter}')
  const bubble = (await c.findByText(REPLY, { selector: '.as-bubble' })).closest<HTMLElement>('.ses-prompt')!
  await waitFor(() => expect(within(bubble.closest<HTMLElement>('.ses-seg')!).getByRole('status')).toHaveTextContent('Sending…'))
  await expect(c.queryByRole('button', { name: 'Send' })).toBeNull()
  await waitFor(() => expect(c.getByRole('button', { name: 'Stop responding' })).toBeVisible())
  await expect(box).toHaveValue('')
  await expect(getState().composerDrafts[replyDraftKey('brief')] ?? '').toBe('')
  await expect(box).toBeEnabled()
  await userEvent.keyboard('{Enter}')
  await expect(replies!.calls).toHaveLength(1)
  return { c, box, bubble }
}

const bubbleSpot = (prompt: HTMLElement) => {
  const box = prompt.querySelector<HTMLElement>('.as-bubble')!.getBoundingClientRect()
  const segment = prompt.closest<HTMLElement>('.ses-seg')!.getBoundingClientRect()
  return { top: box.top - segment.top, right: box.right, width: box.width, height: box.height }
}
const sameSpot = async (a: ReturnType<typeof bubbleSpot>, b: ReturnType<typeof bubbleSpot>) => {
  for (const side of ['top', 'right', 'width', 'height'] as const) await expect(Math.abs(a[side] - b[side])).toBeLessThan(1)
}

export const SessionReplyNotSent = replyStory('Session reply not sent', async ({ canvasElement }) => {
  const { c, box, bubble } = await typeReply(canvasElement)
  const segment = bubble.closest<HTMLElement>('.ses-seg')!
  await Promise.all(bubble.getAnimations({ subtree: true }).map(a => a.finished))
  const sending = bubbleSpot(bubble)
  replies!.settle!.fail(Object.assign(new Error('Legan can’t be reached.'), { network: true }))
  await waitFor(() => expect(within(bubble).getByText('Not sent. You’re offline.')).toBeVisible())
  await expect(bubble.querySelector<HTMLElement>('.ses-prompt-alert')).toBeVisible()
  await expect(within(segment).queryByRole('status')).toBeNull()
  await expect(box).toHaveValue('')
  await expect(getState().composerDrafts['session:brief'] ?? '').toBe('')
  await sameSpot(bubbleSpot(bubble), sending)
  const again = within(bubble).getByRole('button', { name: 'Try again' })
  await expect(within(bubble).getByRole('button', { name: 'Discard' }).getBoundingClientRect().right).toBeCloseTo(bubbleSpot(bubble).right, 0)
  await userEvent.click(again)
  await waitFor(() => expect(replies!.calls).toHaveLength(2))
  await expect(replies!.calls[1]!.requestId).toBe(replies!.calls[0]!.requestId)
  await expect(replies!.calls[1]!['text']).toBe(REPLY)
  await waitFor(() => expect(within(segment).getByRole('status')).toHaveTextContent('Sending…'))
  await expect(within(bubble).queryByText(/^Not sent\./)).toBeNull()
  await expect(bubble.querySelector<HTMLElement>('.ses-prompt-alert')).toBeNull()
  await sameSpot(bubbleSpot(bubble), sending)
  const { requestId } = replies!.calls[1]!
  replies!.settle!.ok({ run: { id: 'run-story-reply', requestId, state: 'queued' } })
  update(s => ({
    agentSessions: s.agentSessions.map((x): Session => x.id === 'brief' ? {
      ...x,
      runs: [...x.runs.map((r): Run => ({ ...r, state: 'done' })), { id: 'run-story-reply', requestId, state: 'queued', startedAt: ago(0), agent: 'claude', model: 'sonnet' }],
      activities: [...x.activities, { id: 'run-story-reply-ask', requestId, runId: 'run-story-reply', at: ago(0), type: 'prompt', body: REPLY }],
    } : x),
  }))
  await waitFor(() => expect(within(segment).getByRole('status')).toHaveTextContent(/^Sent$/))
  await expect(bubble.isConnected).toBe(true)
  await sameSpot(bubbleSpot(bubble), sending)
  await expect(box).toHaveValue('')
  await expect(c.queryByText(/^Not sent\./)).toBeNull()
})

const briefCard = (canvasElement: HTMLElement) => within(canvasElement).findByRole('article', { name: /^Tax alert brief/ })

export const SessionCardAboveReply = replyStory('Session card stays in its run above a reply', async ({ canvasElement }) => {
  const card = await briefCard(canvasElement)
  const own = card.closest<HTMLElement>('.ses-seg')!
  await expect(own).toHaveTextContent('Tighten the tax alert brief to one page.')
  const { bubble } = await typeReply(canvasElement)
  const above = () => expect(card.compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  await expect(card.isConnected).toBe(true)
  await expect(card.closest<HTMLElement>('.ses-seg')!).toBe(own)
  await above()
  const { requestId } = replies!.calls[0]!
  replies!.settle!.ok({ run: { id: 'run-story-reply', requestId, state: 'queued' } })
  update(s => ({
    agentSessions: s.agentSessions.map((x): Session => x.id === 'brief' ? {
      ...x,
      runs: [...x.runs.map((r): Run => ({ ...r, state: 'done' })), { id: 'run-story-reply', requestId, state: 'queued', startedAt: ago(0), agent: 'claude', model: 'sonnet' }],
      activities: [...x.activities, { id: 'run-story-reply-ask', requestId, runId: 'run-story-reply', at: ago(0), type: 'prompt', body: REPLY }],
    } : x),
  }))
  await waitFor(() => expect(within(bubble.closest<HTMLElement>('.ses-seg')!).getByRole('status')).toHaveTextContent(/^Sent$/))
  await expect(card.isConnected).toBe(true)
  await expect(card.closest<HTMLElement>('.ses-seg')!).toBe(own)
  await above()
})

export const SessionCardWithoutVersion: Story = {
  ...page('/work', { setup: () => '/work/brief' }),
  name: 'Session card with no version says what the run did',
  play: async ({ canvasElement }) => {
    const card = await briefCard(canvasElement)
    const parts = [...card.querySelector<HTMLElement>('.ses-doc-line')!.children].map(x => x.textContent)
    await expect(parts).toEqual(['Document', 'Read'])
  },
}

const stillReply = (name: string, call: Parameters<typeof sendReply>[2]): Story => ({
  ...page('/work', {
    setup: () => {
      const to = hostedQuestion()
      saveDraft(replyDraftKey('brief'), REPLY)
      sendReply('brief', { requestId: 'req-story-reply', text: REPLY }, call)
      return to
    },
  }),
  name,
  beforeEach: () => {
    replies = replyServer()
    return () => scriptRuns(null)
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const bubble = (await c.findByText(REPLY, { selector: '.as-bubble' })).closest<HTMLElement>('.ses-prompt')!
    if (name.includes('not sent')) {
      await waitFor(() => expect(within(bubble).getByText('Not sent. Legan had a problem. Try again.')).toBeVisible())
      await expect(within(bubble).getByRole('button', { name: 'Try again' })).toBeVisible()
      await expect(c.getByRole('textbox', { name: 'Reply' })).toHaveValue('')
      return
    }
    await waitFor(() => expect(within(bubble.closest<HTMLElement>('.ses-seg')!).getByRole('status')).toHaveTextContent('Sending…'))
    await expect(c.getByRole('textbox', { name: 'Reply' })).toHaveValue('')
  },
})

export const SessionReplySendingStill = stillReply('Session reply sending, still', () => new Promise(() => {}))
export const SessionReplyNotSentStill = stillReply('Session reply not sent, still', () => Promise.reject(new Error('Legan can’t be reached.')))

const START = { id: 'ses-story-start', requestId: 'req-story-start', run: 'run-story-start', ask: 'Count the weekly stock and list what runs out first.', machine: 'mach-story', computer: 'Studio Mac' }

function hostedStart() {
  update(s => ({
    computers: [fixture<Computer>({ id: START.machine, name: START.computer, status: 'online', agents: [fixture<Computer['agents'][number]>({ id: 'claude', version: '2.1.347', model: 'sonnet' })] })],
    pendingWork: {
      ...s.pendingWork,
      [START.id]: {
        input: { requestId: START.requestId, sessionId: START.id, title: 'Count the weekly stock', message: START.ask, agent: 'claude', machineId: START.machine },
        at: ago(0), error: null,
      },
    },
  }))
  return '/work/' + START.id
}

const emptyRecord = (s: AppState): Session => ({
  id: START.id, issue: null, document: null, project: null, title: 'Count the weekly stock', creator: s.session.me, createdAt: ago(0), seenAt: ago(0),
  agent: 'claude', sessionId: null, plan: null, folder: 'work-' + START.id, runs: [], activities: [],
})

const filledRecord = (s: AppState, state: RunState) => ({
  agentSessions: s.agentSessions.map((x): Session => (x.id === START.id ? {
    ...x,
    runs: [{ id: START.run, requestId: START.requestId, state, startedAt: ago(0), agent: 'claude', ...(state === 'stopped' && { endedAt: ago(0) }) }],
    activities: [
      { id: START.run + '-ask', requestId: START.requestId, runId: START.run, at: ago(0), type: 'prompt', body: START.ask },
      ...(state === 'stopped' ? [{ id: START.run + '-end', runId: START.run, at: ago(0), type: 'response', signal: 'stop', body: 'Stopped before finishing.' } satisfies Activity] : []),
    ],
  } : x)),
})

function watchStatus(segment: HTMLElement) {
  const blank: number[] = []
  let on = true
  const look = () => {
    const text = segment.querySelector<HTMLElement>('[role="status"]')?.textContent.trim()
    if (!text) blank.push(performance.now())
    if (on) requestAnimationFrame(look)
  }
  requestAnimationFrame(look)
  return () => { on = false; return blank }
}

export const SessionHostedStart: Story = {
  ...page('/work', { setup: hostedStart }),
  name: 'Session hosted start, sending to claimed',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const prompt = (await c.findByText(START.ask, { selector: '.as-bubble' })).closest<HTMLElement>('.ses-prompt')!
    const segment = prompt.closest<HTMLElement>('.ses-seg')!
    const status = within(segment).getByRole('status')
    await expect(status).toHaveTextContent('Sending…')
    await expect(canvasElement.querySelector<HTMLElement>('.ses-thread .as-shimmer:not(.is-still)')).toBeNull()
    await expect(await c.findByRole('link', { name: /^Count the weekly stock/ })).toBeVisible()
    await Promise.all(prompt.getAnimations({ subtree: true }).map(a => a.finished))
    const stop = watchStatus(segment)

    update(s => ({ pendingWork: { ...s.pendingWork, [START.id]: { ...s.pendingWork![START.id], sent: true } } }))
    await waitFor(() => expect(status).toHaveTextContent(/^Sent$/))

    update(s => ({ agentSessions: [emptyRecord(s), ...s.agentSessions] }))
    await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
    await expect(prompt.isConnected).toBe(true)
    await expect(within(segment).getByRole('status')).toBe(status)
    await expect(getState().pendingWork![START.id]).toBeDefined()

    update(s => ({
      agentRuns: [fixture<AgentRun>({ id: START.run, session: START.id, state: 'queued', agent: 'claude', requestedMachine: START.machine, events: 0 }), ...(s.agentRuns ?? [])],
      ...filledRecord(s, 'queued'),
    }))
    await waitFor(() => expect(getState().pendingWork![START.id]).toBeUndefined())
    await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
    await expect(prompt.isConnected).toBe(true)
    await expect(prompt.getAnimations({ subtree: true })).toEqual([])
    await expect(within(segment).getByRole('status')).toBe(status)
    await expect(status).toHaveTextContent(/^Sent$/)
    await expect(canvasElement.querySelector<HTMLElement>('.ses-thread .as-shimmer:not(.is-still)')).toBeNull()

    update(s => ({
      agentRuns: s.agentRuns!.map((r): AgentRun => (r.id === START.run ? { ...r, state: 'running', machine: START.machine } : r)),
      agentSessions: s.agentSessions.map((x): Session => (x.id === START.id ? { ...x, runs: x.runs.map((r): Run => ({ ...r, state: 'running', claimedAt: ago(0) })) } : x)),
    }))
    await waitFor(() => expect(status).toHaveTextContent('Working…'))
    await expect(status).not.toHaveClass('is-still')
    await expect(within(segment).getByRole('status')).toBe(status)
    await new Promise(ok => setTimeout(ok, 400))
    await expect(stop()).toEqual([])
    await expect(prompt.isConnected).toBe(true)
  },
}

export const SessionHostedStartStopEarly: Story = {
  ...page('/work', {
    setup: () => {
      const to = hostedStart()
      retryStart(START.id)
      return to
    },
  }),
  name: 'Session hosted start, stopped while the record is empty',
  beforeEach: holdRemoteRuns,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const prompt = (await c.findByText(START.ask, { selector: '.as-bubble' })).closest<HTMLElement>('.ses-prompt')!
    update(s => ({ agentSessions: [emptyRecord(s), ...s.agentSessions] }))
    await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
    await expect(prompt.isConnected).toBe(true)

    await userEvent.click(c.getByRole('button', { name: 'Stop responding' }))
    await waitFor(() => expect(within(thread(canvasElement)).getByText('Stopping…')).toBeVisible())
    held.start!.resolve({ id: START.run, requestId: START.requestId, state: 'queued' })
    await waitFor(() => expect(held.stopped).toBe(START.run))
    held.stop!.resolve({ id: START.run, state: 'stopped' })
    await waitFor(() => expect(within(thread(canvasElement)).getByText('You stopped Legan.', { selector: '.ses-note' })).toBeVisible())
    await expect(prompt.isConnected).toBe(true)

    const note = within(thread(canvasElement)).getByText('You stopped Legan.', { selector: '.ses-note' })
    update(s => filledRecord(s, 'stopped'))
    await waitFor(() => expect(getState().stoppedWork?.[START.id]).toBeUndefined())
    await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
    await expect(prompt.isConnected).toBe(true)
    await waitFor(() => expect(within(thread(canvasElement)).getByText('You stopped Legan.', { selector: '.ses-note' })).toBeVisible())
    await expect(note.isConnected).toBe(true)
    await expect(endActions(canvasElement)).toEqual(['Continue'])
  },
}

export const SessionReplySent = replyStory('Session reply reaches the server', async ({ canvasElement }) => {
  const { box, bubble } = await typeReply(canvasElement)
  const { requestId } = replies!.calls[0]!
  await Promise.all(bubble.getAnimations({ subtree: true }).map(a => a.finished))
  replies!.settle!.ok({ run: { id: 'run-story-reply', requestId, state: 'queued' } })
  const segment = bubble.closest<HTMLElement>('.ses-seg')!
  const status = within(segment).getByRole('status')
  const place = () => {
    const box = segment.getBoundingClientRect()
    const line = status.getBoundingClientRect()
    return { segment: box.height, top: line.top - box.top, height: line.height }
  }
  const before = place()
  await waitFor(() => expect(box).toHaveValue(''))
  await expect(bubble.isConnected).toBe(true)
  update(s => ({
    agentSessions: s.agentSessions.map((x): Session => x.id === 'brief' ? {
      ...x,
      runs: [...x.runs.map((r): Run => ({ ...r, state: 'done' })), { id: 'run-story-reply', requestId, state: 'queued', startedAt: ago(0), agent: 'claude', model: 'sonnet' }],
      activities: [...x.activities, { id: 'run-story-reply-ask', requestId, runId: 'run-story-reply', at: ago(0), type: 'prompt', body: REPLY }],
    } : x),
  }))
  await waitFor(() => expect(status).toHaveTextContent(/^Sent$/))
  await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
  await expect(bubble.isConnected).toBe(true)
  await expect(bubble.closest<HTMLElement>('.ses-seg')!).toBe(segment)
  await expect(within(segment).getByRole('status')).toBe(status)
  const after = place()
  await expect(Math.abs(after.segment - before.segment)).toBeLessThan(1)
  await expect(Math.abs(after.top - before.top)).toBeLessThan(1)
  await expect(Math.abs(after.height - before.height)).toBeLessThan(1)
  await expect(canvasElement.querySelectorAll<HTMLElement>('.ses-prompt').length).toBe(2)
  await expect(bubble.getAnimations({ subtree: true })).toEqual([])
})
const waitingCallout = async (c: Canvas, title: string) => (await c.findByText(title, { selector: '.callout-title' })).closest<HTMLElement>('.callout')!

export const SessionWaiting: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, waiting: 'no_computer' }) }),
  name: 'Session waiting for a computer',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const callout = await waitingCallout(c, 'Waiting for a computer')
    await expect(within(callout).getByText(REASON.no_computer)).toBeVisible()
    await expect(c.queryByText('Starting…')).toBeNull()
    await expect(c.getAllByText('Waiting for a computer').length).toBeGreaterThan(1)
    await userEvent.click(within(callout).getByRole('button', { name: 'Connect a computer' }))
    await waitFor(() => expect(getRoute().path).toBe('/router'))
  },
}

export const SessionWaitingRemoved: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, waiting: 'chosen_removed' }) }),
  name: 'Session waiting, its computer removed',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const callout = await waitingCallout(c, 'Waiting for another computer')
    await expect(within(callout).queryByRole('button', { name: 'Stop this run' })).toBeNull()
    await userEvent.click(within(callout).getByRole('button', { name: /^Open / }))
    await waitFor(() => expect(getRoute().path).toBe('/router'))
  },
}

export const IssueSessionWaiting: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, waiting: 'all_offline', issue: 'ADV-84' }) }),
  name: 'Issue session waiting for a computer',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const card = (await c.findByText('is waiting for a computer to come online')).closest<HTMLElement>('.ses-card')!
    const inside = within(card)
    await expect(inside.getAllByText(/waiting for a computer to come online/i)).toHaveLength(1)
    await expect(card.querySelector<HTMLElement>('.callout-title')).toBeNull()
    await expect(inside.getByText(REASON.all_offline)).toBeVisible()
    await expect(inside.getByRole('button', { name: /^Open / })).toBeVisible()
    await expect(inside.getByRole('textbox')).toHaveAttribute('placeholder', 'Reply to Legan…')
    await expect(inside.queryByText('Starting…')).toBeNull()
  },
}

export const IssueSessionStarting: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, starting: true, issue: 'ADV-84' }) }),
  name: 'Issue session starting',
  play: async ({ canvasElement }) => {
    const card = await issueCard(within(canvasElement), 'is starting')
    const inside = within(card)
    await expect(inside.getAllByText(/starting/i)).toHaveLength(1)
    await expect(card.querySelector<HTMLElement>('.ses-status')).toBeNull()
    await expect(inside.getByRole('textbox')).toHaveAttribute('placeholder', 'Reply to Legan…')
  },
}

export const IssueSessionWorking: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, live: true, issue: 'ADV-84' }) }),
  name: 'Issue session working',
  play: async ({ canvasElement }) => {
    const card = await issueCard(within(canvasElement), 'is working')
    const inside = within(card)
    await waitFor(() => expect(runStatus(inside)).toHaveTextContent('Edited Land rights memo.md'))
    await expect(inside.getAllByText(/working|thinking/i)).toHaveLength(1)
    await expect(inside.getByRole('textbox')).toHaveAttribute('placeholder', 'Reply to Legan…')
  },
}

const CHECKING = 'Waiting for Bàn làm việc to come back…'
const CHECKING_ROW = 'Waiting for Bàn làm việc'

export const SessionCheckingOnComputer: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, live: true, computer: 'offline' }) }),
  name: 'Session running, its computer offline',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const line = await c.findByText(CHECKING, { selector: '.ses-status .as-shimmer' })
    await expect(line).toHaveClass('is-still')
    await expect(line.getAnimations().map(cssName)).not.toContain('shimmer-sweep')
    await expect(within(thread(canvasElement)).queryByText('Edited Land rights memo.md', { selector: '.as-shimmer' })).toBeNull()
    await expect(within(thread(canvasElement)).queryByText(/thinking/i)).toBeNull()
    await expect(c.getByRole('button', { name: 'Stop responding' })).toBeVisible()
    const row = await sidebarRow(c, 'Draft the land rights memo')
    await waitFor(() => expect(row).toHaveClass('is-waiting'))
    const sub = row.querySelector<HTMLElement>('.wsess-item-sub')
    await expect(sub).toHaveTextContent(new RegExp(`^${CHECKING_ROW}$`))
    await expect(sub!.scrollWidth).toBeLessThanOrEqual(sub!.clientWidth)
    await expect(c.queryByText(/Checking on/)).toBeNull()
    await expect(row.querySelector<HTMLElement>('.wsess-spinner')).toBeNull()
    const mark = canvasElement.querySelector<HTMLElement>('.as-sess-mark')
    await expect(mark!.querySelector<HTMLElement>('.wsess-spinner')).toBeNull()
    update(s => ({ computer: { ...s.computer, status: 'online' } }))
    await waitFor(() => expect(canvasElement.querySelector<HTMLElement>('.ses-status .as-shimmer')).toHaveTextContent('Edited Land rights memo.md'))
    await expect(c.queryByText(CHECKING)).toBeNull()
    await waitFor(() => expect(row).toHaveClass('is-running'))
    await expect(row.querySelector<HTMLElement>('.wsess-spinner')).not.toBeNull()
    await waitFor(() => expect(canvasElement.querySelector<HTMLElement>('.as-sess-mark .wsess-spinner')).not.toBeNull())
  },
}

export const SessionCheckingOnComputerStill: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, live: true, computer: 'offline' }) }),
  name: 'Session running, its computer offline, still',
}

export const SessionCheckingOnComputerStillDark: Story = { ...SessionCheckingOnComputerStill, name: 'Session running, its computer offline, still, dark', globals: { theme: 'dark' } }

export const IssueSessionCheckingOnComputer: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, live: true, computer: 'offline', issue: 'ADV-84' }) }),
  name: 'Issue session working, its computer offline',
  play: async ({ canvasElement }) => {
    const card = await issueCard(within(canvasElement), 'is waiting for Bàn làm việc to come back…')
    const inside = within(card)
    await expect(card.querySelector<HTMLElement>('.ses-state')).toHaveAttribute('data-state', 'waiting')
    await waitFor(() => expect(runStatus(inside)).toHaveTextContent(CHECKING))
    await expect(runStatus(inside)).toHaveClass('is-still')
    await expect(inside.queryByText(/thinking|is working/i)).toBeNull()
    update(s => ({ computer: { ...s.computer, status: 'online' } }))
    await waitFor(() => expect(card.querySelector<HTMLElement>('.ses-state')).toHaveTextContent('is working'))
    await expect(card.querySelector<HTMLElement>('.ses-state')).not.toHaveAttribute('data-state', 'waiting')
  },
}

export const IssueSessionCheckingOnComputerDark: Story = { ...IssueSessionCheckingOnComputer, name: 'Issue session working, its computer offline, dark', globals: { theme: 'dark' } }

export const SessionLong: Story = { ...page('/work', { setup: () => codeSession({ runs: 6 }) }), name: 'Long session' }
export const ChatAnswered: Story = { ...page('/work', { setup: chat }), name: 'Chat answered' }

export const SessionRequestedModel: Story = {
  ...page('/work', {
    setup: () => {
      const to = codeSession()
      update(s => ({
        agentRuns: [fixture<AgentRun>({ id: 'run-story-1', state: 'done', agent: 'claude', model: 'stand-in', requestedModel: 'haiku' })],
        agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? { ...x, runs: x.runs.map((r): Run => ({ ...r, model: 'stand-in' })) } : x),
      }))
      return to
    },
  }),
  name: 'Session names the model it asked for',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('button', { name: 'Model: Haiku' })).toBeVisible()
  },
}

const DESK_MAC = fixture<Computer>({ id: 'm-desk', name: 'Bàn làm việc', os: 'mac', status: 'online' })
const chosenRun = (id: string, state: RunState, choice: AgentRun['choice']) => fixture<AgentRun>({ id, session: 'story-theme', issue: null, document: null, state, agent: 'claude', machine: DESK_MAC.id, ...(choice && { choice }) })

export const SessionSaysWhy: Story = {
  ...page('/work', {
    setup: () => {
      const to = codeSession({ runs: 2 })
      update({ computers: [DESK_MAC], agentRuns: [
        chosenRun('run-story-1', 'done', undefined),
        chosenRun('run-story-2', 'done', { kind: 'chat', source: 'claude/mark/one', label: 't•••@k•••.com', reason: 'continues', computer: 'holds_conversation' }),
      ] })
      return to
    },
  }),
  name: 'Session says which account and computer did the work, and why',
  play: async ({ canvasElement }) => {
    const t = within(thread(canvasElement))
    const folds = await t.findAllByRole('button', { name: /^Worked for/ })
    await expect(t.queryByText(/It continued earlier work/)).toBeNull()
    for (const fold of folds) await userEvent.click(fold)
    await waitFor(() => expect(t.getByText('Claude Code, t•••@k•••.com on Bàn làm việc. It continued earlier work, so it kept Claude Code. The computer had the conversation.')).toBeVisible())
    await expect(canvasElement.querySelectorAll('.ses-why')).toHaveLength(1)
  },
}

const NOT_READ = 'Answered without the code. Legan on the computer of this chat was too old to read kestrel/client-portal.'
const notRead = (computers: Computer[], sentence: string): Story => ({
  ...page('/work', {
    setup: () => {
      const to = codeSession({ runs: 2 })
      update(s => ({
        computers, agentRuns: [chosenRun('run-story-2', 'done', undefined)],
        agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? { ...x, runs: x.runs.map((r): Run => (r.id === 'run-story-2' ? { ...r, read: { repository: 'github.com/kestrel/client-portal', reason: 'old_runner' } } : r)) } : x),
      }))
      return to
    },
  }),
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(thread(canvasElement)).getByText(`${NOT_READ} ${sentence}`)).toBeVisible())
  },
})

export const SessionNotReadOnAnOlderLegan: Story = {
  ...notRead([{ ...DESK_MAC, notTaken: { version: '0.3.1', why: 'needs_command' }, updateCommand: '~/.legan/bin/legan update' }], 'The computer’s page shows the command for the update. Run it on that computer, then ask again.'),
  name: 'Session without the code, the update of Legan needs a command',
}

export const SessionNotReadOnAnotherComputer: Story = {
  ...notRead([], 'A new question can read it once Legan there is updated.'),
  name: 'Session without the code, its computer isn’t in the list',
}

const THROUGH_HUB: AgentRun['choice'] = { kind: 'chat', source: 'claude/hub/m-hub', label: 'the hub on Desktop', reason: 'your_setting', computer: 'same_source' }
const HUB_ENDS: [string, string, RegExp, string][] = [
  ['hub_off', 'Lost contact with the hub on Desktop', /^Check that its computer is awake/, 'The hub on Desktop can’t be reached.'],
  ['hub_refused', 'The hub on Desktop refused Bàn làm việc', /^Open the hub in Router/, 'The hub on Desktop turned this computer away.'],
  ['hub_left', 'Bàn làm việc stopped using the hub on Desktop', /^Connect it again in Router/, 'This computer no longer uses the hub on Desktop.'],
  ['hub_no_account', 'The hub on Desktop has no account for this work or this model', /^On the hub’s computer, turn on or add an account for Claude Code that has this model, then try again\. Or choose another account in Router and start a new chat\.$/, 'No account on the hub on Desktop answers this kind of request or this model.'],
  ['hub_account_refused', 'The provider refused the account on the hub on Desktop', /^Check the key on the hub’s computer/, 'The provider refused the account that the hub on Desktop used.'],
  ['plan_limit', 'Limit reached on the hub on Desktop', /^Try again then, or choose another account in Router and start a new chat/, 'Every account on the hub that you may use rests.'],
]

const hubEnded = (reason: string) => {
  const sent = HUB_ENDS.find(one => one[0] === reason)![3]
  update(s => ({ agentSessions: s.agentSessions.filter(one => one.id !== 'story-theme') }))
  const to = codeSession({ runs: 2, failed: 'limit' })
  update(s => ({
    computers: [DESK_MAC], agentRuns: [chosenRun('run-story-2', 'failed', THROUGH_HUB)],
    agentSessions: s.agentSessions.map((x): Session => x.id !== 'story-theme' ? x : { ...x,
      runs: x.runs.map(run => run.id === 'run-story-2' ? { ...run, reason } : run),
      activities: x.activities.map((a): Activity => a.id === 'run-story-2-end' ? { ...a, body: sent, reason } : a) }),
  }))
  return to
}

export const SessionHubEnded: Story = {
  ...page('/work', { setup: () => hubEnded('hub_off') }),
  name: 'Session that a hub ended says why and what to do, for each reason',
  play: async ({ canvasElement }) => {
    const t = await waitFor(() => within(thread(canvasElement)))
    for (const [reason, title, way, sent] of HUB_ENDS.toReversed()) {
      hubEnded(reason)
      await waitFor(() => expect(t.getByText(title)).toBeVisible())
      await expect(t.getByText(way)).toBeVisible()
      await expect(t.queryByText(sent)).toBeNull()
      await expect(!!t.queryByText(/^It resets/)).toBe(reason === 'plan_limit')
    }
    await expect(t.getByText('Claude Code, through the hub on Desktop, on Bàn làm việc. You set this hub for issues, chats and tools. The computer uses this hub.')).toBeVisible()
    hubEnded('hub_left')
    await waitFor(() => expect(t.getByText('Connect it again in Router, then try again. Or choose another account in Router and start a new chat.')).toBeVisible())
    update(s => ({ agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? { ...x, issue: 'ADV-84' } : x) }))
    await waitFor(() => expect(t.getByText('Connect it again in Router, then try again.')).toBeVisible())
  },
}

export const SessionHubDone: Story = {
  ...page('/work', {
    setup: () => {
      const to = codeSession({ runs: 2 })
      update({ computers: [DESK_MAC], agentRuns: [chosenRun('run-story-2', 'done', THROUGH_HUB)] })
      return to
    },
  }),
  name: 'Session that ran through a hub says so',
  play: async ({ canvasElement }) => {
    const t = within(thread(canvasElement))
    for (const fold of await t.findAllByRole('button', { name: /^Worked for/ })) await userEvent.click(fold)
    await waitFor(() => expect(t.getByText(/^Claude Code, through the hub on Desktop, on Bàn làm việc\./)).toBeVisible())
  },
}

export const SessionHubStoodIn: Story = {
  ...page('/work', {
    setup: () => {
      const to = codeSession({ runs: 2 })
      update({ computers: [DESK_MAC], agentRuns: [chosenRun('run-story-2', 'done', { ...THROUGH_HUB!, reason: 'picked', computer: 'picked', hubBecause: 'no_sign_in_there' })] })
      return to
    },
  }),
  name: 'Session that took a hub because its computer had no account says so',
  play: async ({ canvasElement }) => {
    const t = within(thread(canvasElement))
    for (const fold of await t.findAllByRole('button', { name: /^Worked for/ })) await userEvent.click(fold)
    await waitFor(() => expect(t.getByText('Claude Code, through the hub on Desktop, on Bàn làm việc. Bàn làm việc had no connected Claude Code account, so the hub was used. You chose the computer.')).toBeVisible())
  },
}

export const SessionWaitsForHub: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, waiting: 'hub_off' }) }),
  name: 'Session that waits for a hub says why',
  play: async ({ canvasElement }) => {
    const t = await waitFor(() => within(thread(canvasElement)))
    await waitFor(() => expect(t.getByText('Waiting for the hub')).toBeVisible())
    await expect(t.getByText('The hub on “Desktop” doesn’t answer. Check that its computer is awake and the hub is on, and the work begins.')).toBeVisible()
  },
}

export const SessionWaitsForLimit: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, waiting: 'hub_limit' }) }),
  name: 'Session that waits until a limit on a teammate’s hub starts again',
  play: async ({ canvasElement }) => {
    const t = await waitFor(() => within(thread(canvasElement)))
    await waitFor(() => expect(t.getByText('Waiting for your limit to start again')).toBeVisible())
    await expect(t.getByText('Your limit on Mira’s hub is reached. Wait until it starts again, or ask its owner for a higher one, and the work begins.')).toBeVisible()
  },
}

const LONG_NAME = 'ProductionAndPublishingWorkstationWithALongUnbrokenComputerNameAndNoSpaces'

export const SessionRunningSaysWhyLongName: Story = {
  ...page('/work', {
    setup: () => {
      const to = codeSession({ runs: 2, live: true })
      update({ computers: [{ ...DESK_MAC, name: LONG_NAME }, { ...BOTH_AGENTS, name: 'Office desktop' }], agentAccounts: [fixture<AgentAccount>({ id: 'office-one', machine: BOTH_AGENTS.id, agent: 'claude', method: 'claude.ai', label: 't•••@k•••.com', source: 'claude/mark/one', state: 'ready' })], agentRuns: [chosenRun('run-story-2', 'running', { kind: 'chat', source: 'claude/mark/one', label: 't•••@k•••.com', reason: 'your_setting', computer: 'your_default' })] })
      return to
    },
    beforeEach: () => {
      scriptRuns(hosted({ move: () => new Promise(() => {}) }))
      return () => scriptRuns(null)
    },
  }),
  name: 'Session running on a computer with a long name says which',
  play: async ({ canvasElement }) => {
    const line = await within(thread(canvasElement)).findByText(`Claude Code, t•••@k•••.com on ${LONG_NAME}.`)
    await expect(line).toBeVisible()
    await expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth)
    await expect(within(thread(canvasElement)).getByRole('button', { name: 'Move to another computer' })).toBeVisible()
  },
}

export const IssueSessionFailedSaysWhy: Story = {
  ...page('/work', {
    setup: () => {
      const to = codeSession({ runs: 2, failed: true, issue: 'ADV-84' })
      update({ computers: [DESK_MAC], agentRuns: [chosenRun('run-story-2', 'failed', { kind: 'chat', source: null, label: null, reason: 'default_agent', computer: 'same_source' })] })
      return to
    },
  }),
  name: 'Issue session that failed says which account and computer it had',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Claude Code on Bàn làm việc. No account was set for issues, chats and tools, so Legan chose Claude Code. The computer had this account ready.')).toBeVisible()
  },
}

const BOTH_AGENTS: Computer = { id: 'mach-story-both', name: 'Studio Mac', os: 'macOS 15.2', status: 'online', lastSeenAt: '2027-01-15T09:12:00.000Z', runnerVersion: '0.2.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null, models: ['gpt-6.3-astra', 'gpt-6.2-sol'] }] }

export const SessionRecordedModelId: Story = {
  ...page('/work', {
    setup: () => {
      const to = codeSession()
      update(s => ({
        computers: [BOTH_AGENTS],
        agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? { ...x, agent: 'codex', model: null as unknown as string, runs: x.runs.map((r): Run => ({ ...r, agent: 'codex', model: 'gpt-6.2-sol-2026-11' })) } : x),
      }))
      return to
    },
  }),
  name: 'Session names the model its run recorded by full id',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('button', { name: 'Model: GPT-6.2 Sol' })).toBeVisible()
  },
}

export const SessionDroppedModel: Story = {
  ...page('/work', {
    setup: () => {
      const to = codeSession()
      update(s => ({
        computers: [BOTH_AGENTS],
        agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? { ...x, agent: 'codex', model: 'gpt-5-codex', runs: x.runs.map((r): Run => ({ ...r, agent: 'codex', model: 'default' })) } : x),
      }))
      return to
    },
  }),
  name: 'Session saved with a model its computer can’t run shows what ran',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Model: Codex default' }))
    const menu = within(await screen.findByRole('menu'))
    await waitFor(() => expect(menu.getByRole('menuitemradio', { name: 'Codex default' })).toHaveAttribute('aria-checked', 'true'))
    await expect(menu.getAllByRole('menuitemradio').map(x => x.textContent)).toEqual(['Codex default', 'GPT-6.3 Astra', 'GPT-6.2 Sol'])
  },
}

const LONG_TITLE = 'Quarterly review of the riverside kiosk launch with every supplier price, the cup count per day and the plan for the second site'
const LEGAN_WORKING = 'Legan is working on this'

type DocSession = { docs?: string[]; live?: boolean; view?: AppState['documentView'] | null; long?: boolean | string; issue?: string | null }

function docSession({ docs = ['doc-run-1'], live = false, view = null, long = false, issue = null }: DocSession = {}) {
  addServerDocuments()
  if (long) update(s => ({ documents: [{ ...s.documents.find(d => d.id === 'doc-run-1')!, id: 'doc-run-long', title: typeof long === 'string' ? long : LONG_TITLE }, ...s.documents] }))
  const to = codeSession({ runs: 2, live, issue })
  update(s => ({
    ...(view && { documentView: view }),
    documentVersions: docs.flatMap(id => {
      const doc = s.documents.find(d => d.id === id)!
      const base: Partial<DocumentVersion> = { document: id, kind: doc.kind === 'deck' ? 'deck' : 'document', by: 'legan', applied: true, title: doc.title, bytes: 1200, restoredFrom: null }
      return [
        fixture<DocumentVersion>({ ...base, id: `ver_${id}_1`, n: 1, reason: 'agent', run: 'run-story-1', rev: 1, at: ago(31) }),
        ...(id === 'doc-run-1' && !live ? [fixture<DocumentVersion>({ ...base, id: `ver_${id}_2`, n: 2, reason: 'agent', run: 'run-story-2', rev: 2, at: ago(27) })] : []),
      ]
    }),
    agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? { ...x, document: docs.at(-1)!, documents: docs } : x),
  }))
  return to
}

const SPLIT = 'legan.split.work-session'
const forgetSplit = () => {
  localStorage.removeItem(SPLIT)
}
const pane = () => screen.findByRole('complementary', { name: 'Document pane' })
const paneArrived = async () => Promise.all((await pane()).closest<HTMLElement>('.split-pane')!.getAnimations().map(a => a.finished))
const splitMode = (canvasElement: HTMLElement) => canvasElement.querySelector<HTMLElement>('.split.as-session')?.dataset['mode']
const openFromCard = async (canvasElement: HTMLElement, title: string) => {
  const c = within(canvasElement)
  const cards = await c.findAllByRole('article', { name: new RegExp('^' + title) })
  await userEvent.click(within(cards.at(-1)!).getByRole('button', { name: /^Open / }))
  return within(await pane())
}
const docStory = (name: string, options: DocSession, play: Play, { query = '', narrow = false, prepare, ...extra }: { query?: string; narrow?: boolean; prepare?: () => void } = {}): Story => ({
  ...page('/work', {
    setup: () => {
      const to = docSession(options)
      prepare?.()
      if (narrow) localStorage.setItem(SPLIT, '5000')
      return to + query
    },
  }),
  name,
  beforeEach: forgetSplit,
  play,
  ...extra,
})
const oneRow = (a: Element, b: Element) => Math.abs(a.getBoundingClientRect().top + a.getBoundingClientRect().height / 2 - b.getBoundingClientRect().top - b.getBoundingClientRect().height / 2) < 4
const opened = async (title: string, mode = 'split', canvasElement?: HTMLElement) => {
  const p = within(await pane())
  await waitFor(() => expect(p.getByRole('tab', { name: new RegExp(title) })).toHaveAttribute('aria-selected', 'true'))
  if (canvasElement) await waitFor(() => expect(splitMode(canvasElement)).toBe(mode))
  return p
}

const LAND_MEMO: readonly [Block['type'], string][] = [
  ['p', 'The land can transfer with the shares. The certificate runs to 2046 (section 2), and the lease allows the transfer (clause 7.2).'],
  ['h', 'Findings'],
  ['li', 'Certificate, section 2: industrial land, for use until 2046.'],
  ['li', 'Lease, clause 7.2: the land stays with the factory when its shares are sold.'],
  ['li', 'Share purchase agreement, clause 4.1: the seller confirms both points.'],
  ['h', 'Risks'],
  ['li', 'Without the 2024 receipt, unpaid land rent could pass to the buyer.'],
  ['li', 'Without the fire safety approval, the factory may have to stop work.'],
  ['h', 'Documents we still need'],
  ['li', 'The 2024 land rent receipt'],
  ['li', 'The fire safety approval'],
  ['h', 'Sources'],
  ['p', 'The land use certificate, the lease and the share purchase agreement.'],
]
const writeLandMemo = () => update(s => {
  const body = LAND_MEMO.map(([type, text], n) => ({ id: `land-memo-${n}`, type, text }) as Block)
  const risks = LAND_MEMO.findIndex(([, text]) => text === 'Risks')
  const revisions = [{ n: 2, who: 'legan', date: 'Jan 15, 2027', body }, { n: 1, who: 'legan', date: 'Jan 15, 2027', body: body.filter((_, n) => n < risks || n > risks + 2) }]
  return { documents: s.documents.map(d => d.id === 'doc-run-1' ? { ...d, body, revision: 2, revisions, touched: Date.parse(ago(27)) } : d) }
})

export const SessionWithDocument = docStory('Session with its document', {}, async ({ canvasElement }) => {
  const c = within(canvasElement)
  const p = await opened('Land rights memo', 'split', canvasElement)
  await waitFor(() => expect(p.getByRole('tab', { name: 'Details' })).toBeVisible())
  await waitFor(() => expect(p.getByRole('textbox', { name: 'Title' })).toHaveValue('Land rights memo'))
  await expect(p.getByRole('radio', { name: 'Reading' })).toHaveAttribute('aria-checked', 'true')
  await expect(p.getByText('Version 2')).toBeVisible()
  await expect(p.getByText('Risks')).toBeVisible()
  await expect(await c.findByRole('article', { name: /^Land rights memo.*Created.*Version 1/ })).toBeVisible()
  await expect(c.getByRole('article', { name: /^Land rights memo.*Updated.*Version 2/ })).toHaveAttribute('aria-current', 'true')
  await expect(c.getByRole('article', { name: /^Land rights memo.*Created.*Version 1/ })).not.toHaveAttribute('aria-current')
  await expect(p.queryByRole('button', { name: /^(Agent|Ask Legan)$/ })).toBeNull()
  await userEvent.click(p.getByRole('button', { name: 'Close pane' }))
  await waitFor(() => expect(splitMode(canvasElement)).toBe('single'))
  await expect(getRoute().query).toEqual({})
  await openFromCard(canvasElement, 'Land rights memo')
  await waitFor(() => expect(getRoute().query).toEqual({ pane: 'doc-run-1' }))
  await expect(getRoute().path).toBe('/work/story-theme')
}, { query: '?pane=doc-run-1', prepare: writeLandMemo })

const restoreOne = (by = getState().session.me) => update(s => ({
  documentVersions: [...s.documentVersions!, fixture<DocumentVersion>({ document: 'doc-run-1', kind: 'document', by, applied: true, title: 'Land rights memo', bytes: 1200, id: 'ver_doc-run-1_3', n: 3, reason: 'restore', restoredFrom: 1, run: null, rev: 3, at: ago(5) })],
}))

export const SessionCardAfterRestore = docStory('Session card says a restore replaced its change', {}, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await expect(await c.findByRole('article', { name: /^Land rights memo.*Updated.*Version 2/ })).toBeVisible()
  restoreOne()
  const card = await c.findByRole('article', { name: /^Land rights memo.*Replaced.*You restored version 1/ })
  await expect(card).not.toHaveTextContent(/Updated|change/)
  await expect(c.getByRole('article', { name: /^Land rights memo.*Created.*Version 1/ })).toBeVisible()
  update(s => ({ documentVersions: [...s.documentVersions!, { ...s.documentVersions!.at(-1)!, id: 'ver_doc-run-1_4', n: 4, restoredFrom: 2 }] }))
  await expect(await c.findByRole('article', { name: /^Land rights memo.*Updated.*Version 2/ })).toBeVisible()
})

const menuItems = async () => (await screen.findAllByRole('menuitem')).map(item => item.textContent)

export const SessionResultActions = docStory('Session result shows the document and deck first, with Open, Export and Ask again', { docs: ['doc-run-1', 'deck-run-1'] }, async ({ canvasElement }) => {
  const c = within(canvasElement)
  const document = await c.findByRole('article', { name: /^Land rights memo.*Updated.*Version 2/ })
  await expect(document.querySelector('.ses-doc-text')).toBeVisible()
  await expect(within(document).getByRole('button', { name: 'Ask again' })).toBeVisible()
  await userEvent.click(within(document).getByRole('button', { name: 'Export Land rights memo' }))
  await expect((await menuItems()).join(' ')).toMatch(/Word.*PDF/)
  await userEvent.keyboard('{Escape}')
  const deck = c.getByRole('article', { name: /^Land review deck/ })
  await expect(within(deck).getByRole('img', { name: /^First slide: / })).toBeVisible()
  await expect(within(deck).queryByRole('button', { name: 'Ask again' })).toBeNull()
  await expect(within(deck).getByRole('button', { name: 'Open Land review deck' })).toBeVisible()
  const older = c.getByRole('article', { name: /^Land rights memo.*Created.*Version 1/ })
  await expect(older.querySelector('.ses-doc-page')).toBeNull()
  await expect(within(older).getAllByRole('button').map(button => button.textContent)).toEqual(['Open'])
})

export const SessionResultChangedElsewhere = docStory('Session result stops showing today’s text once a newer run replaces it', {}, async ({ canvasElement }) => {
  const c = within(canvasElement)
  const card = await c.findByRole('article', { name: /^Land rights memo.*Updated.*Version 2/ })
  await expect(card.querySelector('.ses-doc-page')).toBeVisible()
  update(s => ({ documentVersions: [...s.documentVersions!, { ...s.documentVersions!.at(-1)!, id: 'ver_doc-run-1_3', n: 3, run: 'another-run' }] }))
  await waitFor(() => expect(card.querySelector('.ses-doc-page')).toBeNull())
  await expect(within(card).getAllByRole('button').map(button => button.textContent)).toEqual(['Open', 'Ask again'])
  restoreOne()
  const first = c.getByRole('article', { name: /^Land rights memo.*Created.*Version 1/ })
  await waitFor(() => expect(first.querySelector('.ses-doc-page')).toBeVisible())
})

export const SessionResultAccessRemoved = docStory('Session result goes away once the person can’t open the document', {}, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await expect(await c.findByRole('article', { name: /^Land rights memo.*Updated.*Version 2/ })).toBeVisible()
  update(s => ({ documents: s.documents.map((d): Doc => (d.id === 'doc-run-1' ? { ...d, owner: someoneElse()!.id, access: [], visibility: 'Only you' } : d)) }))
  await waitFor(() => expect(c.queryByRole('article', { name: /^Land rights memo/ })).toBeNull())
  await expect(canvasElement.querySelector('.ses-doc-page')).toBeNull()
})

export const SessionResultAskAgainRefused: Story = {
  ...page('/work', { setup: () => docSession() }),
  name: 'Session result says why Ask again was refused',
  beforeEach: () => {
    forgetSplit()
    scriptRuns(hosted({ rerun: () => Promise.reject(new Error('This computer can’t take work right now.')) }))
    return () => scriptRuns(null)
  },
  play: async ({ canvasElement }) => {
    const card = await within(canvasElement).findByRole('article', { name: /^Land rights memo.*Updated.*Version 2/ })
    await userEvent.click(within(card).getByRole('button', { name: 'Ask again' }))
    await waitFor(() => expect(within(card).getByRole('alert')).toHaveTextContent('This computer can’t take work right now.'))
  },
}

export const SessionResultFillsFields: Story = {
  ...page('/work', { setup: () => { addCongVan({ missing: true }); return docSession({ docs: ['cong-van-gia-han'] }) } }),
  name: 'Session result opens the empty required field when Word needs it',
  beforeEach: forgetSplit,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: /^Export / }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Download as Word' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Some required fields are empty' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Fill in fields' }))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Number' })).toHaveFocus(), { timeout: 6000 })
    for (const name of ['Number', 'To']) await expect(c.getByRole('textbox', { name }), `${name} is marked as empty`).toHaveAttribute('aria-invalid', 'true')
    await expect(c.getByRole('textbox', { name: 'Number' })).toHaveFocus()
  },
}

const someoneElse = () => getState().people.find(p => p.id !== getState().session.me)

export const SessionCardAfterRestoreBySomeoneElse: Story = {
  ...page('/work', { setup: () => { const to = docSession(); restoreOne(someoneElse()!.id); return to } }),
  name: 'Session card names who restored over its change',
  beforeEach: forgetSplit,
  play: async ({ canvasElement }) => {
    const card = await within(canvasElement).findByRole('article', { name: new RegExp('^Land rights memo.*Replaced.*' + someoneElse()!.name + ' restored version 1') })
    await expect(card).not.toHaveTextContent(/Updated/)
  },
}

const LIVE_ACCOUNT = 'acct_01JFQ7Z8K3M2N4P5R6S7T8V9W0'

export const SessionCardAfterRestoreByAccount: Story = {
  ...page('/work', { setup: () => { const to = docSession(); restoreOne(LIVE_ACCOUNT); return to } }),
  name: 'Session card says you restored, from the account id the server records',
  beforeEach: forgetSplit,
  play: async ({ canvasElement }) => {
    const card = await within(canvasElement).findByRole('article', { name: /^Land rights memo.*Replaced.*You restored version 1/ })
    await expect(card).not.toHaveTextContent(/former member/i)
  },
}

export const SessionCardAfterMemberRestore: Story = {
  ...page('/work', { setup: () => {
    const writer = { ...someoneElse()!, id: LIVE_ACCOUNT }
    update(s => ({
      workspace: { ...s.workspace, isShared: true },
      session: { ...s.session, me: 'acct_reader' },
      people: [{ ...s.people.find(p => p.id === s.session.me)!, id: 'acct_reader' }, writer],
    }))
    const to = docSession()
    restoreOne(writer.id)
    return to
  } }),
  name: 'Session card names the workspace member who restored a version',
  beforeEach: forgetSplit,
  play: async ({ canvasElement }) => {
    const card = await within(canvasElement).findByRole('article', { name: /^Land rights memo.*Replaced/ })
    await expect(card).toHaveTextContent(someoneElse()!.name + ' restored version 1')
  },
}

export const SessionCardAfterRestoreByFormerMember: Story = {
  ...page('/work', { setup: () => { const to = docSession(); restoreOne('gone-member'); return to } }),
  name: 'Session card names a former member only for someone who left',
  beforeEach: forgetSplit,
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('article', { name: /^Land rights memo.*Replaced.*A former member restored version 1/ })).toBeVisible()
  },
}

export const SessionCardsInTheirRun = docStory('Session cards stay in their run and span the column', { docs: ['doc-run-1', 'deck-run-1'] }, async ({ canvasElement }) => {
  const c = within(canvasElement)
  const updated = await c.findByRole('article', { name: /^Land rights memo.*Updated.*Version 2/ })
  const second = updated.closest<HTMLElement>('.ses-seg')!
  await expect(second).toHaveTextContent('Add a short Risks section')
  const answer = within(second).getByText(/^The memo has a/).closest<HTMLElement>('.ses-response')!
  await expect(updated.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  const deck = c.getByRole('article', { name: /^Land review deck/ })
  for (const [card, kind] of [[updated, 'Document'], [deck, 'Deck']] as const) {
    const line = card.querySelector<HTMLElement>('.ses-doc-line')!
    await expect(line.firstElementChild).toHaveTextContent(kind)
    const marks = [...line.children].map(part => getComputedStyle(part, '::before'))
    await expect(marks[0]!.content).toBe('none')
    for (const mark of marks.slice(1)) await expect([mark.width, mark.content]).toEqual(['1px', '""'])
    const column = card.closest<HTMLElement>('.ses-work')!.getBoundingClientRect().width
    await expect(Math.abs(card.getBoundingClientRect().width - column)).toBeLessThan(1)
  }
})

const textLines = (part: Element) => {
  const range = part.ownerDocument.createRange()
  range.selectNodeContents(part.firstChild!)
  return [...range.getClientRects()].filter(rect => rect.width > 0)
}

export const SessionCardReplacedAt320: Story = {
  ...inFrame('pages--session-card-after-restore-by-former-member', 320, 'Session card replaced by a restore at 320px'),
  name: 'Session card at 320px, a wrapped meta line starts no line with a separator',
  play: async ({ canvasElement }) => {
    const id = 'pages--session-card-after-restore-by-former-member'
    const { doc }: { doc: Document } = await frameReady(canvasElement, id, (found: Document) => [...found.querySelectorAll<HTMLElement>('.ses-doc-line')].some(line => line.textContent.includes('Replaced')))
    const line = [...doc.querySelectorAll<HTMLElement>('.ses-doc-line')].find(x => x.textContent.includes('Replaced'))!
    const card = line.closest<HTMLElement>('.ses-doc')!
    const parts = [...line.children]
    await expect(line.textContent).toBe('DocumentReplacedA former member restored version 1')
    const starts = new Map()
    for (const part of parts) {
      for (const rect of textLines(part)) {
        const top = Math.round(rect.top)
        if (!starts.has(top) || rect.left < starts.get(top).left) starts.set(top, { left: rect.left, text: part.textContent })
      }
    }
    await expect(starts.size, 'the meta line wraps at 320').toBeGreaterThan(1)
    const start = textLines(card.querySelector<HTMLElement>('.ses-doc-title')!)[0]!.left
    for (const [top, first] of starts) {
      await expect(Math.abs(first.left - start), `the line at ${top} in "${first.text}" starts level with the title, with no separator before it`).toBeLessThanOrEqual(1)
    }
  },
}

const WHOLE_TITLE = 'Biên bản cuộc họp đánh giá tiến độ mở quầy bên sông, KẾ HOẠCH SỬA CHỮA VÀ BẢO TRÌ, every supplier price, the cup count per day, the opening hours of each season and the plan for the second site, with riverside_kiosk_supplier_prices_and_opening_hours_for_every_season_final_version attached for the whole team to read before Friday'
const wholeTitle = async (card: HTMLElement) => {
  const title = card.querySelector<HTMLElement>('.ses-doc-title')!
  await expect(title.textContent).toBe(WHOLE_TITLE)
  const box = title.getBoundingClientRect()
  const lines = textLines(title)
  await expect(new Set(lines.map(line => Math.round(line.top))).size, 'the title takes more than two lines').toBeGreaterThan(2)
  for (const line of lines) {
    await expect(line.bottom, 'every line of the title shows').toBeLessThanOrEqual(box.bottom + 1)
    await expect(line.right, 'every line of the title ends inside it').toBeLessThanOrEqual(box.right + 1)
  }
  await expect(box.bottom, 'the title ends above the line under it').toBeLessThanOrEqual(card.querySelector<HTMLElement>('.ses-doc-line')!.getBoundingClientRect().top)
  await expect(card.scrollWidth, 'nothing in the card is wider than the card').toBeLessThanOrEqual(card.clientWidth)
}

export const SessionCardLongTitle = docStory('Session card shows a very long title whole', { docs: ['doc-run-long'], long: WHOLE_TITLE }, async ({ canvasElement }) => {
  await wholeTitle(await within(canvasElement).findByRole('article', { name: /^Biên bản cuộc họp.*Version 1/ }))
})

export const SessionCardLongTitleAt390: Story = {
  ...inFrame('pages--session-card-long-title', 390, 'Session card with a very long title at 390px'),
  name: 'Session card at 390px shows a very long title whole',
  play: async ({ canvasElement }) => {
    const { doc }: { doc: Document } = await frameReady(canvasElement, 'pages--session-card-long-title', (found: Document) => found.querySelector('.ses-doc.is-result .ses-doc-title'))
    await wholeTitle(doc.querySelector<HTMLElement>('.ses-doc.is-result')!)
  },
}

function savingSession(computer: ComputerStatus | null = null) {
  addServerDocuments()
  const to = codeSession({ runs: 2, computer })
  update(s => ({ agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? { ...x, runs: x.runs.map((r): Run => r.id === 'run-story-2' ? { ...r, saving: true } : r) } : x) }))
  return to
}

const saved = ({ document = true } = {}) => update(s => ({
  ...(document && { documentVersions: [fixture<DocumentVersion>({ id: 'ver_doc-run-1_1', document: 'doc-run-1', kind: 'document', by: 'legan', applied: true, title: 'Land rights memo', bytes: 1200, restoredFrom: null, n: 1, reason: 'agent', run: 'run-story-2', rev: 1, at: ago(27) })] }),
  agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? {
    ...x,
    ...(document && { document: 'doc-run-1', documents: ['doc-run-1'] }),
    runs: x.runs.map((r): Run => r.id === 'run-story-2' ? { ...r, saving: false } as Omit<Run, 'saving'> as Run : r),
  } : x),
}))

const savingSlot = async (canvasElement: HTMLElement) => {
  await waitFor(() => expect(canvasElement.querySelector<HTMLElement>('.ses-doc.is-saving')).not.toBeNull())
  return canvasElement.querySelector<HTMLElement>('.ses-doc.is-saving')!
}
const savingGone = (canvasElement: HTMLElement) => expect(canvasElement.querySelector<HTMLElement>('.ses-doc.is-saving')).toBeNull()
const threadStatus = (canvasElement: HTMLElement) => thread(canvasElement).querySelector<HTMLElement>('.ses-thread > [role="status"]')

const savingStory = (name: string, play: Play): Story => ({
  ...page('/work', { setup: () => savingSession() + '?pane=details' }),
  name,
  beforeEach: forgetSplit,
  play,
})

export const SessionResultSaving = savingStory('Session result saving', async ({ canvasElement }) => {
  const slot = await savingSlot(canvasElement)
  const seg = slot.closest<HTMLElement>('.ses-seg')!
  await expect(seg).toHaveTextContent('Add a short Risks section')
  const answer = within(seg).getByText(/^The memo has a/).closest<HTMLElement>('.ses-response')!
  await expect(slot.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  await expect(slot.querySelector<HTMLElement>('.ses-doc-icon svg')).not.toBeNull()
  await expect(slot.closest<HTMLElement>('button')).toBeNull()
  await expect(within(slot).queryByRole('progressbar')).toBeNull()
  await expect(slot).not.toHaveTextContent(/%/)
  await expect(canvasElement.querySelectorAll<HTMLElement>('.ses-doc')).toHaveLength(1)
})

export const SessionResultSavedInPlace = savingStory('Session result saved in place', async ({ canvasElement }) => {
  const slot = await savingSlot(canvasElement)
  const seg = slot.closest<HTMLElement>('.ses-seg')!
  const box = (el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    const above = el.closest<HTMLElement>('.ses-doc')!.previousElementSibling!.getBoundingClientRect()
    const column = seg.querySelector<HTMLElement>('.ses-work')!.getBoundingClientRect()
    return { top: r.top - above.bottom, left: r.left - column.left, width: r.width, height: r.height }
  }
  const was = box(slot)
  const pad = getComputedStyle(slot).padding
  const icon = box(slot.querySelector<HTMLElement>('.ses-doc-icon')!)
  saved()
  const card = await within(seg).findByRole('article', { name: /^Land rights memo/ })
  await savingGone(canvasElement)
  await expect(card.closest<HTMLElement>('.ses-seg')!).toBe(seg)
  const now = box(card)
  for (const key of ['top', 'left', 'width', 'height'] as const) await expect([key, Math.abs(now[key] - was[key]) < 1 || `${was[key]} to ${now[key]}`]).toEqual([key, true])
  await expect(getComputedStyle(card).padding).toBe(pad)
  const placed = box(card.querySelector<HTMLElement>('.ses-doc-icon')!)
  for (const key of ['top', 'left', 'width', 'height'] as const) await expect([key, Math.abs(placed[key] - icon[key]) < 1 || `${icon[key]} to ${placed[key]}`]).toEqual([key, true])
})

export const SessionResultSavingEnds = savingStory('Session result saving ends with no document', async ({ canvasElement }) => {
  const seg = (await savingSlot(canvasElement)).closest<HTMLElement>('.ses-seg')!
  saved({ document: false })
  await waitFor(() => savingGone(canvasElement))
  await expect(canvasElement.querySelectorAll<HTMLElement>('.ses-doc')).toHaveLength(0)
  await expect(within(seg).getByText(/^The memo has a/)).toBeVisible()
})

export const SessionResultSavingComputerOffline: Story = {
  ...page('/work', { setup: () => savingSession('offline') + '?pane=details' }),
  name: 'Session result saving, its computer offline',
  beforeEach: forgetSplit,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const slot = await savingSlot(canvasElement)
    await expect(slot).toBeVisible()
    await expect(within(await sidebarRow(c, 'Check the 248 active')).getByText(CHECKING_ROW)).toBeVisible()
    await expect(within(thread(canvasElement)).queryByText(/Checking on/)).toBeNull()
    await expect(c.queryByRole('button', { name: 'Stop responding' })).toBeNull()
    const row = await sidebarRow(c, 'Draft the land rights memo')
    await expect(row).not.toHaveClass('is-waiting')
    await expect(row).not.toHaveTextContent(CHECKING_ROW)
  },
}

export const SessionResultSavingSays = savingStory('Session result saving says what it saves', async ({ canvasElement }) => {
  const slot = await savingSlot(canvasElement)
  await expect(slot.querySelector<HTMLElement>('.ses-doc-title')).toHaveTextContent(/^Saving the result…$/)
  await expect(threadStatus(canvasElement)).toHaveTextContent(/^Saving the result…$/)
  await expect(threadStatus(canvasElement)).toHaveClass('sr-only')
})

export const SessionResultSavingWaitsForComputer: Story = {
  ...page('/work', { setup: () => savingSession('offline') + '?pane=details' }),
  name: 'Session result saving says it waits for its computer',
  beforeEach: forgetSplit,
  play: async ({ canvasElement }) => {
    const slot = await savingSlot(canvasElement)
    await expect(slot.querySelector<HTMLElement>('.ses-doc-title')).toHaveTextContent(/^Waiting for Bàn làm việc to come back…$/)
    await expect(threadStatus(canvasElement)).toHaveTextContent(/^Waiting for Bàn làm việc to come back…$/)
  },
}

export const SessionResultSavedAnnounced = savingStory('Session result saving and saved are both announced, once', async ({ canvasElement }) => {
  await savingSlot(canvasElement)
  const status = threadStatus(canvasElement)
  await expect(status).toHaveTextContent('Saving the result…')
  saved()
  const card = await within(thread(canvasElement)).findByRole('article', { name: /^Land rights memo/ })
  await waitFor(() => expect(status).toHaveTextContent(/^Land rights memo saved$/))
  await expect(threadStatus(canvasElement)).toBe(status)
  await expect(card.closest<HTMLElement>('[role="status"], [aria-live]')).toBeNull()
  const live = [...thread(canvasElement).querySelectorAll<HTMLElement>('[role="status"], [aria-live]')].filter(el => el.textContent.includes('Land rights memo'))
  await expect(live).toEqual([status])
})

function claimStory(queued: Partial<AgentRun> = {}) {
  update(s => ({
    computers: [fixture<Computer>({ id: START.machine, name: START.computer, status: 'online', agents: [fixture<Computer['agents'][number]>({ id: 'claude', version: '2.1.347', model: 'sonnet' })] })],
    agentRuns: [fixture<AgentRun>({ id: START.run, session: START.id, state: 'queued', agent: 'claude', requestedMachine: null, machine: null, events: 0, ...queued })],
    agentSessions: [emptyRecord(s), ...s.agentSessions],
  }))
  update(s => filledRecord(s, 'queued'))
  return '/work/' + START.id
}

const setClaim = (unconfirmed: boolean) => update(s => ({
  agentRuns: s.agentRuns!.map((r): AgentRun => (r.id === START.run ? { ...r, state: 'running', machine: START.machine, queuedCause: null, queuedReason: null, unconfirmed: unconfirmed || undefined } : r)),
  agentSessions: s.agentSessions.map((x): Session => (x.id === START.id ? { ...x, runs: x.runs.map((r): Run => ({ ...r, state: 'running', claimedAt: ago(0) })) } : x)),
}))

function hearThread(canvasElement: HTMLElement) {
  const root = thread(canvasElement).querySelector<HTMLElement>('.ses-thread')!
  const line = () => root.querySelector<HTMLElement>('.ses-status, .ses-waiting')?.textContent ?? ''
  const heard = [line()]
  const look = () => { if (line() !== heard.at(-1)) heard.push(line()) }
  const watch = new MutationObserver(look)
  watch.observe(root, { childList: true, subtree: true, characterData: true })
  return { heard, line, stop: () => watch.disconnect() }
}

const quickClaim = (name: string, queued: Partial<AgentRun>, before: RegExp): Story => ({
  ...page('/work', { setup: () => claimStory(queued) }),
  name,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText(START.ask, { selector: '.as-bubble' })
    const { heard, line, stop } = hearThread(canvasElement)
    await waitFor(() => expect(line()).toMatch(before))
    setClaim(true)
    await new Promise(ok => setTimeout(ok, 300))
    setClaim(false)
    await waitFor(() => expect(line()).toBe('Working…'))
    await new Promise(ok => setTimeout(ok, 1200))
    stop()
    await expect(heard).toHaveLength(2)
    await expect(heard[0]).toMatch(before)
    await expect(heard[1]).toBe('Working…')
  },
})

export const SessionClaimedQuickly = quickClaim('Session claimed and confirmed at once goes straight to working', {}, /^Sent$/)
export const SessionClaimedQuicklyAfterWaiting = quickClaim('Session that waited for a computer goes straight to working', { queuedCause: 'all_offline', queuedReason: REASON.all_offline }, /^Waiting for a computer to come online/)

export const SessionSentStill: Story = {
  ...page('/work', { setup: () => claimStory({ requestedMachine: START.machine }) }),
  name: 'Session sent to a chosen computer, still',
}

export const SessionSentStillDark: Story = { ...SessionSentStill, name: 'Session sent to a chosen computer, still, dark', globals: { theme: 'dark' } }

export const SessionClaimedUnconfirmed: Story = {
  ...page('/work', { setup: () => claimStory() }),
  name: 'Session its computer hasn’t confirmed says it was sent, then works',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByText(START.ask, { selector: '.as-bubble' })
    const row = await sidebarRow(c, 'Count the weekly stock')
    const { heard, line, stop } = hearThread(canvasElement)
    setClaim(true)
    await new Promise(ok => setTimeout(ok, 1200))
    await expect(line()).toBe('Sent')
    await expect(row).toHaveTextContent('Starting…')
    await expect(row).not.toHaveTextContent('Working…')
    setClaim(false)
    await waitFor(() => expect(line()).toBe('Working…'))
    await waitFor(() => expect(row).toHaveTextContent('Working…'))
    stop()
    await expect(heard).toEqual(['Sent', 'Working…'])
  },
}

export const SessionStillHeld: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, waiting: 'still_held' }) }),
  name: 'Session its computer still holds says why it waits and what to do',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const note = (await within(thread(canvasElement)).findByText(REASON.still_held)).closest<HTMLElement>('.ses-waiting')!
    await expect(note).toHaveTextContent('Waiting to start')
    await expect(await sidebarRow(c, 'Draft the land rights memo')).toHaveTextContent('Waiting to start')
    await expect(c.getByRole('button', { name: 'Stop responding' })).toBeEnabled()
  },
}

const setRun = (changes: Partial<Run>) => update(s => ({
  agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? { ...x, runs: x.runs.map((r): Run => r.id === 'run-story-2' ? { ...r, ...changes } : r) } : x),
}))

export const SessionEndHeardBeforeSaved: Story = {
  ...page('/work', { setup: () => { const to = savingSession(); setRun({ state: 'running', saving: undefined }); return to + '?pane=details' } }),
  name: 'Session end is heard in full before its result is saved',
  beforeEach: forgetSplit,
  play: async ({ canvasElement }) => {
    const status = await waitFor(() => threadStatus(canvasElement)!)
    await waitFor(() => expect(runStatus(within(thread(canvasElement)))).toBeVisible())
    const said: { text: string; at: number }[] = []
    const listen = new MutationObserver(() => said.push({ text: status.textContent, at: performance.now() }))
    listen.observe(status, { childList: true, subtree: true, characterData: true })
    setRun({ state: 'done', endedAt: ago(0), saving: true })
    await waitFor(() => expect(status).toHaveTextContent(/^Legan finished\. Saving the result…$/))
    saved()
    await within(thread(canvasElement)).findByRole('article', { name: /^Land rights memo/ })
    await waitFor(() => expect(status).toHaveTextContent(/^Land rights memo saved$/), { timeout: 6000 })
    listen.disconnect()
    await expect(said.map(x => x.text)).toEqual(['Legan finished. Saving the result…', 'Land rights memo saved'])
    await expect(said[1]!.at - said[0]!.at).toBeGreaterThan(2500)
  },
}

export const SessionEndInTwoThreads: Story = {
  ...page('/work', {
    setup: () => {
      const to = codeSession({ runs: 2, live: true, issue: 'ADV-84' })
      update({ agentPanel: { key: 'panel-two-threads', path: to, session: 'story-theme', issue: 'ADV-84' } })
      return to
    },
  }),
  name: 'Session end is announced once with the same session open in two threads',
  play: async ({ canvasElement }) => {
    const lines = () => [...canvasElement.querySelectorAll<HTMLElement>('.ses-thread > [role="status"]')].map(el => el.textContent)
    await waitFor(() => expect(lines()).toEqual(['', '']))
    setRun({ state: 'done', endedAt: ago(0) })
    await waitFor(() => expect(lines().filter(Boolean)).toEqual(['Legan finished.']))
  },
}

const NOT_SAVED = 'The result wasn’t saved as a document.'

function notKeptSession() {
  const to = savingSession()
  update(s => ({ agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? { ...x, runs: x.runs.map((r): Run => r.id === 'run-story-2' ? { ...r, saving: false, notKept: true } as Omit<Run, 'saving'> as Run : r) } : x) }))
  return to
}

const notKeptStory = (name: string, play: Play): Story => ({
  ...page('/work', { setup: () => notKeptSession() + '?pane=details' }),
  name,
  beforeEach: forgetSplit,
  play,
})

const notKeptSlot = async (canvasElement: HTMLElement) => {
  await waitFor(() => expect(canvasElement.querySelector<HTMLElement>('.ses-doc.is-not-kept')).not.toBeNull())
  return canvasElement.querySelector<HTMLElement>('.ses-doc.is-not-kept')!
}

export const SessionResultNotSaved = notKeptStory('Session result not saved', async ({ canvasElement }) => {
  const slot = await notKeptSlot(canvasElement)
  await expect(slot.querySelector<HTMLElement>('.ses-doc-title')).toHaveTextContent(NOT_SAVED)
  await expect(slot.closest<HTMLElement>('button')).toBeNull()
  await expect(within(slot).queryByRole('button')).toBeNull()
  await expect(slot.closest<HTMLElement>('.ses-seg')!).toHaveTextContent('Add a short Risks section')
  await expect(threadStatus(canvasElement)).toHaveTextContent(NOT_SAVED)
  await expect(slot.closest<HTMLElement>('[role="status"], [aria-live]')).toBeNull()
  await savingGone(canvasElement)
  await expect(slot.querySelector<HTMLElement>('.ses-doc-icon')).toBeNull()
  const look = getComputedStyle(slot)
  await expect([look.boxShadow, look.backgroundColor]).toEqual(['none', 'rgba(0, 0, 0, 0)'])
  const title = slot.querySelector<HTMLElement>('.ses-doc-title')!
  const answer = within(slot.closest<HTMLElement>('.ses-seg')!).getByText(/^The memo has a/)
  await expect(Math.abs(title.getBoundingClientRect().left - answer.getBoundingClientRect().left)).toBeLessThanOrEqual(1)
  const worked = getComputedStyle(slot.closest<HTMLElement>('.ses-seg')!.querySelector<HTMLElement>('.as-worked .as-fold-head')!)
  const type = getComputedStyle(title)
  await expect([type.fontSize, type.fontWeight, type.color]).toEqual([worked.fontSize, worked.fontWeight, worked.color])
  const line = title.getBoundingClientRect()
  const box = slot.getBoundingClientRect()
  await expect(Math.abs((line.top - box.top) - (box.bottom - line.bottom))).toBeLessThanOrEqual(1)
})

const WHY_FILE = 'BienBanNghiemThuThangMayToaNhaPhiaBacHarborPointBanCuoiCungDaKyVaDongDauGuiKhachHang20261224v12.json'
const WHY_TITLE = 'Công văn đề nghị Sở Kế hoạch và Đầu tư gia hạn giấy chứng nhận đăng ký doanh nghiệp'

const sayNotApplied = () => update(s => ({ agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? { ...x, activities: [...x.activities, {
  id: 'run-story-2-document', runId: 'run-story-2', at: ago(26), type: 'response', about: 'result', attach: [{ fileId: 'file_why', name: WHY_FILE }],
  body: `Legan’s changes to “${WHY_TITLE}” were not applied, because deck.json has a problem:\n- slide 3: columns must hold exactly two columns, not 0\nAsk Legan to fix deck.json, or make the change yourself. The file is attached.`,
}] } : x) }))

export const SessionResultNotApplied: Story = {
  ...page('/work', {
    setup: () => {
      const to = codeSession({ runs: 2 })
      sayNotApplied()
      return to
    },
  }),
  name: 'Session says why a result was not applied, with its file',
}

export const SessionResultNotAppliedAt390: Story = {
  ...inFrame('pages--session-result-not-applied', 390, 'Session says why a result was not applied at 390px'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--session-result-not-applied', (found: Document) => !!found.querySelector('.ses-response .ses-file-list a'))
    const chips = doc.querySelectorAll<HTMLAnchorElement>('.ses-response .ses-file-list a')
    await expect(chips).toHaveLength(1)
    const chip = chips[0]!
    await expect(chip).toHaveTextContent(WHY_FILE)
    await expect(chip.getAttribute('href')).toMatch(/\/files\/file_why$/)
    const why = chip.closest<HTMLElement>('.ses-response')!
    await expect(why).toHaveTextContent(WHY_TITLE)
    await expect(why.previousElementSibling).toHaveTextContent('The memo has a Risks section now')
    await expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(why.getBoundingClientRect().right + 1)
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
  },
}

const LATE_WHY = { id: 'run-story-2-document', runId: 'run-story-2', type: 'response', about: 'result', body: 'Legan’s changes to “Land rights memo” were not applied, because deck.json has a problem:\n- slide 3: columns must hold exactly two columns, not 0\nAsk Legan to fix deck.json, or make the change yourself.' } as const
const LATE_WHY_HEARD = 'Legan’s changes to “Land rights memo” were not applied, because deck.json has a problem: slide 3: columns must hold exactly two columns, not 0 Ask Legan to fix deck.json, or make the change yourself.'

export const SessionReasonHeard: Story = {
  ...page('/work', { setup: () => { const to = savingSession(); setRun({ state: 'running', saving: undefined }); return to + '?pane=details' } }),
  name: 'Session says aloud, once, a reason that arrives while the chat is open',
  beforeEach: forgetSplit,
  play: async ({ canvasElement }) => {
    const status = await waitFor(() => threadStatus(canvasElement)!)
    await waitFor(() => expect(runStatus(within(thread(canvasElement)))).toBeVisible())
    const said: string[] = []
    const listen = new MutationObserver(() => said.push(status.textContent))
    listen.observe(status, { childList: true, subtree: true, characterData: true })
    setRun({ state: 'done', endedAt: ago(0), saving: true })
    await waitFor(() => expect(status).toHaveTextContent(/^Legan finished\. Saving the result…$/))
    const arrives = () => {
      setRun({ saving: undefined })
      update(s => ({ agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? { ...x, activities: [...x.activities.filter(a => a.id !== LATE_WHY.id), { ...LATE_WHY, at: ago(0) }] } : x) }))
    }
    arrives()
    const shown = (await within(thread(canvasElement)).findByText(/were not applied, because deck\.json/, { selector: '.ses-response *' })).closest<HTMLElement>('.ses-response')!
    await expect(shown.closest<HTMLElement>('[role="status"], [aria-live]')).toBeNull()
    await waitFor(() => expect(status).toHaveTextContent(LATE_WHY_HEARD), { timeout: 6000 })
    arrives()
    await new Promise(ok => setTimeout(ok, 500))
    listen.disconnect()
    await expect(said).toEqual(['Legan finished. Saving the result…', LATE_WHY_HEARD])
    await expect(threadStatus(canvasElement)).toBe(status)
    await expect(canvasElement.querySelectorAll('.ses-thread > [role="status"]')).toHaveLength(1)
  },
}

const openedSession = (canvasElement: HTMLElement) => waitFor(() => {
  const column = canvasElement.querySelector('.as-ses-col')
  expect(column?.querySelector('.ses-files')).toBeTruthy()
  return column!
})

export const SessionReasonArrives: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2 }) }),
  name: 'Session’s reason slides in once, and nothing moves when the session is opened again',
  beforeEach: holdFolder('Land rights memo.md'),
  play: async ({ canvasElement }) => {
    const column = await openedSession(canvasElement)
    await settled(column, { subtree: true })
    const reasonIn = (root: Element) => root.querySelector('.ses-response:has(.ses-file-list)')
    const watch = watchEntrances(column)
    sayNotApplied()
    await waitFor(() => expect(watch.entered).toHaveLength(1))
    await new Promise(ok => setTimeout(ok, 250))
    watch.stop()
    await expect(watch.entered).toEqual([reasonIn(column)])
    navigate('/inbox')
    await waitFor(() => expect(column.isConnected).toBe(false))
    navigate('/work/story-theme')
    const again = await openedSession(canvasElement)
    await expect(reasonIn(again)).toHaveTextContent(WHY_TITLE)
    await expectNoEntranceOnLoad(again)
  },
}

export const SessionResultSavedLate = notKeptStory('Session result saved late takes the not-saved line’s place', async ({ canvasElement }) => {
  const slot = await notKeptSlot(canvasElement)
  const seg = slot.closest<HTMLElement>('.ses-seg')!
  const status = threadStatus(canvasElement)
  const box = (el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    const above = el.closest<HTMLElement>('.ses-doc')!.previousElementSibling!.getBoundingClientRect()
    return { top: r.top - above.bottom, left: r.left, width: r.width, height: r.height }
  }
  const was = box(slot)
  update(s => ({ agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? { ...x, runs: x.runs.map((r): Run => r.id === 'run-story-2' ? { ...r, notKept: undefined } : r) } : x) }))
  saved()
  const card = await within(seg).findByRole('article', { name: /^Land rights memo/ })
  await expect(canvasElement.querySelector<HTMLElement>('.ses-doc.is-not-kept')).toBeNull()
  await expect(seg).not.toHaveTextContent(NOT_SAVED)
  const now = box(card)
  for (const key of ['top', 'left', 'width'] as const) await expect([key, Math.abs(now[key] - was[key]) < 1 || `${was[key]} to ${now[key]}`]).toEqual([key, true])
  await waitFor(() => expect(status).toHaveTextContent(/^Land rights memo saved$/))
  await expect(threadStatus(canvasElement)).toBe(status)
})

export const SessionResultSavingNotNotSaved = savingStory('Session result saving shows the waiting copy, not the not-saved line', async ({ canvasElement }) => {
  const slot = await savingSlot(canvasElement)
  await expect(slot.querySelector<HTMLElement>('.ses-doc-title')).toHaveTextContent(/^Saving the result…$/)
  await expect(slot.querySelector<HTMLElement>('.ses-doc-icon svg')).not.toBeNull()
  await expect(getComputedStyle(slot).boxShadow).not.toBe('none')
  await expect(canvasElement.querySelector<HTMLElement>('.ses-doc.is-not-kept')).toBeNull()
  await expect(thread(canvasElement)).not.toHaveTextContent(NOT_SAVED)
})

const NO_DOCUMENT = 'Legan didn’t change or add a document.'

export const SessionToolWithoutDocument: Story = {
  ...page('/work', { setup: () => {
    const to = codeSession({ runs: 2 })
    update(s => ({ agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? { ...x, runs: x.runs.map((r): Run => r.id === 'run-story-2' ? { ...r, noDocument: true } : r) } : x) }))
    return to + '?pane=details'
  } }),
  name: 'Session tool job that ended without a document',
  beforeEach: forgetSplit,
  play: async ({ canvasElement }) => {
    const slot = await notKeptSlot(canvasElement)
    await expect(slot.querySelector<HTMLElement>('.ses-doc-title')).toHaveTextContent(NO_DOCUMENT)
    await expect(canvasElement.querySelectorAll('.ses-doc.is-not-kept')).toHaveLength(1)
    await expect(slot.closest<HTMLElement>('.ses-seg')!).toHaveTextContent('Add a short Risks section')
    await expect(threadStatus(canvasElement)).toHaveTextContent(NO_DOCUMENT)
    await expect(thread(canvasElement)).not.toHaveTextContent(NOT_SAVED)
    await expect(within(slot).queryByRole('button')).toBeNull()
  },
}

export const SessionPaneDetailsOnly: Story = {
  ...page('/work', { setup: () => codeSession() + '?pane=details' }),
  name: 'Session pane with no document',
  beforeEach: forgetSplit,
  play: async () => {
    const p = within(await screen.findByRole('complementary', { name: 'Chat details' }))
    await waitFor(() => expect(screen.getByRole('separator', { name: 'Resize chat details' })).toBeVisible())
    await expect(p.getAllByRole('tab')).toHaveLength(1)
    await expect(p.getByRole('tab', { name: 'Details' })).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => expect(p.getByText('Claude Code')).toBeVisible())
    await waitFor(() => expect(p.getByText('Claude Sonnet')).toBeVisible())
    await expect(p.queryByText('sonnet')).toBeNull()
    await expect(p.queryByRole('button', { name: 'Open as page' })).toBeNull()
  },
}

const detailsPane = async () => within(await screen.findByRole('complementary', { name: /^(Document pane|Chat details)$/ }))
const dayAt = (at: string) => {
  const d = new Date(at)
  const word = d.toDateString() === new Date().toDateString() ? 'today' : 'yesterday'
  return `${word} at ${new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(d)}`
}
const themeSession = () => getState().agentSessions.find(x => x.id === 'story-theme')!
const opensElsewhere = async (link: HTMLElement) => {
  const seen: boolean[] = []
  const keep = (e: MouseEvent) => { seen.push(e.defaultPrevented); e.preventDefault() }
  window.addEventListener('click', keep)
  const path = getRoute().path
  fireEvent.click(link, { metaKey: true, button: 0 })
  window.removeEventListener('click', keep)
  await expect(seen).toEqual([false])
  await expect(getRoute().path).toBe(path)
}

export const SessionDetailsFull: Story = {
  ...page('/work', {
    now: atClock(STORY_NOW),
    beforeEach: forgetSplit,
    setup: () => {
      docSession({ docs: ['doc-run-1', 'deck-run-1'], issue: 'ADV-84' })
      update(s => ({ computers: [fixture<Computer>({ id: 'm-desk', name: 'Bàn làm việc', os: 'mac', status: 'online' })], agentRuns: [fixture<AgentRun>({ id: 'run-story-2', machine: 'm-desk', state: 'done' })] }))
      return '/work/story-theme?pane=details'
    },
  }),
  name: 'Session details, everything filled',
  play: async () => {
    const p = await detailsPane()
    await waitFor(() => expect(p.getByRole('tab', { name: 'Details' })).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() => expect(p.getByText('Bàn làm việc')).toBeVisible())
    await expect(p.getByText('Claude Sonnet')).toBeVisible()
    const session = themeSession()
    await expect(p.getByText(dayAt(session.createdAt))).toBeVisible()
    await expect(p.getByText(dayAt(session.activities.at(-1)!.at))).toBeVisible()
    const item = p.getByRole('link', { name: /^Issue: ADV-84/ })
    const project = p.getByRole('link', { name: /^Project: / })
    await expect(item).toHaveAttribute('href', expect.stringMatching(/\/issue\/ADV-84$/))
    await expect(project).toHaveAttribute('href', expect.stringMatching(/\/project\/[^/]+$/))
    await opensElsewhere(item)
    await opensElsewhere(project)
    await expect(p.queryByRole('link', { name: /^Document: / })).toBeNull()
    await expect(p.getByRole('button', { name: /^Document: Land rights memo/ })).toBeVisible()
    await userEvent.click(p.getByRole('button', { name: /^Deck: Land review deck/ }))
    await waitFor(() => expect(p.getByRole('tab', { name: /Land review deck/ })).toHaveAttribute('aria-selected', 'true'))
  },
}

export const SessionDetailsFullDark: Story = { ...SessionDetailsFull, name: 'Session details, everything filled, dark', globals: { theme: 'dark' }, play: async () => { await waitFor(async () => expect((await detailsPane()).getByText('Bàn làm việc')).toBeVisible()) } }

export const SessionDetailsBare: Story = {
  ...page('/work', { now: atClock(STORY_NOW), beforeEach: forgetSplit, setup: () => codeSession() + '?pane=details' }),
  name: 'Session details, bare thread',
  play: async () => {
    const p = await detailsPane()
    const session = themeSession()
    await waitFor(() => expect(p.getByText(dayAt(session.createdAt))).toBeVisible())
    await expect(p.getByText(dayAt(session.activities.at(-1)!.at))).toBeVisible()
    await expect(p.queryByRole('button', { name: /^(Issue|Project|Document|Deck): / })).toBeNull()
    await expect(p.queryByRole('link', { name: /^(Issue|Project): / })).toBeNull()
  },
}

const kindIcon = (row: HTMLElement) => row.querySelector<HTMLElement>('.wsess-item-kind .ico')?.innerHTML ?? null

function deckAndReport() {
  addServerDocuments()
  update(s => ({
    agentSessions: ([['story-deck', 'deck-run-1', 'Review the land deck'], ['story-report', 'doc-run-1', 'Tidy the land rights memo']] as const).map(([id, doc, title], i): Session => ({
      id, issue: null, document: doc, documents: [doc], project: null, title, creator: s.session.me, createdAt: ago(20 + i), seenAt: ago(0), agent: 'claude', sessionId: id, plan: null, folder: 'work-' + id,
      runs: [{ id: id + '-r', state: 'done', startedAt: ago(20 + i), endedAt: ago(19 + i), agent: 'claude', model: 'sonnet' }],
      activities: [
        { id: id + '-ask', runId: id + '-r', at: ago(20 + i), type: 'prompt', body: title + '.' },
        { id: id + '-end', runId: id + '-r', at: ago(19 + i), type: 'response', body: 'Done.' },
      ],
    })).concat(s.agentSessions),
  }))
  return '/work/story-deck'
}

export const SessionDeckAndReportIcons: Story = {
  ...page('/work', { setup: deckAndReport }),
  name: 'Session deck and report threads, icons',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const deck = await sidebarRow(c, 'Review the land deck')
    const report = await sidebarRow(c, 'Tidy the land rights memo')
    await waitFor(() => expect(kindIcon(deck)).not.toBeNull())
    await expect(kindIcon(report)).not.toBeNull()
    await expect(kindIcon(deck)).not.toBe(kindIcon(report))
    await expect(canvasElement.querySelector<HTMLElement>('.as-sess-mark .ico')!.innerHTML).toBe(kindIcon(deck))
  },
}

export const SessionDeckAndReportIconsDark: Story = { ...SessionDeckAndReportIcons, name: 'Session deck and report threads, icons, dark', globals: { theme: 'dark' } }

export const SessionDeckDetails: Story = {
  ...page('/work', {
    setup: () => {
      docSession({ docs: ['doc-run-1', 'deck-run-1'] })
      update(s => ({ agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? { ...x, document: null } : x) }))
      return '/work/story-theme?pane=details'
    },
  }),
  name: 'Session details on a deck thread',
  beforeEach: forgetSplit,
  play: async ({ canvasElement }) => {
    const p = await detailsPane()
    await waitFor(() => expect(p.getByRole('button', { name: /^Deck: Land review deck/ })).toBeVisible())
    await expect(p.getByRole('button', { name: /^Document: Land rights memo/ })).toBeVisible()
    await expect(p.queryByRole('button', { name: /^Document: Land review deck/ })).toBeNull()
    const row = await sidebarRow(within(canvasElement), 'Draft the land rights memo')
    const mark = canvasElement.querySelector<HTMLElement>('.as-sess-mark .ico')!.innerHTML
    await waitFor(() => expect(kindIcon(row)).toBe(mark))
    const other = await sidebarRow(within(canvasElement), 'Draft the client tax alert')
    await expect(kindIcon(row)).not.toBe(kindIcon(other))
  },
}

export const SessionDeckDetailsDark: Story = { ...SessionDeckDetails, name: 'Session details on a deck thread, dark', globals: { theme: 'dark' } }

export const SessionPaneUnknownTab: Story = {
  ...page('/work', { setup: () => docSession({ docs: ['doc-run-1', 'deck-run-1'] }) + '?pane=doc-gone' }),
  name: 'Session pane link to a missing document',
  beforeEach: forgetSplit,
  play: async () => {
    await opened('Land review deck')
  },
}

export const IssueSessionDocuments: Story = {
  ...page('/work', { setup: () => docSession({ docs: ['doc-run-1', 'deck-run-1'], issue: 'ADV-84' }) }),
  name: 'Issue session with a report and a deck',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const card = (await c.findAllByRole('article', { name: /^Land rights memo/ })).at(-1)!.closest<HTMLElement>('.ses-card')!
    const inside = within(card)
    await expect(inside.getAllByRole('article', { name: /^Land rights memo/ }).length).toBeGreaterThan(0)
    await expect(inside.getByRole('article', { name: /^Land review deck.*Deck/ })).toBeVisible()
  },
}

export const SessionDocumentLayout = docStory('Session document in Layout', { view: { document: 'layout' } }, async ({ canvasElement }) => {
  const p = await opened('Land rights memo', 'split', canvasElement)
  await waitFor(() => expect(p.getByRole('radio', { name: 'Layout' })).toHaveAttribute('aria-checked', 'true'))
  await waitFor(() => expect(p.getByRole('group', { name: 'Page controls' })).toBeVisible())
  await userEvent.click(p.getByRole('radio', { name: 'Reading' }))
  await waitFor(() => expect(getState().documentView).toEqual({ document: 'reading' }))
}, { query: '?pane=doc-run-1' })

export const SessionDeckLayout = docStory('Session deck in Layout', { docs: ['doc-run-1', 'deck-run-1'] }, async ({ canvasElement }) => {
  const p = await opened('Land review deck', 'split', canvasElement)
  await waitFor(() => expect(p.getByRole('listbox', { name: 'Slides' })).toBeVisible())
  const tabs = p.getAllByRole('tab')
  await expect(tabs.map(t => t.textContent.trim())).toEqual(['Land rights memo', 'Land review deck', 'Details'])
  await expect(p.queryByRole('button', { name: /^(Agent|Ask Legan)$/ })).toBeNull()
  await expect(oneRow(p.getByRole('radio', { name: 'Layout' }), p.getByRole('button', { name: 'Present' }))).toBe(true)
  tabs[1]!.focus()
  await userEvent.keyboard('{ArrowLeft}')
  await waitFor(() => expect(p.getByRole('tab', { name: /Land rights memo/ })).toHaveAttribute('aria-selected', 'true'))
  await waitFor(() => expect(p.getByRole('textbox', { name: 'Title' })).toHaveValue('Land rights memo'))
  await expect(getRoute().query).toEqual({ pane: 'doc-run-1' })
  await expect(getState().documentView).toBeUndefined()
}, { query: '?pane=deck-run-1' })

export const SessionDocumentWorking = docStory('Session document while Legan works', { live: true }, async () => {
  const p = await opened('Land rights memo')
  await waitFor(() => expect(p.getByTitle(LEGAN_WORKING)).toBeVisible())
  await expect(p.getByRole('textbox', { name: 'Title' })).toHaveAttribute('readonly')
  await expect(p.getByRole('img', { name: 'Legan is working on it' })).toBeVisible()
  await userEvent.click(p.getByRole('button', { name: 'Edit anyway' }))
  const dialog = await screen.findByRole('dialog', { name: 'Edit while Legan is working?' })
  await waitFor(() => expect(within(dialog).getByText(/kept as a separate version/)).toBeVisible())
  await userEvent.click(within(dialog).getByRole('button', { name: 'Keep waiting' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await expect(p.getByRole('textbox', { name: 'Title' })).toHaveAttribute('readonly')
  await userEvent.click(p.getByRole('button', { name: 'Edit anyway' }))
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Edit while Legan is working?' })).getByRole('button', { name: 'Edit anyway' }))
  await waitFor(() => expect(p.queryByTitle(LEGAN_WORKING)).toBeNull())
  await expect(p.getByRole('textbox', { name: 'Title' })).not.toHaveAttribute('readonly')
}, { query: '?pane=doc-run-1' })

export const SessionDocumentWorkingStill = docStory('Session document while Legan works, still', { live: true }, async () => {
  await pane()
  await waitFor(() => expect(document.querySelector<HTMLElement>('.dp .ds-working')).not.toBeNull())
  const line = document.querySelector<HTMLElement>('.dp .ds-working')!
  const text = [...line.querySelectorAll<HTMLElement>('.ds-working-text > span')].find(el => getComputedStyle(el).visibility !== 'hidden')!
  await expect(text).not.toBeUndefined()
  await expect(text.scrollWidth).toBeLessThanOrEqual(text.clientWidth)
  await expect(line.getAttribute('title') ?? text.closest<HTMLElement>('[title]')?.getAttribute('title')).toBe(LEGAN_WORKING)
  await expect(within(line).queryByRole('button', { name: 'Stop' })).toBeNull()
  await expect(within(line).getByRole('button', { name: 'Edit anyway' })).toHaveClass('secondary')
  const tools = line.parentElement!
  await expect(line.getBoundingClientRect().top).toBeGreaterThanOrEqual(tools.querySelector<HTMLElement>('[role=radiogroup]')!.getBoundingClientRect().bottom)
  await expect(line.getBoundingClientRect().bottom).toBeLessThanOrEqual(document.querySelector<HTMLElement>('.dp .ws-doc-col')!.firstElementChild!.getBoundingClientRect().top)
}, { query: '?pane=doc-run-1' })

export const SessionPaneExpanded = docStory('Session pane, expanded', {}, async ({ canvasElement }) => {
  const p = await opened('Land rights memo', 'expanded', canvasElement)
  await waitFor(() => expect(p.getByRole('button', { name: 'Collapse pane' })).toBeVisible())
  await userEvent.click(p.getByRole('button', { name: 'Collapse pane' }))
  await waitFor(() => expect(splitMode(canvasElement)).toBe('split'))
  await expect(getRoute().query).toEqual({ pane: 'doc-run-1' })
}, { query: '?pane=doc-run-1&expand=1' })

const LONG_READ = 'Weekly stock counts close every Friday at four. Each store counts its cold room, its dry store and the front shelves, then enters the totals before the evening delivery is booked, so the Monday order starts from real numbers.'
const longDocument = () => update(s => ({
  documents: s.documents.map((d): Doc => d.id === 'doc-run-1'
    ? { ...d, body: [...d.body!, ...Array.from({ length: 14 }, (_, i) => ({ ...d.body![1] as ParagraphBlock, id: 'long-read-' + i, text: LONG_READ }))] }
    : d),
}))

export const SessionPaneExpandKeepsPlace: Story = {
  ...page('/work', {
    setup: () => {
      const to = docSession()
      longDocument()
      return to + '?pane=doc-run-1'
    },
  }),
  name: 'Session pane, Expand keeps a reader at the end in place',
  beforeEach: forgetSplit,
  play: async ({ canvasElement }) => {
    const p = await opened('Land rights memo', 'split', canvasElement)
    const body = canvasElement.querySelector<HTMLElement>('.dp-panel .ds-body')!
    const bottom = () => body.scrollHeight - body.clientHeight
    const moving = () => canvasElement.querySelector<HTMLElement>('.split')!.dataset['moving']
    body.scrollTop = body.scrollHeight
    const end = bottom()
    await expect(end).toBeGreaterThan(0)
    await waitFor(() => expect(Math.abs(body.scrollTop - end)).toBeLessThan(1))
    await userEvent.click(p.getByRole('button', { name: 'Expand pane' }))
    await expect(moving()).toBe('true')
    await expect(Math.abs(body.scrollTop - end)).toBeLessThan(1)
    await waitFor(() => expect(moving()).toBeUndefined())
    await expect(splitMode(canvasElement)).toBe('expanded')
    await expect(bottom()).toBeLessThanOrEqual(end)
    await expect(Math.abs(body.scrollTop - bottom())).toBeLessThan(1)
  },
}

export const SessionPaneEscape = docStory('Session pane, Escape order', {}, async ({ canvasElement }) => {
  const p = await opened('Land rights memo', 'expanded', canvasElement)
  await userEvent.click(p.getByRole('button', { name: 'Document options' }))
  const menu = await screen.findByRole('menu')
  await waitFor(() => expect(within(menu).getByRole('menuitem', { name: 'Copy link' })).toBeVisible())
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  await expect(splitMode(canvasElement)).toBe('expanded')
  p.getByRole('tab', { name: /Land rights memo/ }).focus()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(splitMode(canvasElement)).toBe('split'))
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(splitMode(canvasElement)).toBe('single'))
  await expect(getRoute().path).toBe('/work/story-theme')
  await expect(getRoute().query).toEqual({})
}, { query: '?pane=doc-run-1&expand=1' })

export const SessionPaneResize = docStory('Session pane, resize by keyboard', {}, async () => {
  await opened('Land rights memo')
  const separator = await screen.findByRole('separator', { name: 'Resize document pane' })
  await waitFor(() => expect(separator).toHaveAttribute('aria-valuenow', '570'))
  separator.focus()
  await userEvent.keyboard('{ArrowLeft}')
  await expect(separator).toHaveAttribute('aria-valuenow', '562')
  await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}')
  await expect(separator).toHaveAttribute('aria-valuenow', '594')
  fireEvent.doubleClick(separator)
  await waitFor(() => expect(separator).toHaveAttribute('aria-valuenow', '570'))
}, { query: '?pane=doc-run-1' })

export const SessionPaneLongTitles = docStory('Session pane, long titles', { docs: ['doc-run-long', 'doc-run-1', 'deck-run-1'], long: true }, async ({ canvasElement }) => {
  const p = await opened('^Quarterly review')
  const tab = p.getByRole('tab', { name: /^Quarterly review/ })
  await expect(tab.getBoundingClientRect().width).toBeLessThanOrEqual(200)
  const card = within(canvasElement).getAllByRole('article', { name: /^Quarterly review/ }).at(-1)!
  await expect(card.getBoundingClientRect().width).toBeLessThanOrEqual(card.closest<HTMLElement>('.ses-work')!.getBoundingClientRect().width + 0.5)
  await expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth)
  const details = p.getByRole('tab', { name: 'Details' })
  await expect(details.scrollWidth).toBeLessThanOrEqual(details.clientWidth)
}, { query: '?pane=doc-run-long' })

export const SessionPaneOpensItself: Story = {
  ...page('/work', { setup: () => { addServerDocuments(); return codeSession({ runs: 2, live: true }) } }),
  name: 'Session pane opens on a new document',
  beforeEach: forgetSplit,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('button', { name: 'Chat details' })
    await expect(splitMode(canvasElement)).toBe('single')
    const make = (id: string) => update(s => ({ agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? { ...x, document: id, documents: [...(x.documents ?? []), id] } : x) }))
    make('doc-run-1')
    const p = within(await pane())
    await waitFor(() => expect(p.getByRole('tab', { name: /Land rights memo/ })).toHaveAttribute('aria-selected', 'true'))
    await expect(getRoute().query).toEqual({ pane: 'doc-run-1' })
    await userEvent.click(p.getByRole('button', { name: 'Close pane' }))
    await waitFor(() => expect(splitMode(canvasElement)).toBe('single'))
    make('deck-run-1')
    await expect(await c.findByRole('button', { name: 'Documents and details' })).toHaveAttribute('aria-expanded', 'false')
    await expect(splitMode(canvasElement)).toBe('single')
  },
}

export const SessionOldDocumentStaysClosed = docStory('Session with an older document stays closed', {}, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await expect(await c.findByRole('button', { name: 'Documents and details' })).toHaveAttribute('aria-expanded', 'false')
  await expect(splitMode(canvasElement)).toBe('single')
})

function withRunBodies() {
  update(s => ({
    documents: s.documents.map((d): Doc => {
      if (d.id !== 'doc-run-1') return d
      const [title, line] = d.body! as [Block, Block]
      const before: Block[] = [title, { ...line as ParagraphBlock, text: 'Land rent of 200 million VND is due on Jan 14.' }]
      const after: Block[] = [title, line, { id: 'run-line-2', type: 'p', text: 'Ask the client for the 2024 rent receipt.' }]
      return { ...d, body: after, revisions: [{ n: 2, who: 'legan', date: 'Dec 16, 2026', body: after }, { n: 1, who: 'legan', date: 'Dec 16, 2026', body: before }] }
    }),
  }))
}
const runStory = (name: string, play: Play, query = ''): Story => ({
  ...page('/work', { setup: () => { const to = docSession(); withRunBodies(); return to + query } }),
  name,
  beforeEach: () => { forgetSplit(); localStorage.removeItem('legan.reviewed.doc-run-1') },
  play,
})

export const SessionDocumentChanges = runStory('Session document after a run, changes marked', async ({ canvasElement }) => {
  const p = await opened('Land rights memo', 'split', canvasElement)
  const group = await p.findByRole('group', { name: 'Changes from Legan' })
  await waitFor(() => expect(within(group).getByRole('button', { name: 'Review 2 changes' })).toBeVisible())
  await expect(within(group).getByRole('button', { name: 'Review 2 changes' })).not.toHaveAttribute('aria-checked')
  await expect(p.getByRole('radiogroup', { name: 'View' }).contains(group)).toBe(false)
  await waitFor(() => expect(canvasElement.querySelectorAll<HTMLElement>('.dp .ws-editor [data-changed]')).toHaveLength(2))
  await expect(canvasElement.querySelector<HTMLElement>('.ws-marks-new')).toBeNull()
}, '?pane=doc-run-1')

export const SessionCardOpensChanges = runStory('Session card opens the version’s changes', async ({ canvasElement }) => {
  const c = within(canvasElement)
  const card = await c.findByRole('article', { name: /^Land rights memo.*Updated.*2 changes.*Version 2/ })
  await expect(c.getByRole('article', { name: /^Land rights memo.*Created.*Version 1/ })).not.toHaveTextContent(/change/)
  await userEvent.click(within(card).getByRole('button', { name: 'Open Land rights memo' }))
  const p = within(await pane())
  const bar = await p.findByRole('toolbar', { name: 'Review changes' })
  await waitFor(() => expect(bar).toHaveTextContent('1 of 2'))
  await waitFor(() => expect(p.getByText(leadLine('What Legan changed since version 1'))).toBeVisible())
  await userEvent.click(within(bar).getByRole('button', { name: 'Next change' }))
  await waitFor(() => expect(bar).toHaveTextContent('2 of 2'))
  await expect(within(bar).getByRole('button', { name: 'Restore previous version' })).toBeEnabled()
})

export const SessionPaneReviewOpen: Story = {
  ...page('/work', { setup: () => { const to = docSession(); withRunBodies(); requestReview('doc-run-1', 2); return to + '?pane=doc-run-1' } }),
  name: 'Session pane opened on a version’s changes',
  beforeEach: () => { forgetSplit(); localStorage.removeItem('legan.reviewed.doc-run-1') },
  play: async () => {
    const bar = await within(await pane()).findByRole('toolbar', { name: 'Review changes' })
    await waitFor(() => expect(bar).toHaveTextContent('1 of 2'))
    const marks = document.querySelectorAll<HTMLElement>('.dp .ws-editor [data-changed]')
    await expect(marks).toHaveLength(2)
    const x = (el: Element) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el, '::after').left)
    await expect(Math.abs(x(marks[0]!) - x(marks[1]!))).toBeLessThanOrEqual(0.5)
    await waitFor(() => expect(document.querySelector<HTMLElement>('.dp .ws-review-active')).not.toBeNull())
    await expect(Math.abs(document.querySelector<HTMLElement>('.dp .ws-review-active')!.getBoundingClientRect().left - x(marks[0]!))).toBeLessThanOrEqual(0.5)
    await new Promise(resolve => setTimeout(resolve, 400))
    await expect(bar.closest<HTMLElement>('.panel-body, .ds-body')!.scrollTop).toBe(0)
    const scroll = bar.closest<HTMLElement>('.panel-body, .ds-body')!.getBoundingClientRect()
    await expect(Math.abs(scroll.bottom - bar.getBoundingClientRect().bottom - 20)).toBeLessThanOrEqual(1)
  },
}

const onDocument = () => getRoute().path === '/document/doc-run-1'
const reviewBar = () => screen.queryByRole('toolbar', { name: 'Review changes' })
const reviewedPage = () => page('/document/doc-run-1', { setup: () => { docSession(); withRunBodies(); requestReview('doc-run-1', 2); return '/document/doc-run-1' } })
const escapeEndsReviewThenLeaves = async () => {
  await screen.findByRole('toolbar', { name: 'Review changes' })
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(reviewBar()).toBeNull())
  await expect(onDocument()).toBe(true)
  const toggle = await screen.findByRole('button', { name: /^Review \d+ changes?$/ })
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await waitFor(() => expect(document.activeElement, 'focus returns to the Review toggle').toBe(toggle))
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(onDocument()).toBe(false))
}
const textOf = (block: Block | undefined) => (block as ParagraphBlock).text
const focused = () => document.activeElement as HTMLElement | null
const editorOf = () => document.querySelector<HTMLElement>('.ws-doc-body [contenteditable=true]')!

export const DocumentEscapeEndsReviewFirst: Story = {
  ...reviewedPage(),
  name: 'Document page, Escape ends Review before leaving',
  beforeEach: () => localStorage.removeItem('legan.reviewed.doc-run-1'),
  play: escapeEndsReviewThenLeaves,
}

export const DocumentEscapeEndsReviewFromBlank: Story = {
  ...reviewedPage(),
  name: 'Document page, Escape ends Review with nothing focused',
  beforeEach: () => localStorage.removeItem('legan.reviewed.doc-run-1'),
  play: async () => {
    await screen.findByRole('toolbar', { name: 'Review changes' })
    focused()?.blur()
    await expect(document.activeElement).toBe(document.body)
    await escapeEndsReviewThenLeaves()
  },
}

const otherTabReviews = (value: string | null) => {
  if (value == null) localStorage.removeItem('legan.reviewed.doc-run-1')
  else localStorage.setItem('legan.reviewed.doc-run-1', value)
  window.dispatchEvent(new StorageEvent('storage', { key: 'legan.reviewed.doc-run-1', newValue: value, storageArea: localStorage }))
}
const reviewToggle = () => screen.queryByRole('button', { name: /^Review \d+ changes?$/ })
const settle = () => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))

export const DocumentReviewHoldsWhenAnotherTabFinishes: Story = {
  ...reviewedPage(),
  name: 'Document page, Review stays on with its toggle pressed when another tab marks the changes reviewed',
  beforeEach: () => localStorage.removeItem('legan.reviewed.doc-run-1'),
  play: async () => {
    await screen.findByRole('toolbar', { name: 'Review changes' })
    const toggle = await screen.findByRole('button', { name: /^Review \d+ changes?$/ })
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    try {
      otherTabReviews('2')
      await settle()
      await settle()
      await expect(reviewToggle(), 'the pressed toggle stays while this tab is still reviewing').not.toBeNull()
      await expect(reviewToggle()).toHaveAttribute('aria-pressed', 'true')
      await expect(reviewBar()).not.toBeNull()
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(reviewBar()).toBeNull())
      await waitFor(() => expect(reviewToggle(), 'once Review ends, the reviewed changes are no longer offered').toBeNull())
      await waitFor(() => expect(document.activeElement, 'focus lands on the checked view').toBe(screen.getByRole('radio', { name: 'Reading' })))
      await expect(onDocument()).toBe(true)
    } finally {
      localStorage.removeItem('legan.reviewed.doc-run-1')
    }
  },
}

export const DocumentEscapeClosesContentsFirst: Story = {
  ...page('/document/doc-run-1', {
    setup: () => {
      docSession()
      update(s => ({ documents: s.documents.map((d): Doc => (d.id !== 'doc-run-1' ? d : { ...d, body: [...d.body!, { id: 'esc-h-1', type: 'h', text: 'Who gets it' }, { id: 'esc-p-1', type: 'p', text: 'Everyone on the launch list.' }, { id: 'esc-h-2', type: 'h', text: 'When it goes' }, { id: 'esc-p-2', type: 'p', text: 'Jan 15, before noon.' }] })) }))
      return '/document/doc-run-1'
    },
  }),
  name: 'Document page, Escape closes the contents before leaving',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Open table of contents' }))
    const rail = screen.getByRole('navigation', { name: 'Document outline' })
    await waitFor(() => expect(rail).toHaveClass('open'))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(rail).not.toHaveClass('open'))
    await expect(document.activeElement, 'focus returns to the contents trigger').toBe(screen.getByRole('button', { name: 'Open table of contents' }))
    await expect(onDocument()).toBe(true)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(onDocument()).toBe(false))
  },
}

export const DocumentEscapeLeavesEditorThenEndsReview: Story = {
  ...reviewedPage(),
  name: 'Document page, Escape in the editor leaves the field, then ends Review',
  beforeEach: () => localStorage.removeItem('legan.reviewed.doc-run-1'),
  play: async () => {
    await screen.findByRole('toolbar', { name: 'Review changes' })
    editorOf().focus()
    await expect(editorOf()).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(focused()?.isContentEditable).toBe(false))
    await expect(reviewBar(), 'Review stays on after leaving the field').not.toBeNull()
    await expect(onDocument()).toBe(true)
    await escapeEndsReviewThenLeaves()
  },
}

export const DocumentTypingEndsReview: Story = {
  ...reviewedPage(),
  name: 'Document page, typing in the editor ends Review, Escape then leaves the field',
  beforeEach: () => localStorage.removeItem('legan.reviewed.doc-run-1'),
  play: async () => {
    await screen.findByRole('toolbar', { name: 'Review changes' })
    editorOf().focus()
    await userEvent.keyboard('x')
    await waitFor(() => expect(reviewBar(), 'typing ends Review').toBeNull())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(focused()?.isContentEditable).toBe(false))
    await expect(onDocument(), 'the first Escape after typing only leaves the field').toBe(true)
  },
}

export const SessionPaneEscapeSparesReviewWithFocusInAgent: Story = {
  ...page('/work', { setup: () => { const to = docSession(); withRunBodies(); requestReview('doc-run-1', 2); return to + '?pane=doc-run-1' } }),
  name: 'Session pane, Escape with focus in the Agent panel keeps Review on',
  beforeEach: () => { forgetSplit(); localStorage.removeItem('legan.reviewed.doc-run-1') },
  play: async () => {
    await within(await pane()).findByRole('toolbar', { name: 'Review changes' })
    await paneArrived()
    openAgentPanel(undefined, { type: 'document', id: 'doc-run-1' })
    const agent = await screen.findByRole('complementary', { name: 'Agent' })
    const control = within(agent).getAllByRole('button').find(el => !el.closest<HTMLElement>('input, textarea, [contenteditable=true]'))!
    control.focus()
    await expect(control).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Agent' })).toBeNull())
    await expect(reviewBar(), 'Review stays on while focus was in the Agent panel').not.toBeNull()
    await expect(await pane()).toBeVisible()
  },
}

export const SessionPaneEscapeEndsReviewFirst: Story = {
  ...page('/work', { setup: () => { const to = docSession(); withRunBodies(); requestReview('doc-run-1', 2); return to + '?pane=doc-run-1' } }),
  name: 'Session pane, Escape ends Review before closing the pane',
  beforeEach: () => { forgetSplit(); localStorage.removeItem('legan.reviewed.doc-run-1') },
  play: async () => {
    await within(await pane()).findByRole('toolbar', { name: 'Review changes' })
    await paneArrived()
    focused()?.blur()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(reviewBar()).toBeNull())
    await expect(await pane()).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Document pane' })).toBeNull())
  },
}

const KEPT_WHY = '“Land rights memo” was edited while Legan worked, so this version was not applied.'

function withKeptVersion(why: string | undefined, same = false) {
  update(s => ({
    documents: s.documents.map((d): Doc => {
      if (d.id !== 'doc-run-1') return d
      const [title, line] = d.body! as [Block, Block]
      const before: Block[] = [title, { ...line as ParagraphBlock, text: 'Land rent of 200 million VND is due on Jan 14.' }]
      const kept: Block[] = [title, line, { id: 'run-line-2', type: 'p', text: 'Ask the client for the 2024 rent receipt.' }]
      return { ...d, body: before, revisions: [{ n: 2, who: 'legan', date: 'Dec 16, 2026', applied: false, body: same ? before : kept }, { n: 1, who: 'legan', date: 'Dec 16, 2026', body: before }] }
    }),
    documentVersions: s.documentVersions!.map((v): DocumentVersion => v.id === 'ver_doc-run-1_2' ? { ...v, applied: false, reason: 'agent_not_applied', why } : v),
  }))
}

const keptStory = (name: string, why: string | undefined, play: Play, same = false): Story => ({
  ...page('/work', { setup: () => { const to = docSession(); withKeptVersion(why, same); return to } }),
  name,
  beforeEach: () => { forgetSplit(); localStorage.removeItem('legan.reviewed.doc-run-1') },
  play,
})

const keptLine = (card: HTMLElement) => [...card.querySelector<HTMLElement>('.ses-doc-line')!.children].map(part => part.textContent)

export const SessionCardUnchecked: Story = {
  ...page('/work', { setup: () => {
    const to = docSession()
    update(s => ({ documentVersions: s.documentVersions!.map((v): DocumentVersion => v.id === 'ver_doc-run-1_2' ? { ...v, unchecked: true } : v) }))
    return to
  } }),
  name: 'Session card says the check of a report did not finish',
  beforeEach: () => { forgetSplit(); localStorage.removeItem('legan.reviewed.doc-run-1') },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const card = await c.findByRole('article', { name: /^Land rights memo.*Version 2/ })
    await expect(keptLine(card).slice(-2)).toEqual(['Version 2', 'Check not finished'])
    await expect(c.queryByRole('button', { name: 'Compare with the current text' })).toBeNull()
  },
}

export const SessionCardNotAppliedWhy = keptStory('Session card says why a version was not applied', KEPT_WHY, async ({ canvasElement }) => {
  const c = within(canvasElement)
  const card = await c.findByRole('article', { name: /^Land rights memo.*Kept as version 2/ })
  await expect(keptLine(card)).toEqual(['Document', 'Kept as version 2'])
  await expect(card.querySelector<HTMLElement>('.ses-doc-why')).toHaveTextContent(KEPT_WHY)
  const compare = c.getByRole('button', { name: 'Compare with the current text' })
  await expect(card.closest<HTMLElement>('.ses-seg')!.contains(compare)).toBe(true)
  const label = document.createRange()
  label.selectNodeContents([...compare.childNodes].find(n => n.nodeType === Node.TEXT_NODE) ?? compare)
  const title = document.createRange()
  title.selectNodeContents(card.querySelector<HTMLElement>('.ses-doc-title')!.firstChild!)
  await expect(Math.abs(label.getBoundingClientRect().left - title.getBoundingClientRect().left)).toBeLessThanOrEqual(1)
  await expect(Math.round(compare.getBoundingClientRect().top - card.getBoundingClientRect().bottom)).toBe(4)
  await userEvent.click(compare)
  const p = within(await pane())
  const bar = await p.findByRole('toolbar', { name: 'Review changes' })
  await waitFor(() => expect(bar).toHaveTextContent(/1 of \d/))
  await waitFor(() => expect(p.getByText(leadLine('How Legan’s version 2 differs from the current text'))).toBeVisible())
  const only = await p.findByText('Ask the client for the 2024 rent receipt.')
  await expect(only.closest<HTMLElement>('[data-changed]')).not.toBeNull()
  await expect(within(bar).queryByRole('button', { name: 'Restore previous version' })).toBeNull()
})

export const SessionKeptReviewHidesSave = keptStory('Session kept version on show cannot change the document until Review closes', KEPT_WHY, async ({ canvasElement }) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Compare with the current text' }))
  const p = within(await pane())
  const bar = await p.findByRole('toolbar', { name: 'Review changes' })
  await waitFor(() => expect(p.getByText(leadLine('How Legan’s version 2 differs from the current text'))).toBeVisible())
  const title = p.getByRole<HTMLInputElement>('textbox', { name: 'Title' })
  const before = title.value
  await expect(title).toHaveAttribute('readonly')
  await userEvent.type(title, 'x')
  await expect(title.value).toBe(before)
  await expect(p.queryByRole('button', { name: 'Add page' })).toBeNull()
  await expect(p.queryByRole('button', { name: 'Save version' })).toBeNull()
  await expect(p.queryByText(/^Version \d+ saved$|^Edited since version/)).toBeNull()
  await userEvent.click(within(bar).getByRole('button', { name: 'Done' }))
  await waitFor(() => expect(p.queryByRole('toolbar', { name: 'Review changes' })).toBeNull())
  await waitFor(() => expect(p.getByRole('textbox', { name: 'Title' })).not.toHaveAttribute('readonly'))
  await expect(await p.findByRole('button', { name: 'Add page' })).toBeVisible()
  await expect(await p.findByText('Version 1 saved')).toBeVisible()
})

const docMenuItems = async () => {
  const more = screen.getByRole('button', { name: 'Document options' })
  await userEvent.click(more)
  const menu = await screen.findByRole('menu')
  const labels = within(menu).getAllByRole('menuitem').map(item => item.textContent)
  await userEvent.click(more)
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  return labels
}

export const DocumentKeptCompareMenuReadOnly: Story = {
  ...page('/document/doc-run-1', { setup: () => { docSession(); withKeptVersion(KEPT_WHY); requestReview('doc-run-1', 2); return '/document/doc-run-1' } }),
  name: 'Document page, a kept compare leads its menu with Use Legan’s version and leaves out what would change the text',
  beforeEach: () => localStorage.removeItem('legan.reviewed.doc-run-1'),
  play: async () => {
    const bar = await screen.findByRole('toolbar', { name: 'Review changes' })
    await waitFor(() => expect(screen.getByText(leadLine('How Legan’s version 2 differs from the current text'))).toBeVisible())
    const during = await docMenuItems()
    await expect(during[0]).toMatch(/^Use Legan’s version/)
    await expect(during.some(label => /Add document page/.test(label))).toBe(false)
    await expect(during.some(label => /Rename/.test(label))).toBe(false)
    await expect(during.some(label => /Make a deck from this/.test(label))).toBe(false)
    await expect(during.some(label => /Duplicate/.test(label))).toBe(true)
    focused()?.blur()
    await userEvent.keyboard('{Shift>}R{/Shift}')
    await expect(screen.getByRole('textbox', { name: 'Title' })).not.toHaveFocus()
    await userEvent.click(within(bar).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('toolbar', { name: 'Review changes' })).toBeNull())
    const after = await docMenuItems()
    await expect(after.some(label => /Use Legan’s version/.test(label))).toBe(false)
    await expect(after.some(label => /Add document page/.test(label))).toBe(true)
    await expect(after.some(label => /Rename/.test(label))).toBe(true)
    await expect(after.some(label => /Make a deck from this/.test(label))).toBe(true)
    focused()?.blur()
    await userEvent.keyboard('{Shift>}R{/Shift}')
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Title' })).toHaveFocus())
  },
}

const KEPT_DECK_TITLES = ['Pay 248 million VND by Jan 15', 'Ask the client for the 2024 rent receipt']

function withKeptDeck() {
  update(s => {
    const deck = s.documents.find(d => d.id === 'deck-run-1')!
    const kept = deck.slides!.map((slide, i) => (i === 1 || i === 2 ? { ...slide, title: KEPT_DECK_TITLES[i - 1]! } : slide))
    const base = s.documentVersions!.find(v => v.document === 'deck-run-1')!
    return {
      documents: s.documents.map((d): Doc => d.id !== 'deck-run-1' ? d : { ...d, versions: [
        { n: 2, at: ago(27), by: 'legan', note: '', applied: false, slides: kept },
        { n: 1, at: ago(31), by: 'legan', note: '', slides: d.slides! },
      ] }),
      documentVersions: [...s.documentVersions!, { ...base, id: 'ver_deck-run-1_2', n: 2, run: 'run-story-2', rev: 2, at: ago(27), applied: false, reason: 'agent_not_applied', why: '“Land review deck” was edited while Legan worked, so this version was not applied.' }],
    }
  })
}

const keptPage = (id: string, name: string, play?: Play, extra = () => {}): Story => ({
  ...page('/document/' + id, { setup: () => { docSession({ docs: ['doc-run-1', 'deck-run-1'] }); withKeptVersion(KEPT_WHY); withKeptDeck(); extra(); requestReview(id, 2); return '/document/' + id } }),
  name,
  beforeEach: () => { localStorage.removeItem('legan.reviewed.doc-run-1'); localStorage.removeItem('legan.reviewed.deck-run-1') },
  play,
})

const keptBar = () => screen.findByRole('toolbar', { name: 'Review changes' })
const noKeptBar = () => waitFor(() => expect(screen.queryByRole('toolbar', { name: 'Review changes' })).toBeNull())
const docOf = (id: string) => getState().documents.find(d => d.id === id)
const saveBack = () => waitFor(() => expect(screen.queryByRole('button', { name: 'Save version' }) ?? screen.queryByText(/^Version \d+ saved$/)).toBeVisible())
const editDoc = (id: string, change: (d: Doc) => Partial<Doc>) => update(s => ({ documents: s.documents.map((d): Doc => (d.id === id ? { ...d, ...change(d) } : d)) }))

export const DocumentKeptLayoutSideStep = keptPage('doc-run-1', 'Document page, Layout steps out of a kept compare and Reading resumes it against the edited text', async () => {
  await waitFor(async () => expect(await keptBar()).toHaveTextContent('1 of 2'))
  await userEvent.click(screen.getByRole('radio', { name: 'Layout' }))
  await noKeptBar()
  await saveBack()
  await waitFor(() => expect(screen.getByText('Land rent of 200 million VND is due on Jan 14.')).toBeVisible())
  await expect(screen.queryByText('Ask the client for the 2024 rent receipt.')).toBeNull()
  editDoc('doc-run-1', d => ({ body: d.body!.map((b, i) => (i === 1 ? { ...b as ParagraphBlock, text: 'Land rent of 248 million VND is due on Jan 15.' } : b)) }))
  await userEvent.click(screen.getByRole('radio', { name: 'Reading' }))
  const bar = await keptBar()
  await waitFor(() => expect(bar).toHaveTextContent('1 of 1'))
  await expect(within(bar).getByRole('button', { name: 'Done' })).toBeVisible()
  await expect(screen.getByText('Land rent of 248 million VND is due on Jan 15.').closest<HTMLElement>('[data-changed]')).toBeNull()
  await expect(screen.getByText('Ask the client for the 2024 rent receipt.').closest<HTMLElement>('[data-changed]')).not.toBeNull()
})

export const DocumentKeptDeckLayoutSideStep = keptPage('deck-run-1', 'Deck page, Layout steps out of a kept compare and Reading resumes it against the edited slides', async () => {
  await waitFor(async () => expect(await keptBar()).toHaveTextContent('1 of 2'))
  await userEvent.click(screen.getByRole('radio', { name: 'Layout' }))
  await noKeptBar()
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Title' })).not.toHaveAttribute('readonly'))
  await saveBack()
  editDoc('deck-run-1', d => ({ slides: d.slides!.map((slide, i) => (i === 1 ? { ...slide, title: KEPT_DECK_TITLES[0]! } : slide)) }))
  await userEvent.click(screen.getByRole('radio', { name: 'Reading' }))
  const bar = await keptBar()
  await waitFor(() => expect(bar).toHaveTextContent('1 of 1'))
  await expect(within(bar).getByRole('button', { name: 'Done' })).toBeVisible()
})

export const DocumentKeptBar = keptPage('doc-run-1', 'Document page, a kept compare with its change bar')
export const DocumentKeptDeckBar = keptPage('deck-run-1', 'Deck page, a kept compare with its change bar')

const keptBarAt320 = (inner: string, what: string): Story => ({
  ...inFrame(inner, 320, what + ' at 320px'),
  name: what + ' in a 320px window fits its change bar on one row',
  play: async ({ canvasElement }) => {
    const { doc }: { doc: Document } = await frameReady(canvasElement, inner, (found: Document) => !!found.querySelector<HTMLElement>('[role="toolbar"][aria-label="Review changes"] button'))
    await waitFor(() => {
      const bar = doc.querySelector<HTMLElement>('[role="toolbar"][aria-label="Review changes"]')!
      const steps = bar.textContent.match(/\d+ of \d+/)
      expect(steps, 'the change steps are shown').not.toBeNull()
      const use = within(bar).getByRole('button', { name: 'Use Legan’s version' })
      const done = within(bar).getByRole('button', { name: 'Done' })
      expect(use.innerText.trim(), 'the narrow bar shortens the button to Use').toBe('Use')
      const body = doc.querySelector<HTMLElement>('.panel-body')!
      expect(bar.scrollWidth, 'the change bar scrolls sideways').toBeLessThanOrEqual(bar.clientWidth)
      expect(body.scrollWidth, 'the panel body scrolls sideways').toBeLessThanOrEqual(body.clientWidth)
      const edge = body.getBoundingClientRect()
      for (const [name, el] of [['Use', use], ['Done', done], ['The first step button', within(bar).getAllByRole('button')[0]!]] as const) {
        const r = el.getBoundingClientRect()
        expect(r.width, name + ' is drawn').toBeGreaterThan(0)
        expect(r.left, name + ' starts inside the panel').toBeGreaterThanOrEqual(edge.left - 0.5)
        expect(r.right, name + ' ends inside the panel').toBeLessThanOrEqual(edge.right + 0.5)
      }
    })
  },
})
export const DocumentKeptBarAt320 = keptBarAt320('pages--document-kept-bar', 'Document page, a kept compare')
export const DocumentKeptDeckBarAt320 = keptBarAt320('pages--document-kept-deck-bar', 'Deck page, a kept compare')

const keptLead = (inner: string, what: string, width: number, sentence: string, fit: string, note: string): Story => ({
  ...inFrame(inner, width, what + ' at ' + width + 'px'),
  name: what + ' in a ' + width + 'px window ' + note,
  play: async ({ canvasElement }) => {
    const { doc }: { doc: Document } = await frameReady(canvasElement, inner, (found: Document) => !!found.querySelector<HTMLElement>('.ws-review-lead'))
    await waitFor(() => expectLead(doc.querySelector<HTMLElement>('.ws-review-lead')!, sentence, fit))
  },
})
const KEPT_WIDE = 'How Legan’s version 2 differs from the current text'
const KEPT_NARROW = 'How Legan’s version 2 differs'
export const DocumentKeptLeadWide = keptLead('pages--document-kept-bar', 'Document page, a kept compare', 1440, KEPT_WIDE, 'whole', 'shows one whole lead sentence')
export const DocumentKeptLeadNarrow = keptLead('pages--document-kept-bar', 'Document page, a kept compare', 320, KEPT_NARROW, 'whole', 'shows its short lead sentence whole')
export const DocumentKeptDeckLeadWide = keptLead('pages--document-kept-deck-bar', 'Deck page, a kept compare', 1440, KEPT_WIDE, 'whole', 'shows one whole lead sentence')
export const DocumentKeptDeckLeadNarrow = keptLead('pages--document-kept-deck-bar', 'Deck page, a kept compare', 320, KEPT_NARROW, 'ellipsis', 'shows its short lead sentence whole or in an ellipsis, the safety net, since the window loses width to its scrollbar')

export const DocumentKeptSaveLine: Story = {
  ...page('/document/doc-run-1', { setup: () => { docSession(); withKeptVersion(KEPT_WHY); return '/document/doc-run-1' } }),
  name: 'Document page, a kept version Legan did not apply is not called saved',
  play: async () => {
    await waitFor(() => expect(screen.getByText('Version 1 saved')).toBeVisible())
    await expect(screen.queryByText('Version 2 saved')).toBeNull()
  },
}

const useLegans = async (n: number, body: string) => {
  const bar = await keptBar()
  await userEvent.click(await within(bar).findByRole('button', { name: 'Use Legan’s version' }))
  const dialog = await screen.findByRole('dialog', { name: `Replace the current text with Legan’s version ${n}?` })
  await expect(dialog).toHaveTextContent(body)
  await userEvent.click(within(dialog).getByRole('button', { name: 'Use Legan’s version' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await noKeptBar()
}

export const DocumentKeptUse = keptPage('doc-run-1', 'Document page, Use Legan’s version makes the kept text current', async () => {
  await useLegans(2, 'Restoring this version changes the title to “Land rent report”.')
  const doc = docOf('doc-run-1')!
  await expect(doc.title).toBe('Land rent report')
  await expect(doc.body!.map(textOf)).toEqual(['Land rights memo', 'Land rent of 248 million VND is due on Jan 15.', 'Ask the client for the 2024 rent receipt.'])
  await expect(doc.revisions![0]).toMatchObject({ n: 3, reason: 'restore', restoredFrom: 2 })
  await waitFor(() => expect(screen.getByText('Ask the client for the 2024 rent receipt.')).toBeVisible())
  await waitFor(() => expect(screen.getByText('Version 3 saved')).toBeVisible())
}, () => {
  editDoc('doc-run-1', d => ({ revisions: d.revisions!.map(r => ({ ...r, title: r.n === 2 ? 'Land rent report' : d.title })) }))
  update(s => ({ documentVersions: s.documentVersions!.map(v => v.id === 'ver_doc-run-1_2' ? { ...v, title: 'Land rent report' } : v) }))
})

export const DocumentKeptUseSavesFirst = keptPage('doc-run-1', 'Document page, Use Legan’s version saves unsaved edits as a version first', async () => {
  await useLegans(2, 'The current text is saved as version 3 first, so you can go back to it.')
  const doc = docOf('doc-run-1')!
  await expect(doc.revisions!.slice(0, 2).map(r => [r.n, r.reason ?? null, r.restoredFrom ?? null])).toEqual([[4, 'restore', 2], [3, null, null]])
  await expect(textOf(doc.revisions![1]!.body[1])).toBe('Land rent of 230 million VND is due on Jan 14.')
  await expect(textOf(doc.body!.at(-1))).toBe('Ask the client for the 2024 rent receipt.')
  await waitFor(() => expect(screen.getByText('Version 4 saved')).toBeVisible())
  await expect(screen.queryByText('Version 3 saved')).toBeNull()
}, () => editDoc('doc-run-1', d => ({ body: d.body!.map((b, i) => (i === 1 ? { ...b as ParagraphBlock, text: 'Land rent of 230 million VND is due on Jan 14.' } : b)) })))

export const DocumentKeptUseConfirm = keptPage('doc-run-1', 'Document page, Use Legan’s version asks first and names both sides', async () => {
  await userEvent.click(await within(await keptBar()).findByRole('button', { name: 'Use Legan’s version' }))
  const dialog = await screen.findByRole('dialog', { name: 'Replace the current text with Legan’s version 2?' })
  await expect(dialog).toHaveTextContent('The current text is saved as version 3 first, so you can go back to it.')
  await expect(within(dialog).getByRole('button', { name: 'Use Legan’s version' })).toHaveFocus()
}, () => editDoc('doc-run-1', d => ({ body: d.body!.map((b, i) => (i === 1 ? { ...b as ParagraphBlock, text: 'Land rent of 230 million VND is due on Jan 14.' } : b)) })))

export const DocumentKeptUseNoDuplicate = keptPage('doc-run-1', 'Document page, Use Legan’s version makes no extra version when the newest saved one matches the current text', async () => {
  await useLegans(2, 'The current text stays in version history as version 3.')
  const doc = docOf('doc-run-1')!
  await expect(doc.revisions!.map(r => [r.n, r.reason ?? null, r.restoredFrom ?? null])).toEqual([[4, 'restore', 2], [3, null, null], [2, null, null], [1, null, null]])
  await waitFor(() => expect(screen.getByText('Version 4 saved')).toBeVisible())
}, () => editDoc('doc-run-1', d => ({ revisions: [{ n: 3, who: getState().session.me, date: 'Dec 17, 2026', body: structuredClone(d.body!) }, ...d.revisions!] })))

function withRunThenKept() {
  withRunBodies()
  update(s => ({
    documents: s.documents.map((d): Doc => {
      if (d.id !== 'doc-run-1') return d
      const kept = d.body!.map((b, i) => (i === 1 ? { ...b as ParagraphBlock, text: 'Land rent of 300 million VND is due on Jan 15.' } : b))
      return { ...d, revisions: [{ n: 3, who: 'legan', date: 'Dec 17, 2026', applied: false, body: kept }, ...d.revisions!] }
    }),
    documentVersions: [...s.documentVersions!, { ...s.documentVersions!.find(v => v.id === 'ver_doc-run-1_2')!, id: 'ver_doc-run-1_3', n: 3, run: 'run-story-3', rev: 3, at: ago(20), applied: false, reason: 'agent_not_applied', why: KEPT_WHY }],
  }))
}

const shownLead = (re: RegExp) => waitFor(() => expect(screen.getAllByText(re).filter(el => el.checkVisibility()), `exactly one lead sentence shows for ${re}`).toHaveLength(1))

export const DocumentKeptDoneKeepsReviewOffer: Story = {
  ...page('/document/doc-run-1', { setup: () => { docSession(); withRunThenKept(); requestReview('doc-run-1', 3); return '/document/doc-run-1' } }),
  name: 'Document page, Done on a kept compare leaves the offer to review the applied run',
  beforeEach: () => localStorage.removeItem('legan.reviewed.doc-run-1'),
  play: async () => {
    const kept = await keptBar()
    await shownLead(/^How Legan’s version 3 differs/)
    await userEvent.click(within(kept).getByRole('button', { name: 'Done' }))
    await noKeptBar()
    const offer = await screen.findByRole('button', { name: /^Review \d+ changes?$/ })
    await expect(offer).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(offer)
    const bar = await keptBar()
    await shownLead(/^What Legan changed/)
    await expect(within(bar).queryByRole('button', { name: 'Use Legan’s version' })).toBeNull()
    await userEvent.click(screen.getByRole('radio', { name: 'Layout' }))
    await noKeptBar()
    await userEvent.click(screen.getByRole('radio', { name: 'Reading' }))
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Reading' })).toBeChecked())
    await expect(reviewBar()).toBeNull()
  },
}

export const DocumentKeptDeckUse = keptPage('deck-run-1', 'Deck page, Use Legan’s version makes the kept slides current', async () => {
  await useLegans(2, 'The current text stays in version history as version 1.')
  const deck = docOf('deck-run-1')!
  await expect(deck.slides!.slice(1, 3).map(slide => slide.title)).toEqual(KEPT_DECK_TITLES)
  await expect(deck.versions![0]).toMatchObject({ n: 3, note: 'Restored version 2' })
})

export const SessionCardKeptUsed = keptStory('Session card says a kept version was applied', KEPT_WHY, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await userEvent.click(await c.findByRole('button', { name: 'Compare with the current text' }))
  await useLegans(2, 'The current text stays in version history as version 1.')
  const card = await c.findByRole('article', { name: /^Land rights memo.*Applied/ })
  await waitFor(() => expect(keptLine(card)).toEqual(['Document', 'Applied', 'You used version 2']))
  await expect(card.querySelector<HTMLElement>('.ses-doc-why')).toBeNull()
  await expect(c.queryByRole('button', { name: 'Compare with the current text' })).toBeNull()
})

export const SessionCardNotAppliedMatches = keptStory('Session card kept version matches the current text', KEPT_WHY, async ({ canvasElement }) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Compare with the current text' }))
  const bar = await within(await pane()).findByRole('toolbar', { name: 'Review changes' })
  await waitFor(() => expect(bar).toHaveTextContent('Legan’s version 2 matches the current text.'))
  await expect(bar).not.toHaveTextContent('There are no changes to review.')
  await expect(within(await pane()).queryByText(leadLine(/differs from the current text/))).toBeNull()
}, true)

const keptReviewStill = (name: string, same: boolean): Story => ({
  ...page('/work', { setup: () => { const to = docSession(); withKeptVersion(KEPT_WHY, same); requestReview('doc-run-1', 2); return to + '?pane=doc-run-1' } }),
  name,
  beforeEach: () => { forgetSplit(); localStorage.removeItem('legan.reviewed.doc-run-1') },
})

export const SessionKeptReviewStill = keptReviewStill('Session kept version in Review, still', false)
export const SessionKeptMatchesStill = keptReviewStill('Session kept version matches the current text, still', true)

export const SessionCardNotAppliedWhyNarrow: Story = {
  ...page('/work', { setup: () => { const to = docSession(); withKeptVersion(KEPT_WHY); localStorage.setItem(SPLIT, '420'); return to + '?pane=doc-run-1' } }),
  name: 'Session card says why, in a narrow split',
  beforeEach: forgetSplit,
  play: async ({ canvasElement }) => {
    const card = await within(canvasElement).findByRole('article', { name: /^Land rights memo.*Kept as version 2/ })
    await waitFor(() => expect(card.closest<HTMLElement>('.split')!.dataset['mode']).toBe('split'))
    await motionDone()
    await expect(Math.abs(card.closest<HTMLElement>('.ses-work')!.getBoundingClientRect().width - 420)).toBeLessThan(80)
    const why = card.querySelector<HTMLElement>('.ses-doc-why')!
    const lines = why.getClientRects()
    await expect(lines.length).toBeGreaterThan(0)
    const title = card.querySelector<HTMLElement>('.ses-doc-title')!.getBoundingClientRect()
    await expect(Math.abs(lines[0]!.left - title.left)).toBeLessThanOrEqual(1)
    const line = card.querySelector<HTMLElement>('.ses-doc-line')!
    const start = line.getBoundingClientRect().left
    for (const part of [...line.children].slice(1)) await expect([part.textContent, part.getBoundingClientRect().left - start > 1]).toEqual([part.textContent, true])
  },
}

export const SessionCardNotAppliedOld = keptStory('Session card not applied, from before the reason was kept', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  const card = await c.findByRole('article', { name: /^Land rights memo.*Kept as version 2/ })
  await expect(keptLine(card)).toEqual(['Document', 'Kept as version 2', 'Not applied'])
  await expect(c.queryByRole('button', { name: 'Compare with the current text' })).toBeNull()
})

export const SessionDeckNarrowPane = docStory('Session deck in a narrow pane reads as an outline', { docs: ['doc-run-1', 'deck-run-1'] }, async ({ canvasElement }) => {
  const p = await opened('Land review deck', 'split', canvasElement)
  await waitFor(() => expect(p.getByRole('radio', { name: 'Reading' })).toHaveAttribute('aria-checked', 'true'))
  await expect(p.queryByRole('listbox', { name: 'Slides' })).toBeNull()
  await expect(getState().documentView).toBeUndefined()
  await expect(oneRow(p.getByRole('radio', { name: 'Reading' }), p.getByRole('button', { name: 'Present' }))).toBe(true)
  const separator = await screen.findByRole('separator', { name: 'Resize document pane' })
  separator.focus()
  await userEvent.keyboard('{Home}')
  await waitFor(() => expect(p.getByRole('radio', { name: 'Layout' })).toHaveAttribute('aria-checked', 'true'))
  await waitFor(() => expect(p.getByRole('listbox', { name: 'Slides' })).toBeVisible())
}, { query: '?pane=deck-run-1', narrow: true })

export const SessionStopping: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, stopping: true }) + '?pane=details' }),
  name: 'Session stopping',
  beforeEach: forgetSplit,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const line = await within(thread(canvasElement)).findByText('Stopping…')
    await expect(within(thread(canvasElement)).getAllByText(/Stopping/)).toHaveLength(1)
    await expect(line.getAnimations().filter(a => a.playState === 'running')).toHaveLength(0)
    await waitFor(async () => expect(await sidebarRow(c, 'Draft the land rights memo')).toHaveTextContent('Stopping…'))
    const details = within(await screen.findByRole('complementary', { name: 'Chat details' }))
    await waitFor(() => expect(details.getByText('Stopping')).toBeVisible())
    await expect(c.getByRole('button', { name: 'Stopping…' })).toHaveAttribute('aria-disabled', 'true')
  },
}

const endStopped = () => update(s => ({
  agentSessions: s.agentSessions.map((x): Session => x.id === 'story-theme' ? {
    ...x,
    runs: x.runs.map((r): Run => r.id === 'run-story-2' ? { ...r, state: 'stopped', endedAt: new Date().toISOString() } : r),
    activities: [
      ...x.activities.map((a): Activity => a.action?.state === 'active' ? { ...a, action: { ...a.action, state: 'failed' } } : a),
      { id: 'run-story-2-end', runId: 'run-story-2', at: new Date().toISOString(), type: 'response', signal: 'stop', body: 'Stopped before finishing.' },
    ],
  } : x),
}))

export const SessionStoppingThenStopped: Story = {
  ...page('/work', { setup: () => codeSession({ runs: 2, stopping: true }) }),
  name: 'Session stopping then stopped',
  play: async ({ canvasElement }) => {
    const live = await waitFor(() => {
      const node = canvasElement.querySelector<HTMLElement>('.ses-status')
      expect(node).toHaveTextContent('Stopping…')
      return node!
    })
    await expect(live.querySelector<HTMLElement>('.is-stopping')).not.toBeNull()
    const ghosts: { text: string; hidden: string | null; inert: boolean; timing: (number | string | CSSNumericValue | undefined)[] }[] = []
    const watch = new MutationObserver(records => {
      for (const node of records.flatMap(r => [...r.addedNodes]) as HTMLElement[]) {
        if (node.classList?.contains('exit-ghost')) ghosts.push({ text: node.textContent, hidden: node.getAttribute('aria-hidden'), inert: node.inert, timing: node.getAnimations().map(a => a.effect!.getTiming().duration) })
      }
    })
    watch.observe(canvasElement, { childList: true, subtree: true })
    endStopped()
    await waitFor(() => expect(within(canvasElement).getByRole('button', { name: /^Stopped after/ })).toBeVisible())
    await waitFor(() => expect(canvasElement.querySelector<HTMLElement>('.exit-ghost')).toBeNull())
    watch.disconnect()
    await expect(ghosts).toEqual([{ text: 'Stopping…', hidden: 'true', inert: true, timing: [DURATION.fast] }])
    await expect(live.isConnected).toBe(false)
    await expect(canvasElement.querySelector<HTMLElement>('.ses-status')).toBeNull()
  },
}

const dark = { globals: { theme: 'dark' } }
export const SessionDocumentDark: Story = { ...SessionWithDocument, name: 'Session with its document, dark', ...dark }
export const SessionDeckLayoutDark: Story = { ...SessionDeckLayout, name: 'Session deck in Layout, dark', ...dark }

const arrive = () => update(s => ({ inbox: [{ id: 'brief', session: 'brief', issue: null, who: 'legan', kind: 'agent', outcome: 'done', line: 'Legan finished working on this', at: new Date().toISOString(), read: false, archived: false, snoozed: null }, ...s.inbox.filter(n => n.id !== 'brief')] }))
const noticeRead = () => getState().inbox.find(n => n.id === 'brief')?.read
const asIf = async <T,>(state: { visible: boolean; focused: boolean }, run: () => Promise<T>) => {
  const visibility = Object.getOwnPropertyDescriptor(document, 'visibilityState')
  const focus = Object.getOwnPropertyDescriptor(document, 'hasFocus')
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state.visible ? 'visible' : 'hidden' })
  Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => state.focused })
  try {
    return await run()
  } finally {
    if (visibility) Object.defineProperty(document, 'visibilityState', visibility)
    else delete (document as { visibilityState?: unknown }).visibilityState
    if (focus) Object.defineProperty(document, 'hasFocus', focus)
    else delete (document as { hasFocus?: unknown }).hasFocus
  }
}

const askNotice = () => update(s => ({ inbox: [{ id: 'brief', session: 'brief', issue: null, who: 'legan', kind: 'agent', outcome: 'waiting_input', line: 'Legan needs your input', at: new Date().toISOString(), read: false, archived: false, snoozed: null }, ...s.inbox.filter(n => n.id !== 'brief')] }))
const settleFrames = () => new Promise(ok => setTimeout(ok, 300))

export const QuestionNoticeStaysUnreadInThread: Story = {
  ...page('/work/brief'),
  name: 'A question notice stays unread while its thread is open',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('textbox', { name: 'Reply' })
    await asIf({ visible: true, focused: true }, async () => {
      askNotice()
      await settleFrames()
      await expect(noticeRead()).toBe(false)
      window.dispatchEvent(new Event('focus'))
      document.dispatchEvent(new Event('visibilitychange'))
      await settleFrames()
      await expect(noticeRead()).toBe(false)
    })
  },
}

export const QuestionNoticeReadOnceAnswered: Story = {
  ...replyStory('A question notice is read once answered in the thread', async ({ canvasElement }) => {
    await within(canvasElement).findByRole('textbox', { name: 'Reply' })
    await asIf({ visible: true, focused: true }, async () => {
      askNotice()
      await settleFrames()
      await expect(noticeRead()).toBe(false)
      await typeReply(canvasElement)
      await expect(noticeRead()).toBe(false)
      replies!.settle!.ok({ run: { id: 'run-story-reply', requestId: replies!.calls[0]!.requestId, state: 'queued' } })
      await waitFor(() => expect(noticeRead()).toBe(true))
    })
  }),
}

export const NoticeForTheThreadOnScreenIsRead: Story = {
  ...page('/work/brief'),
  name: 'A notice for the thread on screen arrives read',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('textbox', { name: 'Reply' })
    await asIf({ visible: true, focused: true }, async () => {
      arrive()
      await waitFor(() => expect(noticeRead()).toBe(true))
    })
  },
}

export const NoticeWhileAwayIsReadOnReturn: Story = {
  ...page('/work/brief'),
  name: 'A notice that arrives while away is read on coming back',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('textbox', { name: 'Reply' })
    const state = { visible: false, focused: false }
    await asIf(state, async () => {
      arrive()
      await new Promise(resolve => setTimeout(resolve, 300))
      await expect(noticeRead()).toBe(false)
      state.visible = true
      document.dispatchEvent(new Event('visibilitychange'))
      await new Promise(resolve => setTimeout(resolve, 100))
      await expect(noticeRead()).toBe(false)
      state.focused = true
      window.dispatchEvent(new Event('focus'))
      await waitFor(() => expect(noticeRead()).toBe(true))
    })
  },
}

export const NoticeForAnotherThreadStaysUnread: Story = {
  ...page('/work/story-theme', { setup: () => codeSession() }),
  name: 'A notice for another thread stays unread',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', { name: 'Chat details' })
    await asIf({ visible: true, focused: true }, async () => {
      arrive()
      await new Promise(resolve => setTimeout(resolve, 300))
      await expect(noticeRead()).toBe(false)
    })
  },
}

export const ToastClearsTheReply: Story = {
  ...page('/work/brief'),
  name: 'A toast sits above the reply box',
  play: async ({ canvasElement }) => {
    const reply = await within(canvasElement).findByRole('textbox', { name: 'Reply' })
    toast('Link copied')
    const message = await screen.findByText('Link copied')
    const foot = reply.closest<HTMLElement>('.as-sess-col')!
    await waitFor(() => expect(message.closest<HTMLElement>('.toast')!.getBoundingClientRect().bottom).toBeLessThanOrEqual(foot.getBoundingClientRect().top))
  },
}

const motionDone = async () => {
  await waitFor(() => expect(document.getAnimations().filter(a => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity)).toHaveLength(0))
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
}
const paneTabName = (p: Canvas) => p.getAllByRole('tab')[0]!.querySelector<HTMLElement>('.dp-tab-name')!
const tabFaded = (el: Element) => getComputedStyle(el).maskImage !== 'none'

export const SessionCardTabNameWhole = docStory('Session card opens the pane with the tab name whole', {}, async ({ canvasElement }) => {
  update(s => ({ documents: s.documents.map((d): Doc => (d.id === 'doc-run-1' ? { ...d, title: 'Summary' } : d)) }))
  const p = await openFromCard(canvasElement, 'Land rights memo')
  await waitFor(() => expect(splitMode(canvasElement)).toBe('split'))
  await motionDone()
  const name = paneTabName(p)
  await expect(name.clientWidth).toBeGreaterThanOrEqual(name.scrollWidth)
  await expect(tabFaded(name)).toBe(false)
})

export const SessionTabNameSubpixelFit = docStory('Session tab name squeezed by under a pixel is not faded', {}, async ({ canvasElement }) => {
  update(s => ({ documents: s.documents.map((d): Doc => (d.id === 'doc-run-1' ? { ...d, title: 'Summary' } : d)) }))
  const p = await openFromCard(canvasElement, 'Land rights memo')
  await motionDone()
  const name = paneTabName(p)
  const tab = name.closest<HTMLElement>('[role=tab]')!
  tab.style.maxWidth = tab.getBoundingClientRect().width - 0.4 + 'px'
  await motionDone()
  await expect(tabFaded(name)).toBe(false)
})


export const SessionNarrowTabNameFades = docStory('Session narrow pane fades a tab name that overflows', {}, async ({ canvasElement }) => {
  update(s => ({ documents: s.documents.map((d): Doc => (d.id === 'doc-run-1' ? { ...d, title: LONG_TITLE } : d)) }))
  const p = await openFromCard(canvasElement, 'Land rights memo')
  await motionDone()
  const name = paneTabName(p)
  await expect(name.scrollWidth).toBeGreaterThan(name.clientWidth)
  await waitFor(() => expect(tabFaded(name)).toBe(true))
  update(s => ({ documents: s.documents.map((d): Doc => (d.id === 'doc-run-1' ? { ...d, title: 'Summary' } : d)) }))
  await waitFor(() => expect(name).toHaveTextContent('Summary'))
  await motionDone()
  await expect(name.clientWidth).toBeGreaterThanOrEqual(name.scrollWidth)
  await expect(tabFaded(name)).toBe(false)
}, { narrow: true })

export const SessionTabNameFadesStill: Story = {
  ...page('/work', {
    setup: () => {
      const to = docSession({ docs: ['doc-run-long', 'doc-run-1'], long: true })
      localStorage.setItem(SPLIT, '5000')
      return to + '?pane=doc-run-long'
    },
  }),
  name: 'Session narrow pane tab name that overflows',
  beforeEach: forgetSplit,
}

const failReply = async (canvasElement: HTMLElement) => {
  const { c, box, bubble } = await typeReply(canvasElement)
  replies!.settle!.fail(Object.assign(new Error('Legan can’t be reached.'), { network: true }))
  await waitFor(() => expect(within(bubble).getByText('Not sent. You’re offline.')).toBeVisible())
  return { c, box }
}

const failedBubble = async (c: Canvas) => (await waitFor(() => c.getByText(REPLY, { selector: '.as-bubble' }))).closest<HTMLElement>('.ses-prompt')!

export const SessionReplyNotSentProblem = replyStory('Session reply not sent, server problem', async ({ canvasElement }) => {
  const { bubble } = await typeReply(canvasElement)
  replies!.settle!.fail(Object.assign(new Error('Something went wrong.'), { status: 500 }))
  await waitFor(() => expect(within(bubble).getByText('Not sent. Legan had a problem. Try again.')).toBeVisible())
})

export const SessionReplyNotSentStays = replyStory('Session reply not sent stays after leaving', async ({ canvasElement }) => {
  const { c } = await failReply(canvasElement)
  navigate('/inbox')
  await waitFor(() => expect(c.queryByText(REPLY, { selector: '.as-bubble' })).toBeNull())
  navigate('/work/brief')
  const bubble = await failedBubble(c)
  await waitFor(() => expect(within(bubble).getByText('Not sent. You’re offline.')).toBeVisible())
  await expect(c.getByRole('textbox', { name: 'Reply' })).toHaveValue('')
  await userEvent.click(within(bubble).getByRole('button', { name: 'Discard' }))
  await waitFor(() => expect(c.queryByText(REPLY, { selector: '.as-bubble' })).toBeNull())
  await expect(c.getByRole('textbox', { name: 'Reply' })).toHaveValue('')
  await expect(getState().pendingReplies!['brief']).toBeUndefined()
  await expect(Object.keys(getState().composerDrafts).filter(k => k.startsWith('session:brief'))).toEqual([])
})

export const SessionReplyNotSentReload = replyStory('Session reply not sent survives a reload', async ({ canvasElement }) => {
  const { c } = await failReply(canvasElement)
  update({ pendingReplies: {} })
  const bubble = await failedBubble(c)
  await waitFor(() => expect(within(bubble).getByText(/^Not sent\./)).toBeVisible())
  await expect(c.getByRole('textbox', { name: 'Reply' })).toHaveValue('')
  await userEvent.click(within(bubble).getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(replies!.calls).toHaveLength(2))
  await expect(replies!.calls[1]!['text']).toBe(REPLY)
  await waitFor(() => expect(within(c.getByText(REPLY, { selector: '.as-bubble' }).closest<HTMLElement>('.ses-seg')!).getByRole('status')).toHaveTextContent('Sending…'))
})

const SENT_RUN = 'run-demo-brief'
const RERUN = 'run-story-rerun'
const SENT_NAMES = ['Q4 revenue.xlsx', 'Board notes.docx', 'Pricing 2027.pdf', 'Customer list.csv', 'Filing plan.md', 'Briefing deck.pptx', 'Ledger 2026.txt', 'Shop hours.txt', 'Contract draft.docx']
const projectFiles = (bad: string | null = null): ProjectFile[] => SENT_NAMES.map((name, i) => ({ id: 'file_story_' + i, fileId: 'file_story_' + i, name, kind: name.split('.').at(-1)!, size: 20480, addedAt: 'Jan 12', addedBy: 'ln', usedByLegan: true, text: name === bad ? 'failed' : 'ok' }))
const COPIES = [
  { fileId: 'file_story_copy_1', path: 'inputs/Pricing 2027.pdf.txt' },
  { fileId: 'file_story_copy_2', path: 'inputs/Contract draft.docx.txt' },
]
const inputsWith = (text: Record<string, FileTextStatus> = {}): RunFile[] => [...SENT_NAMES.map((name, i) => ({ fileId: 'file_story_' + i, path: 'inputs/' + name, ...(text[name] !== undefined ? { text: text[name] } : {}) })), ...COPIES]
const READ = Object.fromEntries(SENT_NAMES.map(name => [name, 'ok' as const]))
const SENT_INPUTS = inputsWith({ ...READ, 'Board notes.docx': 'failed' })
const sentRuns: { gets: string[] } = { gets: [] }

type SentWith = { sources?: string[]; files?: ProjectFile[]; rerun?: boolean; decorators?: Story['decorators']; served?: Record<string, unknown> }

const sentWithStory = (name: string, records: Record<string, Partial<AgentRun>>, play: Play | undefined, { sources = [], files = projectFiles(), rerun = false, decorators, served = {} }: SentWith = {}): Story => ({
  ...page('/work', {
    setup: () => {
      update(s => ({
        agentRuns: [...Object.values(records).map(r => fixture<AgentRun>({ session: 'brief', ...r })), ...(s.agentRuns ?? []).filter(r => !records[r.id])],
        projects: s.projects.map(p => p.id === 'q1-launch' ? { ...p, files } : p),
        agentSessions: s.agentSessions.map((x): Session => x.id !== 'brief' ? x : {
          ...x,
          sources,
          ...(rerun && {
            runs: [...x.runs.map((r): Run => ({ ...r, state: 'done' })), { id: RERUN, state: 'done', startedAt: ago(5), endedAt: ago(4), agent: 'claude', model: 'sonnet' }],
            activities: [...x.activities, { id: RERUN + '-ask', runId: RERUN, at: ago(5), type: 'prompt', body: 'Run it again with the same brief.' } satisfies Activity],
          }),
        }),
      }))
      return '/work/brief'
    },
  }),
  name,
  ...(decorators && { decorators }),
  beforeEach: () => {
    sentRuns.gets = []
    scriptRuns(hosted({ get: async runId => { sentRuns.gets.push(runId); if (served[runId]) return served[runId]; throw new Error('This run has no record.') } }))
    return () => scriptRuns(null)
  },
  play,
})

const promptOf = (canvasElement: HTMLElement, text: string) => within(canvasElement).getByText(text, { selector: '.as-bubble' }).closest<HTMLElement>('.ses-prompt')!
const lineUnder = (canvasElement: HTMLElement, text: string) => waitFor(() => within(promptOf(canvasElement, text)).getByRole('group', { name: 'Sent with' }))
const FIRST = 'Tighten the tax alert brief to one page.'

export const SessionSentWith = sentWithStory('Session sent with', { [SENT_RUN]: { id: SENT_RUN, issue: 'ADV-82', sources: ['customer-notes'], inputs: SENT_INPUTS } }, async ({ canvasElement }) => {
  const prompt = await waitFor(() => promptOf(canvasElement, FIRST))
  const line = within(prompt).getByRole('group', { name: 'Sent with' })
  await expect(within(line).getByRole('link', { name: 'ADV-82' })).toBeVisible()
  await expect(within(line).getByRole('link', { name: 'Client list notes' })).toBeVisible()
  const count = within(line).getByRole('button', { name: '9 files, Legan couldn’t read 1' })
  await expect(count).toHaveTextContent(/^9 files$/)
  await userEvent.click(count)
  const menu = await waitFor(() => screen.getByRole('menu', { name: 'Files sent with this message' }))
  const items = within(menu).getAllByRole('menuitem')
  await expect(items).toHaveLength(9)
  await expect(within(menu).queryByText(/\.pdf\.txt|\.docx\.txt/)).toBeNull()
  await expect(items.find(i => i.textContent.includes('Board notes.docx'))).toHaveTextContent('Couldn’t read')
  await expect(items.filter(i => i.textContent.includes('Couldn’t read'))).toHaveLength(1)
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('menu', { name: 'Files sent with this message' })).toBeNull())
  await expect(count).toHaveFocus()
  await expect(sentRuns.gets).toEqual([])
})

export const SessionSentWithNothing = sentWithStory('Session sent with nothing', { [SENT_RUN]: { id: SENT_RUN, issue: null, sources: [], inputs: [] } }, async ({ canvasElement }) => {
  await waitFor(() => expect(within(canvasElement).getByText(FIRST)).toBeVisible())
  await expect(within(canvasElement).queryByRole('group', { name: 'Sent with' })).toBeNull()
  await expect(sentRuns.gets).toEqual([])
})

export const SessionSentWithAnswer = sentWithStory('Session sent with, a run started by an answer', { [SENT_RUN]: { id: SENT_RUN, issue: null, sources: [], inputs: [] } }, async ({ canvasElement }) => {
  await waitFor(() => expect(within(canvasElement).getByText(FIRST)).toBeVisible())
  await expect(within(canvasElement).queryByRole('group', { name: 'Sent with' })).toBeNull()
}, { sources: ['customer-notes'] })

export const SessionSentWithRerun = sentWithStory('Session sent with, a rerun keeps its sources', {
  [SENT_RUN]: { id: SENT_RUN, issue: null, sources: ['customer-notes'], inputs: [] },
  [RERUN]: { id: RERUN, issue: null, sources: ['customer-notes'], inputs: [] },
}, async ({ canvasElement }) => {
  const line = await lineUnder(canvasElement, 'Run it again with the same brief.')
  await expect(within(line).getByRole('link', { name: 'Client list notes' })).toBeVisible()
  await expect(within(await lineUnder(canvasElement, FIRST)).getByRole('link', { name: 'Client list notes' })).toBeVisible()
}, { rerun: true })

const READ_STATES: RunFile[] = [
  { fileId: 'file_story_1', path: 'inputs/Board notes.docx', text: 'failed' },
  { fileId: 'file_story_x', path: 'inputs/Old ledger.xls', text: 'unsupported' },
  { fileId: 'file_story_y', path: 'inputs/Shelf photo.jpg', text: 'none' },
  { fileId: 'file_story_0', path: 'inputs/Q4 revenue.xlsx', text: 'ok' },
]

export const SessionSentWithReadStates = sentWithStory('Session sent with, what Legan could read', {
  [SENT_RUN]: { id: SENT_RUN, issue: null, sources: [], inputs: READ_STATES },
}, async ({ canvasElement }) => {
  const line = await lineUnder(canvasElement, FIRST)
  await userEvent.click(within(line).getByRole('button', { name: '4 files, Legan couldn’t read 2' }))
  const menu = await waitFor(() => screen.getByRole('menu', { name: 'Files sent with this message' }))
  const item = (name: string) => within(menu).getAllByRole('menuitem').find(i => i.textContent.includes(name))
  await expect(item('Board notes.docx')).toHaveTextContent('Couldn’t read')
  await expect(item('Old ledger.xls')).toHaveTextContent('Can’t read this kind of file')
  await expect(item('Shelf photo.jpg')).toHaveTextContent('Image')
  await expect(item('Shelf photo.jpg')).not.toHaveTextContent(/read/i)
  await expect(item('Q4 revenue.xlsx')!.textContent.trim()).toBe('Q4 revenue.xlsx')
})

export const SessionSentWithFetchedInputs = sentWithStory('Session sent with, a record without its files', {
  [SENT_RUN]: { id: SENT_RUN, issue: 'ADV-82', sources: ['customer-notes'] },
}, async ({ canvasElement }) => {
  const prompt = await waitFor(() => promptOf(canvasElement, FIRST))
  const line = within(prompt).getByRole('group', { name: 'Sent with' })
  await expect(within(line).getByRole('link', { name: 'Client list notes' })).toBeVisible()
  await waitFor(() => expect(within(line).getByRole('button', { name: '4 files, Legan couldn’t read 2' })).toBeVisible())
  await expect(sentRuns.gets).toEqual([SENT_RUN])
}, { served: { [SENT_RUN]: { id: SENT_RUN, issueId: 'ADV-82', sources: ['customer-notes'], inputs: READ_STATES } } })

export const SessionSentWithOlderRun = sentWithStory('Session sent with, a run from before runs kept their sources', { [SENT_RUN]: { id: SENT_RUN, issue: 'ADV-82', inputs: inputsWith() } }, async ({ canvasElement }) => {
  const line = await lineUnder(canvasElement, FIRST)
  await expect(within(line).getByRole('link', { name: 'Client list notes' })).toBeVisible()
  await expect(within(line).getByRole('button', { name: '9 files, Legan couldn’t read 1' })).toBeVisible()
}, { sources: ['customer-notes'], files: projectFiles('Board notes.docx') })

function OpenSentFiles({ children }: { children: ReactNode }) {
  useEffect(() => {
    let stop = false
    const look = () => {
      if (stop) return
      const count = document.querySelector<HTMLElement>('.ses-sent [aria-haspopup="menu"][aria-expanded="false"]')
      if (count) count.click()
      else setTimeout(look, 50)
    }
    look()
    return () => { stop = true }
  }, [])
  return children
}

export const SessionSentWithFilesOpenStill = sentWithStory('Session sent with, files open, still', {
  [SENT_RUN]: { id: SENT_RUN, issue: 'ADV-82', sources: ['customer-notes'], inputs: READ_STATES },
}, undefined, { decorators: [Story => <OpenSentFiles><Story /></OpenSentFiles>] })

export const SessionSecondResult: Story = {
  ...page('/work', { setup: () => {
    const to = docSession()
    setRun({ saving: true })
    update({ agentRuns: [fixture<AgentRun>({ id: 'run-story-2', state: 'done', files: [{ path: 'report.md', fileId: 'report' }, { path: 'deck.json', fileId: 'slides' }] })] })
    return to + '?pane=details'
  } }),
  name: 'A deck arrives after the document in the same turn',
  beforeEach: forgetSplit,
  play: async ({ canvasElement }) => {
    const slot = await savingSlot(canvasElement)
    await expect(slot).toHaveTextContent('Saving the deck…')
    await expect(slot.closest('.ses-seg')).toHaveTextContent('Land rights memo')
    setRun({ saving: undefined, notKept: true })
    await expect(await notKeptSlot(canvasElement)).toHaveTextContent('The deck wasn’t saved.')
    await waitFor(() => expect(threadStatus(canvasElement)).toHaveTextContent('The deck wasn’t saved.'))
    update(s => ({
      documentVersions: [...s.documentVersions!, fixture<DocumentVersion>({ ...s.documentVersions![0], id: 'deck-late', document: 'deck-run-1', kind: 'deck', title: 'Lease terms', run: 'run-story-2' })],
      agentSessions: s.agentSessions.map(x => x.id === 'story-theme' ? { ...x, documents: ['doc-run-1', 'deck-run-1'] } : x),
    }))
    await waitFor(() => expect(canvasElement.querySelector('.ses-doc.is-not-kept')).toBeNull())
    await expect(threadStatus(canvasElement)).toHaveTextContent(/saved$/)
  },
}

export const SessionSentWithoutTextStill = sentWithStory('Session sent with, files without their text, open, still', {
  [SENT_RUN]: { id: SENT_RUN, issue: null, sources: [], inputs: [
    { fileId: 'file_story_1', path: 'inputs/Board notes.docx', text: 'unread' },
    { fileId: 'file_story_2', path: 'inputs/Pricing 2027.pdf', text: 'waiting' },
    { fileId: 'file_story_0', path: 'inputs/Q4 revenue.xlsx', text: 'ok' },
  ] },
}, undefined, { decorators: [Story => <OpenSentFiles><Story /></OpenSentFiles>] })

export const SessionWaitingForFilesStill: Story = {
  ...page('/work', { setup: () => {
    const to = codeSession({ runs: 2, starting: true })
    update({ agentRuns: [fixture<AgentRun>({ id: 'run-story-2', session: 'story-theme', issue: null, state: 'queued', queuedCause: null, queuedReason: 'Reading files.', sources: [], inputs: [{ fileId: 'file_story_2', path: 'inputs/Pricing 2027.pdf', text: 'waiting' }] })] })
    return to
  } }),
  name: 'Session waiting until a file is read, still',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const callout = await waitingCallout(c, 'Waiting to start')
    await expect(within(callout).getByText('Reading files.')).toBeVisible()
    await expect(within(callout).queryByRole('button', { name: 'Open Router' })).toBeNull()
    await expect(c.getByRole('button', { name: '1 file' })).toBeVisible()
    await expect(c.queryByText('Starting…')).toBeNull()
  },
}
