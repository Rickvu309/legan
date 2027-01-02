import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { useState } from 'react'
import type { AgentStep, Blueprint, FactorySuggestion, SpecRevision, SpecVersionContent, WorkAttempt, WorkDelivery, WorkOrder, WorkReview } from '../../../../../shared/index.ts'
import { getState, patch, reset, update, useStore } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { eventsOf } from '../blueprints/events.ts'
import { standIn } from '../api.ts'
import { savedSpecs } from '../demoStore.ts'
import { History } from '../docs/History.tsx'
import { smallProject } from '../home/storyRecords.ts'
import { OnlineChecks } from '../review/OnlineChecks.tsx'
import { attempt, evidence, PASSED, review, showReview } from '../review/fixtures.ts'
import { NewRecordDialog } from '../suggest/NewRecordDialog.tsx'
import { OrderActivity } from '../work-orders/OrderActivity.tsx'
import { addOrder, startOver } from '../work-orders/samples.ts'

const meta = { title: 'Pages/Factory steps by an agent', id: 'pages-factory-agent-steps', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta
export default meta

type Story = StoryObj<typeof meta>

const LONG_AGENT = 'Assistant for the whole finance department of Northwind Industries and its partners'
const claude = (by: string): AgentStep => ({ by, agent: { id: 'grant-1', name: 'Claude Code' } })
const agentOf = (by: string) => ({ agent: claude(by).agent })
const long = (by: string): AgentStep => ({ by, agent: { id: 'grant-2', name: LONG_AGENT } })
const at = (day: number, time = '03:00') => `2027-01-${day}T${time}:00.000Z`
const nameHere = (id: string) => getState().people.find(p => p.id === id)!.name
const blueprintHere = () => getState().blueprints!.find(one => one.key === 'BP-1')!

const savedBy = (n: number, version: Pick<SpecVersionContent, 'reason' | 'by' | 'agent' | 'acceptedBy' | 'textBy'>): SpecVersionContent => {
  const { title, body } = blueprintHere()
  return { title, body, criteria: [], n, mark: `mark-${n}`, session: null, restoredFrom: null, revision: 2, openedAt: at(9 + n), at: at(9 + n), ...version }
}

function setSteps() {
  reset()
  smallProject()
  startOver()
  savedSpecs.clear()
  const { id } = blueprintHere()
  patch('blueprints', id, { createdAt: at(10), createdBy: claude('mv'), textBy: long('hp') } satisfies Partial<Blueprint>)
  savedSpecs.set(id, [savedBy(4, { reason: 'saved', ...long('hp'), textBy: long('hp') }), savedBy(3, { reason: 'suggestion', ...claude('hp'), acceptedBy: 'mv', textBy: claude('hp') })])
  update(s => ({ factoryRevisions: s.factoryRevisions!.map((one): SpecRevision => (one.of === id ? { ...one, ...(one.n === 2 ? long('hp') : claude('mv')), textBy: claude('mv') } : one)) }))
  addOrder('delivered', { createdBy: claude('mv'), readyBy: { ...long('mv'), at: at(10, '05:00') } } satisfies Partial<WorkOrder>)
  update(s => ({
    workAttempts: s.workAttempts!.map((one): WorkAttempt => ({
      ...one, startedBy: one.n === 1 ? claude('mv') : long('hp'),
      ...(one.n === 2 && { press: { id: 'press', state: 'done', at: at(12, '03:20'), startedBy: claude('hp') } as unknown as WorkAttempt['press'] }),
    })),
    workReviews: s.workReviews!.map((one): WorkReview => ({ ...one, ...(one.n === 1 ? claude('mv') : long('mv')) })),
    workDeliveries: [{ id: 'dlv-1', order: 'wor-1', attempt: 'wor-1:2', project: 'invoices', state: 'delivered', startedAt: at(12, '05:00'), endedAt: at(12, '05:10'), startedBy: long('hp') } as unknown as WorkDelivery],
  }))
}

const NONE: never[] = []

function Steps() {
  useState(setSteps)
  const blueprint = useStore(s => s.blueprints)!.find(one => one.key === 'BP-1')!
  const order = useStore(s => s.workOrders)!.find(one => one.key === 'WO-1')!
  const attempts = useStore(s => s.workAttempts) ?? NONE
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  return (
    <main style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))', gap: 32, padding: 16, maxWidth: 1080 }}>
      <section aria-label="Blueprint" style={{ minWidth: 0 }}><History record={blueprint} events={eventsOf(blueprint, { revisions, workOrders: NONE })} /></section>
      <section aria-label="Work order" style={{ minWidth: 0 }}><OrderActivity order={order} attempts={attempts} /></section>
    </main>
  )
}

