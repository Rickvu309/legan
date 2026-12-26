import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { useState } from 'react'
import type { Block, DecideResult, FactorySuggestion } from '../../../../../shared/index.ts'
import { Button } from '../../../design-system/index.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { getState, reset, update, useStore } from '../../../lib/store.ts'
import { factoryApi, standIn } from '../api.ts'
import { editRecord } from '../kit/useEdits.ts'
import { SuggestionBox } from './SuggestionBox.tsx'
import { decide, undo, useNewSuggestions, useOpenCounts, useSuggestions, withChanges } from './index.ts'

const PROJECT = 'invoices'
const ID = 'rqm-story'
const AT = '2027-01-12T03:00:00.000Z'
const para = (id: string, text: string): Block => ({ id, type: 'p', text })
const open = { state: 'open', decidedAt: null } as const

const suggestion: FactorySuggestion = {
  id: 'sug-story', project: PROJECT, session: 'ses-story', run: 'run-story', kind: 'requirement', of: ID, why: 'It was unclear.', state: 'open', record: null, made: null, at: AT, updatedAt: AT, decidedAt: null,
  changes: [
    { ...open, id: 'chg-1', part: 'body', before: para('a', 'Clients pay late.'), after: para('a', 'One client in ten pays late.'), follows: null },
    { ...open, id: 'chg-2', part: 'body', before: null, after: para('c', 'Finance stops calling them.'), follows: 'b' },
    { ...open, id: 'chg-3', part: 'body', before: para('b', 'We wrote this first.'), after: para('b', 'The agent rewrote this.'), follows: null },
  ],
}

const seed = () => {
  reset()
  const requirement = { id: ID, key: 'REQ-90', project: PROJECT, title: 'Remind clients', body: [para('a', 'Clients pay late.'), para('b', 'A person edited this since.')], criteria: [], revision: null, revisionMark: null, createdAt: AT }
  update(s => ({ requirements: [...s.requirements ?? [], requirement], factorySuggestions: [suggestion] }))
}

function Changes() {
  const record = useStore(s => s.requirements?.find(r => r.id === ID))
  const { changes } = useSuggestions('requirement', ID)
  const count = useOpenCounts(PROJECT).get(ID) ?? 0
  const fresh = useNewSuggestions(PROJECT, 'requirement').length
  const [results, setResults] = useState<DecideResult[]>([])
  if (!record) return null
  const accept = () => void decide('accept', changes.map(({ change }) => ({ suggestion: suggestion.id, changes: [change.id] }))).then(setResults)
  return (
    <div style={{ padding: 24 }}>
      <p>{count} open, {changes.filter(item => item.fit === 'stale').length} outdated, {fresh} new</p>
      <ol aria-label="Text">
        {withChanges(record, changes).map((row, i) => {
          const block = row.state === 'same' ? row.item : row.state === 'removed' ? row.before : row.after
          return <li key={i}>{row.state}: {'text' in block ? block.text : ''}</li>
        })}
      </ol>
      <Button onClick={accept}>Accept 3 changes to Remind clients</Button>
      <Button disabled={!results.length} onClick={() => void undo(results)}>Undo</Button>
    </div>
  )
}

const meta = { title: 'Pages/Factory suggestions', id: 'pages-factory-suggestions', tags: ['!autodocs'], component: Changes, parameters: { controls: { disable: true } } } satisfies Meta<typeof Changes>
export default meta

export const AcceptKeepsNewerText: StoryObj<typeof meta> = {
  name: 'Accepting everything keeps a paragraph the person edited since',
  beforeEach: () => { seed(); return () => reset() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('3 open, 1 outdated, 0 new')).toBeVisible()
    const rows = () => within(canvas.getByRole('list', { name: 'Text' })).getAllByRole('listitem').map(row => row.textContent)
    await expect(rows()).toEqual(['changed: One client in ten pays late.', 'same: A person edited this since.', 'added: Finance stops calling them.'])
    await userEvent.click(canvas.getByRole('button', { name: 'Accept 3 changes to Remind clients' }))
    await waitFor(() => expect(canvas.getByText('1 open, 1 outdated, 0 new')).toBeVisible())
    await expect(getState().requirements?.find(r => r.id === ID)?.body.map(block => 'text' in block ? block.text : '')).toEqual(['One client in ten pays late.', 'A person edited this since.', 'Finance stops calling them.'])
  },
}

