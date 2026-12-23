import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { ListTools, NothingFound, type ListToolsProps } from './ListTools.tsx'
import { listCount, type ListNoun } from './listCount.ts'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { FilterPanel } from '../../overlays/FilterPanel/FilterPanel.tsx'
import { Row } from '../Row/Row.tsx'

const ORDERS: ListNoun = { one: 'work order', many: 'work orders' }
const FEEDBACK: ListNoun = { one: 'piece of feedback', many: 'pieces of feedback', mass: 'feedback' }
const NAMES = ['Keep card details for the next invoice', 'Add a pay button to overdue invoices', 'Say why a payment did not go through']
const STAGES = [{ id: 'ready', label: 'Ready' }, { id: 'review', label: 'In review' }]
const VIEWS = [{ id: 'table', label: 'Table', icon: 'details' }, { id: 'board', label: 'Board', icon: 'views' }]

function List({ noun = ORDERS, width, full = true, onSearch }: { noun?: ListNoun, width?: number, full?: boolean, onSearch?: (text: string) => void }) {
  const [search, setSearch] = useState('')
  const [stage, setStage] = useState<string[]>([])
  const [view, setView] = useState('table')
  const shown = NAMES.filter((name, i) => name.toLowerCase().includes(search.toLowerCase()) && (!stage.length || stage.includes(STAGES[i % 2]!.id)))
  const more: Partial<ListToolsProps> = full ? {
    saved: <IconButton kind="secondary" icon="star" label="Saved views" />,
    view: { value: view, options: VIEWS, onChange: setView },
    end: <IconButton kind="secondary" icon="copy" label="Copy as text" />,
  } : {}
  return (
    <main style={{ width, maxWidth: '100%' }}>
      <ListTools noun={noun} search={search} onSearch={text => { setSearch(text); onSearch?.(text) }} filtersOn={stage.length ? 1 : 0} {...more}
        panel={at => <FilterPanel {...at} filters={[{ id: 'stage', label: 'Stage', icon: 'dashedCircle', options: STAGES, values: stage, onChange: setStage }]} onClear={() => setStage([])} />} />
      {shown.length ? shown.map(name => <Row key={name} title={name} />) : <NothingFound noun={noun} onClear={() => { setSearch(''); setStage([]) }} />}
      <p style={{ margin: 0, padding: 'var(--space-3)', color: 'var(--caption)', fontSize: 'var(--text-xs)' }}>{listCount(shown.length, NAMES.length, noun)}</p>
    </main>
  )
}

const meta = {
  title: 'Organisms/Layout/List tools',
  id: 'layout-list-tools',
  component: ListTools,
  subcomponents: { NothingFound },
  args: { noun: ORDERS, search: '', onSearch: fn(), filtersOn: 0 },
  argTypes: {
    noun: { control: false, table: { type: { summary: '{ one, many, mass? }' } }, description: 'What the list holds. Give mass to a word without a plural, such as feedback.' },
    search: { control: 'text', description: 'The search text.' },
    onSearch: { description: 'Called with each new text, and with an empty one when it is cleared.' },
    filtersOn: { control: 'number', description: 'How many filters are on. Shown on the button and read out.' },
    panel: { control: false, table: { type: { summary: '({ anchor, onClose }) => ReactNode' } }, description: 'Draws the FilterPanel while it is open. Leave it out and there is no button.' },
    saved: { control: false, table: { type: { summary: 'ReactNode | ((narrow) => ReactNode)' } }, description: 'The saved views button, after the filters.' },
    view: { control: false, table: { type: { summary: '{ value, options, onChange }' } }, description: 'A view switch at the end. It shows only icons when the row is narrow.' },
    end: { control: false, description: 'Buttons after the view switch, such as Export.' },
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'The row over a list: search, display and filters, saved views, a view switch and the page\'s own buttons. / moves to the search and F opens the filters. Escape clears the search, and a second Escape leaves it. Use NothingFound where the list has no match and listCount for the line under it.' } } },
  render: ({ onSearch }) => <List onSearch={onSearch} />,
} satisfies Meta<typeof ListTools>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Keys: Story = {
  play: async ({ canvasElement, args }) => {
    const field = within(canvasElement).getByRole('searchbox', { name: 'Search work orders' })
    await userEvent.keyboard('/')
    await expect(field).toHaveFocus()
    await expect(field).toHaveValue('')
    await userEvent.keyboard('pay')
    await expect(args.onSearch).toHaveBeenLastCalledWith('pay')
    await userEvent.keyboard('{Escape}')
    await expect(field).toHaveValue('')
    await expect(field).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect(field).not.toHaveFocus()
    await userEvent.keyboard('f')
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Display and filters' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  },
}

export const NothingMatches: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const field = c.getByRole('searchbox', { name: 'Search work orders' })
    await userEvent.type(field, 'zzzz')
    await expect(c.getByText('No work orders match')).toBeVisible()
    await expect(c.getByText('0 of 3 work orders')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Clear search' }).getBoundingClientRect().right).toBeLessThan(field.getBoundingClientRect().right)
    await userEvent.click(c.getByRole('button', { name: 'Clear search and filters' }))
    await expect(field).toHaveValue('')
    await expect(field).toHaveFocus()
    await expect(c.getByText('3 work orders')).toBeVisible()
  },
}

export const WordWithoutAPlural: Story = {
  render: () => <List noun={FEEDBACK} full={false} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(c.getByRole('searchbox', { name: 'Search feedback' }), 'zzzz')
    await expect(c.getByText('No feedback matches')).toBeVisible()
    await expect(c.getByText('0 of 3 pieces of feedback')).toBeVisible()
  },
}

export const FiltersOn: Story = {
  render: args => <ListTools {...args} filtersOn={2} panel={() => null} />,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('button', { name: 'Display and filters, 2 on' })).toBeVisible()
  },
}

export const Narrow: Story = {
  render: () => <List width={320} />,
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement).getByRole('group', { name: /^Search work orders/ })
    await expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth)
    await expect(within(bar).getByRole('radio', { name: 'Board' })).toBeVisible()
  },
}