const cleared = () => () => { reset(); savedSpecs.clear() }

const steps = (doc: Document): [string, string][] => {
  const [me, other] = [nameHere('mv'), nameHere('hp')]
  const rows = (label: string) => within(within(doc.body).getByRole('region', { name: label }))
  const textOf = (label: string) => rows(label).getAllByRole('listitem').map(row => row.textContent.replaceAll(/\s+/g, ' '))
  const versions = rows('Blueprint').getAllByRole('button').map(row => row.textContent.replaceAll(/\s+/g, ' '))
  const by = (text: string, all: string[]) => all.find(one => one.includes(text)) ?? `no row says ${text}`
  const order = textOf('Work order')
  return [
    [by('created the blueprint', textOf('Blueprint')), `Claude Code for ${me}`],
    [by('Autosaved', versions), `${LONG_AGENT} for ${other}`],
    [by('Suggestion', versions), `Suggested by Claude Code for ${other}, accepted by you`],
    [by('approved revision 2', textOf('Blueprint')), `${LONG_AGENT} for ${other}`],
    [by('created the work order', order), `Claude Code for ${me}`],
    [by('made the work order ready', order), `${LONG_AGENT} for ${me}`],
    [by('started attempt 1', order), `Claude Code for ${me}`],
    [by('ran the checks of attempt 2', order), `Claude Code for ${other}`],
    [by('accepted attempt 2', order), `${LONG_AGENT} for ${me}`],
    [by('delivered attempt 2', order), `${LONG_AGENT} for ${other}`],
  ]
}

const showsAll = async (doc: Document) => {
  await waitFor(() => { for (const [row, words] of steps(doc)) expect(row).toContain(words) })
  await expect(doc.documentElement.scrollWidth, 'no name makes the page wider').toBeLessThanOrEqual(doc.documentElement.clientWidth)
}

const SHEET = 'pages-factory-agent-steps--every-step'

export const EveryStep: Story = {
  name: 'Created, changed, suggested, approved, made ready, built, checked, reviewed and delivered each name the agent and the person',
  render: () => <Steps />,
  beforeEach: cleared,
  play: async () => showsAll(document),
}

export const EveryStepOnAPhone: Story = {
  ...inFrame(SHEET, 390, 'Steps by an agent on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, SHEET, found => found.body.textContent.includes('delivered attempt 2'))
    await showsAll(doc)
  },
}

const WAITING = 'pages-factory-agent-steps--waiting-for-approval'
const authorReady = (doc: Document) => [...doc.querySelectorAll('.proplist-row')].find(row => row.textContent.includes('Author'))

export const WaitingForApproval: Story = {
  ...page('/blueprint/BP-1', { setup: () => {
    smallProject()
    savedSpecs.clear()
    patch('blueprints', blueprintHere().id, { revision: null, revisionMark: null, approved: null, createdBy: long('hp'), textBy: long('hp') } satisfies Partial<Blueprint>)
  } }),
  name: 'A blueprint that waits for approval says which agent wrote its text',
  play: async () => {
    await waitFor(() => expect(authorReady(document)).toHaveTextContent(`Text by ${LONG_AGENT} for ${nameHere('hp')}`))
    patch('blueprints', blueprintHere().id, { textBy: { ...long('hp'), edited: true } })
    await waitFor(() => expect(authorReady(document)).toHaveTextContent(`Text by ${LONG_AGENT} for ${nameHere('hp')}, edited since`))
    patch('blueprints', blueprintHere().id, { textBy: undefined })
    await waitFor(() => expect(authorReady(document)).toBeUndefined())
    patch('blueprints', blueprintHere().id, { textBy: long('hp') })
    await waitFor(() => expect(authorReady(document)).toBeVisible())
  },
}

