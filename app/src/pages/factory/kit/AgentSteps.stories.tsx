import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor, within } from 'storybook/test'
import { useState } from 'react'
import type { AgentStep, Blueprint, SpecRevision, SpecVersionContent, WorkAttempt, WorkDelivery, WorkOrder, WorkReview } from '../../../../../shared/index.ts'
import { getState, patch, reset, update, useStore } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { eventsOf } from '../blueprints/events.ts'
import { savedSpecs } from '../demoStore.ts'
import { History } from '../docs/History.tsx'
import { smallProject } from '../home/storyRecords.ts'
import { OrderActivity } from '../work-orders/OrderActivity.tsx'
import { addOrder, startOver } from '../work-orders/samples.ts'

const meta = { title: 'Pages/Factory steps by an agent', id: 'pages-factory-agent-steps', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta
export default meta

type Story = StoryObj<typeof meta>

const LONG_AGENT = 'Assistant for the whole finance department of Northwind Industries and its partners'
const claude = (by: string): AgentStep => ({ by, agent: { id: 'grant-1', name: 'Claude Code' } })
const long = (by: string): AgentStep => ({ by, agent: { id: 'grant-2', name: LONG_AGENT } })
const at = (day: number, time = '03:00') => `2027-01-${day}T${time}:00.000Z`
const nameHere = (id: string) => getState().people.find(p => p.id === id)!.name
const blueprintHere = () => getState().blueprints!.find(one => one.key === 'BP-1')!

const savedBy = (n: number, version: Pick<SpecVersionContent, 'reason' | 'by' | 'agent' | 'textBy'>): SpecVersionContent => {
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
  savedSpecs.set(id, [savedBy(4, { reason: 'saved', ...long('hp'), textBy: long('hp') }), savedBy(3, { reason: 'suggestion', ...claude('hp'), textBy: claude('hp') })])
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
    [by('Suggestion', versions), `Suggested by Claude Code for ${other}, accepted`],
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