export const UndoBringsBothBack: StoryObj<typeof meta> = {
  name: 'Undo brings back the text and the suggestions',
  beforeEach: () => { seed(); return () => reset() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const before = getState().requirements?.find(r => r.id === ID)?.body
    await userEvent.click(canvas.getByRole('button', { name: 'Accept 3 changes to Remind clients' }))
    await waitFor(() => expect(canvas.getByText('1 open, 1 outdated, 0 new')).toBeVisible())
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Undo' })).toBeEnabled())
    await userEvent.click(canvas.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(canvas.getByText('3 open, 1 outdated, 0 new')).toBeVisible())
    await expect(getState().requirements?.find(r => r.id === ID)?.body).toEqual(before)
  },
}

export const FocusedRowSaysWhatItIs: StoryObj<typeof meta> = {
  name: 'A row in focus still says what it is and how many changes it has',
  beforeEach: () => {
    seed()
    const record = { title: 'Send one reminder', body: [], criteria: [], outOfScope: '', blockedBy: [] }
    update({ factorySuggestions: [suggestion, { ...suggestion, id: 'sug-new', kind: 'workOrder', of: null, changes: [], record }] })
    return () => reset()
  },
  parameters: { layout: 'fullscreen' },
  render: () => <main style={{ maxWidth: 400, padding: 'var(--space-4)' }}><SuggestionBox session="ses-story" /></main>,
  play: async ({ canvasElement }) => {
    const [text, order] = within(canvasElement).getAllByRole('listitem').map(row => within(row).getAllByRole('button')[0]!)
    text!.focus()
    await expect(text).toHaveAccessibleName(/Remind clients.*1 of 3 outdated$/)
    order!.focus()
    await expect(order).toHaveAccessibleName(/Send one reminder.*New work order$/)
  },
}

const decideIds: string[] = []
const firstUnanswered = () => {
  seed()
  const all = factoryApi()
  const before = all.decideSuggestions
  decideIds.length = 0
  all.decideSuggestions = async input => {
    decideIds.push(input.requestId)
    if (decideIds.length === 1) throw new ApiError({ code: 'internal', message: '', status: 502 })
    return before(input)
  }
  return () => {
    all.decideSuggestions = before
    standIn.reachable = true
    reset()
  }
}

export const DecideUnanswered: StoryObj<typeof meta> = {
  name: 'Accepting without an answer points to the suggestions, and asks again with the same id',
  beforeEach: firstUnanswered,
  parameters: { layout: 'fullscreen' },
  render: () => <main style={{ maxWidth: 400, padding: 'var(--space-4)' }}><SuggestionBox session="ses-story" /></main>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const accept = canvas.getByRole('button', { name: 'Accept 3 changes to Remind clients' })
    await userEvent.click(accept)
    await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('No answer from Legan. Look at the suggestions before you try again.'))
    standIn.reachable = false
    editRecord('requirements', ID, { title: 'Remind clients early' })
    await waitFor(() => expect(accept).toBeEnabled())
    await userEvent.click(accept)
    await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('Legan can’t be reached. Nothing changed. Try again when you’re online.'))
    await expect(decideIds).toHaveLength(1)
    standIn.reachable = true
    await waitFor(() => expect(accept).toBeEnabled())
    await userEvent.click(accept)
    await waitFor(() => expect(decideIds).toHaveLength(2))
    await expect(decideIds[0]).toBe(decideIds[1])
    await waitFor(() => expect(getState().requirements?.find(one => one.id === ID)?.body.some(block => 'text' in block && block.text === 'One client in ten pays late.')).toBe(true))
  },
}