export const WaitingOnAPhone: Story = {
  ...inFrame(WAITING, 390, 'A blueprint by an agent on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, WAITING, authorReady)
    const author = authorReady(doc)!
    await expect(author.scrollHeight, 'the row is as high as its text').toBeLessThanOrEqual(author.clientHeight)
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
  },
}

const UNBROKEN = 'Assistant_for_the_whole_finance_department_of_Northwind_Industries'
const unbroken = (by: string): AgentStep => ({ by, agent: { id: 'grant-3', name: UNBROKEN } })
const online = () => {
  Object.assign(standIn, { reachable: true, waitMs: 0 })
}

const showOrder = () => {
  const press = { id: 'press', state: 'done', at: at(13, '02:30'), startedBy: unbroken('hp') } as unknown as NonNullable<WorkAttempt['press']>
  showReview({
    attempts: [attempt(1, { review: 'rvw-1', startedBy: claude('mv') }), attempt(2, { review: 'rvw-2', startedBy: long('hp'), press })],
    reviews: [review(1, 'changes_requested', unbroken('hp')), review(2, 'accepted', long('hp'))],
    order: { stage: 'delivered', latestDelivery: 'dlv-7' },
  })
  update({ workDeliveries: [{
    id: 'dlv-7', order: 'wor-review', attempt: 'wor-review:2', n: 1, run: 'run-d', state: 'delivered', repository: 'github.com/kestrel/client-portal', branch: 'legan/wo-7-attempt-2', head: 'c70d2e94b1f', error: null, reason: null,
    pullRequest: { url: 'https://github.com/kestrel/client-portal/pull/7', number: 7, title: 'WO-7 Send the reminder', branch: 'legan/wo-7-attempt-2', head: 'c70d2e94b1f', state: 'open', seenAt: at(13, '03:00') },
    startedAt: at(13, '02:50'), endedAt: at(13, '03:00'), startedBy: long('hp'),
  }] })
}

type Row = { says: string }
const agentRow = (doc: Document, { says }: Row) => [...doc.querySelectorAll<HTMLElement>('p')].find(one => one.textContent.replaceAll(/\s+/g, ' ').includes(says))

const seesRows = async (doc: Document, rows: readonly Row[]) => {
  for (const row of rows) {
    const found = await waitFor(() => {
      const one = agentRow(doc, row)
      if (!one) throw new Error(`no row says ${row.says}`)
      return one
    })
    for (const part of [found, ...found.querySelectorAll<HTMLElement>('span, b')]) if (part.clientWidth) await expect(part.scrollWidth, `nothing is cut in “${row.says}”`).toBeLessThanOrEqual(part.clientWidth)
  }
  await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
}

const ORDER_ROWS = () => [
  { says: `Started by ${LONG_AGENT} for ${nameHere('hp')}` },
  { says: `${LONG_AGENT} for ${nameHere('hp')} accepted this` },
  { says: `Delivery started by ${LONG_AGENT} for ${nameHere('hp')}` },
]
const DECIDED_ROWS = () => [
  { says: `Checks started by ${UNBROKEN} for ${nameHere('hp')}` },
  { says: `${LONG_AGENT} for ${nameHere('hp')} accepted this attempt` },
  { says: `Decided by ${UNBROKEN} for ${nameHere('hp')}` },
]
const SUGGESTED_ROWS = () => [{ says: `${LONG_AGENT} for ${nameHere('hp')} suggests 7 changes.` }]

const markIsBeside = async (doc: Document) => {
  const head = agentRow(doc, { says: 'accepted this attempt' })!
  const [mark, words] = [head.querySelector('.fac-mark')!, head.querySelector('b')!].map(one => one.getBoundingClientRect())
  await expect(mark!.right, 'the check stands before the words').toBeLessThanOrEqual(words!.left)
  await expect(mark!.top, 'and on their first line').toBeLessThan(words!.top + 20)
  await expect(mark!.bottom).toBeGreaterThan(words!.top)
}

export const OrderRows: Story = {
  ...page('/work-order/WO-7', { beforeEach: online, setup: showOrder }),
  name: 'A work order names the agent that started an attempt, reviewed it and delivered it',
  play: async () => {
    await seesRows(document, ORDER_ROWS())
  },
}

export const OwnRow: Story = {
  ...OrderRows,
  name: 'A row names the owner by the id of their account',
  play: async () => {
    update(s => ({ session: { ...s.session, account: 'account-of-the-owner' }, workDeliveries: s.workDeliveries!.map(one => ({ ...one, startedBy: long('account-of-the-owner') })) }))
    await seesRows(document, [{ says: `Delivery started by ${LONG_AGENT} for ${nameHere(getState().session.me)}` }])
  },
}

const APPROVED = 'pages-factory-agent-steps--approved-row'
const approvedBy = (step: Partial<AgentStep>) => update(s => ({ factoryRevisions: s.factoryRevisions!.map((one): SpecRevision => (one.of === 'bpr-1' && one.n === 2 ? { ...one, agent: undefined, ...step } : one)) }))
const approvedRow = (doc: Document) => within(doc.body).queryByRole('button', { name: /BP-1, revision 2/ })
const saysWhoApproved = async (doc: Document) => {
  const row = approvedRow(doc)!
  await expect(row).toHaveTextContent(`Approved by ${LONG_AGENT} for ${nameHere('hp')}`)
  await expect(row.scrollWidth, 'nothing is cut').toBeLessThanOrEqual(row.clientWidth)
  await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
}

export const ApprovedRow: Story = {
  ...page('/work-order/WO-7', { beforeEach: online, setup: () => {
    showOrder()
    approvedBy(long('hp'))
  } }),
  name: 'A work order names the agent that approved its blueprint',
  play: async () => {
    await waitFor(() => expect(approvedRow(document)).toBeVisible())
    await saysWhoApproved(document)
    approvedBy({})
    await waitFor(() => expect(approvedRow(document)).not.toHaveTextContent('Approved by'))
    approvedBy(long('hp'))
  },
}

export const ApprovedRowOnAPhone: Story = {
  ...inFrame(APPROVED, 390, 'Who approved the blueprint of a work order, on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, APPROVED, approvedRow)
    await saysWhoApproved(doc)
  },
}

export const DecidedRows: Story = {
  ...page('/work-order/WO-7/review', { beforeEach: online, setup: showOrder }),
  name: 'A review names the agent that ran the checks and decided, and the check stays beside the words',
  play: async () => {
    await seesRows(document, DECIDED_ROWS())
    await markIsBeside(document)
  },
}

export const SuggestedRows: Story = {
  ...page('/requirement/REQ-8', { beforeEach: online, setup: () => update(s => ({ factorySuggestions: s.factorySuggestions!.map(one => ({ ...one, session: null, run: null, from: long('hp') })) })) }),
  name: 'A suggestion in the text names the agent that wrote it',
  play: async () => seesRows(document, SUGGESTED_ROWS()),
}

const suggested = (): FactorySuggestion => ({
  id: 'sug-new', project: 'invoices', session: null, run: null, from: long('hp'), kind: 'requirement', of: null, why: 'Nothing says this yet.', state: 'open', made: null, at: at(12), updatedAt: at(12), decidedAt: null, changes: [],
  record: { title: 'Stop reminders for paid invoices', body: [{ id: 'p', type: 'p', text: 'Nobody gets a reminder after paying.' }], criteria: [] },
})

export const NewRecord: Story = {
  name: 'The dialog of a suggested record names the agent that wrote it',
  beforeEach: cleared,
  render: () => <main><p>One suggestion waits.</p><NewRecordDialog suggestion={suggested()} decide={() => {}} close={() => {}} /></main>,
  play: async () => seesRows(document, [{ says: `Suggested by ${LONG_AGENT} for ${nameHere('hp')}` }]),
}

const waitingFor = (project: string, kind: FactorySuggestion['kind'], ...names: AgentStep[]) => () => update({
  factorySuggestions: names.map((from, n): FactorySuggestion => ({
    ...suggested(), id: `sug-${n}`, project, kind, from,
    record: { title: ['Stop reminders for paid invoices', 'Say who sent a reminder'][n] ?? `Send reminder ${n} to clients in the language they wrote to us in`, body: [{ id: 'p', type: 'p', text: 'Nobody gets a reminder after paying.' }], criteria: [] },
  })),
})

const boxOf = (doc: Document, by: string) => within(doc.body).getByRole('region', { name: `Suggestions from ${by}` })

export const NewInTheList: Story = {
  ...page('/requirement/REQ-1', { setup: () => { smallProject(); waitingFor('invoices', 'requirement', claude('mv'), claude('mv'))() } }),
  name: 'New requirements that a connected agent suggested wait above the list, and are opened, created and rejected there',
  play: async () => {
    const box = await waitFor(() => boxOf(document, 'Claude Code'))
    await expect(within(box).getByRole('button', { name: '2 suggestions from Claude Code' })).toBeVisible()
    await userEvent.click(within(box).getByRole('button', { name: /^Stop reminders for paid invoices/ }))
    const dialog = await waitFor(() => within(document.body).getByRole('dialog'))
    await expect(dialog.textContent.replaceAll(/\s+/g, ' ')).toContain(`Suggested by Claude Code for ${nameHere('mv')}`)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create requirement' }))
    await waitFor(() => expect(getState().requirements!.map(({ title }) => title)).toContain('Stop reminders for paid invoices'))
    await userEvent.click(await waitFor(() => within(boxOf(document, 'Claude Code')).getByRole('button', { name: 'Reject new requirement Say who sent a reminder' })))
    await waitFor(() => expect(within(document.body).queryByRole('region', { name: /^Suggestions from/ })).toBeNull())
    await expect(getState().factorySuggestions!.map(({ state }) => state)).toEqual(['accepted', 'rejected'])
  },
}

export const NewWaits: Story = {
  ...page('/requirement/REQ-1', { setup: () => { smallProject(); waitingFor('invoices', 'requirement', claude('mv'), claude('mv'))() } }),
  name: 'Two new requirements by one agent wait above the list',
  play: async () => { await waitFor(() => expect(boxOf(document, 'Claude Code')).toBeVisible()) },
}

export const NewInAnEmptyList: Story = {
  ...page('/factory/onboarding/requirements', { setup: waitingFor('onboarding', 'requirement', long('hp')) }),
  name: 'A new requirement by an agent waits where there are no requirements yet',
  play: async () => { await waitFor(() => expect(boxOf(document, LONG_AGENT)).toBeVisible()) },
}

export const NewWorkOrders: Story = {
  ...page('/factory/invoices/work-orders', { setup: () => { smallProject(); waitingFor('invoices', 'workOrder', claude('mv'), long('hp'))() } }),
  name: 'New work orders by two agents wait above the work orders',
  play: async () => {
    await waitFor(() => expect(boxOf(document, 'agents')).toBeVisible())
    const box = within(boxOf(document, 'agents'))
    for (const name of ['Claude Code', LONG_AGENT]) {
      await expect(box.getByRole('button', { name: new RegExp(`^Accept new work order .* from ${name}$`) })).toBeEnabled()
      await expect(box.getByRole('button', { name: new RegExp(`^Reject new work order .* from ${name}$`) })).toBeEnabled()
    }
  },
}

export const NewOnAPhone: Story = {
  ...inFrame('pages-factory-agent-steps--new-in-an-empty-list', 390, 'A new requirement by an agent on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-agent-steps--new-in-an-empty-list', found => within(found.body).queryByRole('region', { name: /^Suggestions from/ }))
    const [bounds, frame] = [boxOf(doc, LONG_AGENT).getBoundingClientRect(), doc.documentElement.clientWidth]
    await expect(bounds.right, 'a long name stays inside the box').toBeLessThanOrEqual(frame)
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(frame)
  },
}

export const EightWait: Story = {
  ...page('/factory/invoices/requirements', { setup: () => { smallProject(); waitingFor('invoices', 'requirement', ...Array.from({ length: 8 }, () => long('hp')))() } }),
  name: 'Eight new requirements by an agent wait above the list',
  play: async () => { await waitFor(() => expect(boxOf(document, LONG_AGENT)).toBeVisible()) },
}

export const EightOnAPhone: Story = {
  ...inFrame('pages-factory-agent-steps--eight-wait', 390, 'Eight new requirements by an agent on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-agent-steps--eight-wait', found => within(found.body).queryByRole('region', { name: /^Suggestions from/ }))
    const box = boxOf(doc, LONG_AGENT)
    const list = within(box).getByRole('list')
    await expect(list.scrollHeight, 'the list is long enough to scroll').toBeGreaterThan(list.clientHeight)
    const edge = list.getBoundingClientRect().left + list.clientWidth
    const out = [...list.querySelectorAll<HTMLElement>('*')].filter(one => one.getBoundingClientRect().right > edge).map(one => `${one.tagName} ${one.getAttribute('class')} ${one.getBoundingClientRect().right - edge}`)
    await expect([list.scrollWidth - list.clientWidth, out]).toEqual([0, []])
    await expect(box.getBoundingClientRect().top - doc.querySelector('.panel-head')!.getBoundingClientRect().bottom, 'the box stands clear of the header').toBeGreaterThanOrEqual(8)
  },
}

function ChecksAndReview() {
  useState(() => {
    setSteps()
    const { id } = blueprintHere()
    update(s => ({ factoryRevisions: s.factoryRevisions!.map((one): SpecRevision => (one.of === id && one.n === 2 ? { ...one, cause: 'proposal', by: 'mv', agent: undefined, textBy: undefined, at: at(10), approved: { ...long('hp'), at: at(11) } } : one)) }))
  })
  const blueprint = useStore(s => s.blueprints)!.find(one => one.key === 'BP-1')!
  const press = { id: 'press', run: 'run-press', state: 'done', at: at(12), startedBy: long('hp') } as unknown as NonNullable<WorkAttempt['press']>
  const checked = attempt(1, { press, evidence: evidence({ checks: [...PASSED, { name: 'Payments', command: 'npm run test:payments', status: 'passed', exitCode: 0, durationMs: 9000, log: null, online: true }] }) })
  return (
    <main style={{ display: 'grid', gap: 32, padding: 16, maxWidth: 520 }}>
      <OnlineChecks attempt={checked} />
      <History record={blueprint} events={NONE} />
    </main>
  )
}

export const InternetChecksAndReview: Story = {
  name: 'The checks with the internet name who started them, and a revision from a review names who approved it',
  beforeEach: cleared,
  render: () => <ChecksAndReview />,
  play: async () => {
    await seesRows(document, [{ says: `Started by ${LONG_AGENT} for ${nameHere('hp')}` }])
    await waitFor(() => expect(document.body.textContent.replaceAll(/\s+/g, ' ')).toMatch(new RegExp(`Approved by ${LONG_AGENT} for ${nameHere('hp')}, (11 Jan|Jan 11)\\. From a review, (10 Jan|Jan 10)`)))
  },
}

const FRAMES = [['order-rows', ORDER_ROWS], ['decided-rows', DECIDED_ROWS], ['suggested-rows', SUGGESTED_ROWS]] as const

export const SmallRows: Story = {
  name: 'The small rows of a work order, a review and a suggestion name the agent and the person at phone width',
  render: () => <div style={{ display: 'flex', gap: 16, width: 'max-content' }}>{FRAMES.map(([id]) => <iframe key={id} title={id} src={`iframe.html?id=pages-factory-agent-steps--${id}&viewMode=story`} style={{ display: 'block', width: 390, height: 1600, border: 0 }} />)}</div>,
  play: async ({ canvasElement }) => {
    for (const [i, [id, rows]] of FRAMES.entries()) {
      const doc = await waitFor(() => {
        const found = canvasElement.querySelectorAll('iframe')[i]?.contentDocument
        if (!found || rows().some(row => !agentRow(found, row))) throw new Error(`${id} is not ready`)
        return found
      }, { timeout: 12_000 })
      await seesRows(doc, rows())
      if (id === 'decided-rows') await markIsBeside(doc)
    }
  },
}

export const AskedByAgent: Story = {
  ...page('/work-order/WO-7/review', { beforeEach: online, setup: () => showReview({
    attempts: [attempt(1, { review: 'rvw-1' }), attempt(2, { review: null })],
    reviews: [review(1, 'changes_requested', claude('hp'))],
    order: { stage: 'review' },
  }) }),
  name: 'A review says which agent asked for changes before',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText('Claude Code asked for you after attempt 1')).toBeVisible())
    await expect(within(canvasElement).queryByText(/You asked/)).toBeNull()
    update(s => ({ workReviews: s.workReviews!.map(one => ({ ...one, agent: undefined })) }))
    await waitFor(() => expect(within(canvasElement).getByText('You asked after attempt 1')).toBeVisible())
  },
}

export const GivenByAgent: Story = {
  ...page('/work-order/WO-7', { beforeEach: online, setup: () => showReview({
    attempts: [attempt(1, { review: 'rvw-1' }), attempt(2, { review: null, feedback: [{ attempt: 1, note: 'Send one reminder.', unmet: [], ...agentOf('hp') }] })],
    reviews: [review(1, 'changes_requested', claude('hp'))],
    order: { stage: 'review' },
  }) }),
  name: 'An attempt says which agent asked for its changes',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText('Claude Code asked for you after attempt 1')).toBeVisible())
  },
}

export const CanceledByAgent: Story = {
  ...page('/work-order/WO-1', { setup: () => {
    startOver()
    addOrder('canceled', { canceledBy: claude('hp') })
  } }),
  name: 'A canceled work order names the agent that canceled it',
  play: async ({ canvasElement }) => {
    const next = within(await within(canvasElement).findByRole('region', { name: 'Next step' }))
    await waitFor(() => expect(next.getByText(/canceled this work order/)).toHaveTextContent(`Claude Code for ${nameHere('hp')} canceled this work order.`))
    update(s => ({ workOrders: s.workOrders!.map(one => ({ ...one, canceledBy: undefined })) }))
    await waitFor(() => expect(next.getByText('You canceled this work order.')).toBeVisible())
  },
}

function OldVersions() {
  useState(() => {
    setSteps()
    savedSpecs.set(blueprintHere().id, [savedBy(2, { reason: 'suggestion', by: 'legan', acceptedBy: 'hp' }), savedBy(1, { reason: 'suggestion', by: 'legan' })])
  })
  return <main><History record={blueprintHere()} events={NONE} /></main>
}

export const OldSuggestions: Story = {
  render: () => <OldVersions />,
  beforeEach: cleared,
  name: 'A suggestion saved before Legan kept who accepted it names nobody',
  play: async ({ canvasElement }) => {
    const rows = await within(canvasElement).findAllByRole('button', { name: /Legan’s suggestion/ })
    await expect(rows.map(row => /Accepted by (.+?)(?:$| ·|,)/.test(row.textContent))).toEqual([true, false])
  },
}
