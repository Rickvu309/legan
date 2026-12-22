import type { Decorator, Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { EmptyState, EmptyChord, type EmptyStateProps } from './EmptyState.tsx'
import { EmptyIllustration, EMPTY_ILLUSTRATIONS } from './EmptyIllustrations.tsx'
import { Button } from '../../actions/Button/Button.tsx'
import { useHotkey } from '../../../hooks/useHotkey.ts'

interface FillAction {
  label?: string
  chord?: string[]
  hotkey?: string
  created: string
}

interface FillProps extends EmptyStateProps {
  actions?: FillAction[]
}

function Fill({ actions = [], ...props }: FillProps) {
  const [created, setCreated] = useState<string[]>([])
  const empty = !created.length
  const add = (name: string) => setCreated(list => [...list, name])
  const shortcuts = actions.filter(a => a.hotkey || a.chord)
  const labelled = actions.filter(a => a.label)
  return (
    <>
      {shortcuts.map((a, i) => <Shortcut key={i} keys={a.hotkey ?? a.chord!.join(' ').toLowerCase()} enabled={empty} run={() => add(a.created)} />)}
      {empty ? (
        <EmptyState {...props} action={labelled[0] && (
          <Button kind="primary" onClick={() => add(labelled[0]!.created)}
            aria-keyshortcuts={labelled[0].chord?.length === 1 ? labelled[0].chord[0] : undefined}>
            {labelled[0].label}{labelled[0].chord && <EmptyChord keys={labelled[0].chord} />}
          </Button>
        )} />
      ) : (
        <div style={{ display: 'grid', gap: 'var(--space-3)', justifyItems: 'start', maxWidth: 360, margin: '0 auto', padding: 'var(--space-10) var(--space-4)' }}>
          <ul aria-label="Created" style={{ alignSelf: 'stretch', margin: 0, padding: 'var(--space-1) 0', listStyle: 'none', borderRadius: 'var(--r-card)', boxShadow: 'inset 0 0 0 .7px var(--rule)' }}>
            {created.map((name, i) => <li key={i} style={{ padding: 'var(--space-1-5) var(--space-3)', fontSize: 'var(--text-sm)', color: 'var(--heading)' }}>{name}</li>)}
          </ul>
          <Button size="sm" onClick={() => setCreated([])}>Show empty state</Button>
        </div>
      )}
    </>
  )
}

interface ShortcutProps {
  keys: string
  enabled: boolean
  run: () => void
}

function Shortcut({ keys, enabled, run }: ShortcutProps) {
  useHotkey(keys, run, { enabled })
  return null
}

const issueActions: FillAction[] = [{ label: 'Create new issue', chord: ['C'], created: 'Untitled issue' }]

const frame = (width?: number): Decorator => Story => (
  <div data-frame style={{ display: 'grid', width: width ?? '100%', maxWidth: '100%', minHeight: 440, margin: '0 auto', overflowX: 'auto', background: 'var(--panel)', boxShadow: width ? 'inset 0 0 0 .7px var(--rule)' : undefined }}>
    <Story />
  </div>
)

async function expectFits(canvasElement: HTMLElement) {
  const box = canvasElement.querySelector('[data-frame]')!
  await expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth)
  const edge = box.getBoundingClientRect()
  for (const el of box.querySelectorAll('h2, p, .btn, .empty-art')) {
    const r = el.getBoundingClientRect()
    await expect(r.left).toBeGreaterThanOrEqual(edge.left + 15.5)
    await expect(r.right).toBeLessThanOrEqual(edge.right - 15.5)
  }
}

const parts = (canvasElement: HTMLElement) => [...canvasElement.querySelector('[data-frame]')!.querySelectorAll('.empty-art, h2, p, .btn')].map(el => el.getBoundingClientRect())

async function expectOneAxis(canvasElement: HTMLElement) {
  const frame = canvasElement.querySelector('[data-frame]')!.getBoundingClientRect()
  const axis = frame.left + frame.width / 2
  for (const r of parts(canvasElement)) await expect(Math.abs(r.left + r.width / 2 - axis)).toBeLessThanOrEqual(1)
}

async function expectOneEdge(canvasElement: HTMLElement) {
  const [first, ...rest] = parts(canvasElement)
  for (const r of rest) await expect(Math.abs(r.left - first!.left)).toBeLessThanOrEqual(1)
}

const meta = {
  title: 'Molecules/Feedback/Empty state',
  id: 'components-feedback-empty-state',
  component: EmptyState,
  args: {
    illustration: 'issues',
    variant: 'feature',
    title: 'Active issues',
    text: 'Issues in Todo or In Progress show up here.',
  },
  argTypes: {
    illustration: { control: 'select', options: [undefined, ...Object.keys(EMPTY_ILLUSTRATIONS)], description: 'A drawing name, or any node. Without one the block is text only.', table: { type: { summary: 'string | ReactNode' } } },
    variant: { control: 'inline-radio', options: ['feature', 'compact', 'inline'], description: 'feature: drawing, title, body and actions, for a full page. compact: a caption centered in its pane, with or without a drawing. inline: one quiet muted line inside a section, never a drawing.' },
    title: { description: 'Two to four words. In compact and inline, the caption.' },
    text: { description: 'One muted line, under about 60 characters, that says what fills this place.' },
    action: { control: false, description: 'One button that fills it. In inline, a small secondary button after the line.', table: { type: { summary: 'ReactNode' } } },
    secondaryText: { control: false, table: { disable: true } },
    children: { control: false, table: { disable: true } },
    after: { control: false, table: { disable: true } },
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'One empty state for every page: a drawing, a title, one muted line and at most one button. Size it to the space: feature (drawing, title, line, button on one left edge) for a full page; text only (centred on one axis) for a not-found page or a page column; compact (a centered caption, drawing optional) for a pane or side panel; inline (one muted line, no drawing) for a section inside a page, a menu or a popover. Without an illustration or variant it is text only, and it never draws an icon tile. In these stories each action creates a record, and its shortcut does the same.' } } },
  decorators: [frame()],
} satisfies Meta<typeof EmptyState>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {
  render: args => <Fill {...args} actions={issueActions} />,
}

export const ActiveIssues: Story = {
  render: args => <Fill {...args} actions={issueActions} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('img', { name: 'Issue status discs' })).toBeInTheDocument()
    await expectOneEdge(canvasElement)
    await userEvent.click(c.getByRole('button', { name: /Create new issue/ }))
    await expect(c.getByRole('listitem')).toHaveTextContent('Untitled issue')
    await userEvent.click(c.getByRole('button', { name: 'Show empty state' }))
    await expect(c.getByRole('heading', { name: 'Active issues' })).toBeInTheDocument()
    await userEvent.keyboard('c')
    await waitFor(() => expect(c.getByRole('listitem')).toHaveTextContent('Untitled issue'))
    await userEvent.click(c.getByRole('button', { name: 'Show empty state' }))
  },
}

export const Initiatives: Story = {
  args: {
    illustration: 'initiatives',
    title: 'Initiatives',
    text: 'Group the projects behind one firm-wide goal.',
  },
  render: args => <Fill {...args} actions={[{ label: 'Create new initiative', chord: ['N', 'I'], created: 'Untitled initiative' }]} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.keyboard('ni')
    await waitFor(() => expect(c.getByRole('listitem')).toHaveTextContent('Untitled initiative'))
    await userEvent.click(c.getByRole('button', { name: 'Show empty state' }))
  },
}

export const Views: Story = {
  args: {
    illustration: 'views',
    title: 'Views',
    text: 'Save a set of filters to see only the issues you need.',
  },
  render: args => <Fill {...args} actions={[{ label: 'Create new view', created: 'Untitled view' }, { hotkey: 'alt+v', created: 'Saved view' }]} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.keyboard('{Alt>}v{/Alt}')
    await waitFor(() => expect(c.getByRole('listitem')).toHaveTextContent('Saved view'))
    await userEvent.click(c.getByRole('button', { name: 'Show empty state' }))
  },
}

export const ReviewsCompact: Story = { args: { illustration: 'reviews', variant: 'compact', title: 'Nothing to review', text: undefined } }
export const ReviewsCount: Story = { args: { illustration: 'reviewStack', variant: 'compact', title: '3 reviews', text: undefined } }

export const InboxCompact: Story = { args: { illustration: 'inbox', variant: 'compact', title: 'No notification selected', text: undefined } }

export const SearchCompact: Story = { args: { illustration: 'search', variant: 'compact', title: 'Search', text: 'Find issues, projects, initiatives, documents, and reviews' } }

export const CompactTextOnly: Story = {
  name: 'Compact, text only',
  args: { illustration: undefined, variant: 'compact', title: 'No review selected', text: 'Pick a review from the list to read it here' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByText('No review selected')).toBeInTheDocument()
    await expect(c.queryByRole('img')).toBeNull()
  },
}

interface SectionProps {
  heading: string
  empty: EmptyStateProps
  action?: string
  created: string
}

function Section({ heading, empty, action, created }: SectionProps) {
  const [rows, setRows] = useState<string[]>([])
  return (
    <section aria-label={heading} style={{ alignSelf: 'start', width: '100%', maxWidth: 560, margin: '0 auto', padding: 'var(--space-8) var(--space-4)' }}>
      <h3 style={{ margin: '0 0 var(--space-1)', fontSize: 'var(--text-sm)', fontWeight: 'var(--weight-medium)', color: 'var(--heading)' }}>{heading}</h3>
      {rows.length ? (
        <ul aria-label={heading + ' rows'} style={{ margin: 0, padding: 'var(--space-2) 0', listStyle: 'none' }}>
          {rows.map((r, i) => <li key={i} style={{ fontSize: 'var(--text-sm)', lineHeight: '24px', color: 'var(--heading)' }}>{r}</li>)}
        </ul>
      ) : (
        <EmptyState variant="inline" {...empty} action={action && <Button size="sm" onClick={() => setRows([created])}>{action}</Button>} />
      )}
    </section>
  )
}

export const InlineSection: Story = {
  name: 'Inline in a section',
  args: { illustration: undefined, variant: 'inline', title: 'No sub-issues', text: undefined },
  render: args => <Section heading="Sub-issues" empty={args} action="Add sub-issue" created="Confirm the recipients" />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.queryByRole('img')).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Add sub-issue' }))
    await expect(c.getByRole('listitem')).toHaveTextContent('Confirm the recipients')
  },
}

export const InlineNoResults: Story = {
  name: 'Inline, filtered to nothing',
  args: { illustration: undefined, variant: 'inline', title: 'No issues match these filters', text: 'Filters: Assignee is Lan, Status is Done' },
  render: args => <Section heading="Issues" empty={args} action="Clear filters" created="Draft the client tax alert" />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Clear filters' }))
    await expect(c.getByRole('listitem')).toHaveTextContent('Draft the client tax alert')
  },
}

export const InlineNarrow: Story = {
  name: 'Inline at 320px',
  args: { illustration: undefined, variant: 'inline', title: 'No documents link to “Northwind Holdings quarterly compliance review” yet', text: undefined },
  decorators: [frame(320)],
  render: args => <Section heading="Documents" empty={args} action="Link a document" created="Compliance checklist" />,
  play: async ({ canvasElement }) => expectFits(canvasElement),
}

export const WorkEmpty: Story = {
  args: {
    illustration: 'work',
    title: 'Work',
    text: 'Give Legan a task, and it asks before anything is sent.',
  },
  render: args => <Fill {...args} actions={[{ label: 'Start new work', chord: ['W'], created: 'Untitled task' }]} />,
}

export const Projects: Story = {
  args: {
    illustration: 'projects',
    title: 'Projects',
    text: 'Collect the issues and documents behind one outcome.',
  },
  render: args => <Fill {...args} actions={[{ label: 'Create new project', chord: ['N', 'P'], created: 'Untitled project' }]} />,
}

export const Documents: Story = {
  args: {
    illustration: 'documents',
    title: 'Documents',
    text: 'Write briefs, notes and client letters next to your work.',
  },
  render: args => <Fill {...args} actions={[{ label: 'Create new document', chord: ['N', 'D'], created: 'Untitled document' }]} />,
}

export const TextOnly: Story = {
  name: 'Text only in a page column',
  args: { illustration: undefined, variant: undefined, title: 'No issue templates yet', text: 'Start each repeat task from the same fields.' },
  render: args => <Fill {...args} actions={[{ label: 'New issue template', created: 'Untitled template' }]} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('heading', { name: 'No issue templates yet' })).toBeInTheDocument()
    await expect(c.getAllByRole('button')).toHaveLength(1)
    await expectOneAxis(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'New issue template' }))
    await expect(c.getByRole('listitem')).toHaveTextContent('Untitled template')
    await userEvent.click(c.getByRole('button', { name: 'Show empty state' }))
  },
}

export const NotFound: Story = {
  name: 'Text only, no action',
  args: { illustration: undefined, variant: undefined, title: 'Page not found', text: 'This page was moved or never existed.' },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole('button')).toBeNull()
    await expectOneAxis(canvasElement)
  },
}

export const LongContentNarrow: Story = {
  name: 'Long content at 320px',
  args: {
    illustration: undefined,
    variant: undefined,
    title: 'No matches for “Northwind Holdings quarterly compliance review”',
    text: 'Nothing links to https://clients.northwind.example/engagements/2026-q4-compliance-review yet.',
  },
  decorators: [frame(320)],
  render: args => <Fill {...args} actions={[{ label: 'Create issue from this link', chord: ['C'], created: 'Northwind compliance review' }]} />,
  play: async ({ canvasElement }) => {
    await expectFits(canvasElement)
    await expectOneAxis(canvasElement)
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: /Create issue from this link/ }))
    await expect(c.getByRole('listitem')).toHaveTextContent('Northwind compliance review')
    await userEvent.click(c.getByRole('button', { name: 'Show empty state' }))
  },
}

export const CompactNarrow: Story = {
  name: 'Compact at 320px',
  args: { illustration: 'reviews', variant: 'compact', title: 'Nothing to review', text: 'Finished work from Legan waits here until you approve or return it' },
  decorators: [frame(320)],
  play: async ({ canvasElement }) => expectFits(canvasElement),
}

export const AllIllustrations: Story = {
  parameters: { layout: 'padded' },
  render: () => (
    <ul aria-label="Empty state drawings" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(204px, 1fr))', gap: 'var(--space-3)', maxWidth: 744, margin: 0, padding: 0, listStyle: 'none' }}>
      {Object.entries(EMPTY_ILLUSTRATIONS).map(([name, art]) => (
        <li key={name} style={{ display: 'grid', gridTemplateRows: '176px auto', borderRadius: 'var(--r-card)', background: 'var(--panel)', boxShadow: 'inset 0 0 0 .7px var(--rule)' }}>
          <div style={{ display: 'grid', placeItems: 'center' }}><EmptyIllustration name={name} /></div>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: 'var(--space-2) var(--space-3) var(--space-3)', fontSize: 'var(--text-xs)', lineHeight: '16px' }}>
            <span style={{ color: 'var(--body)' }}>{name}</span>
            <span style={{ color: 'var(--caption)', fontVariantNumeric: 'tabular-nums' }}>{art!.w} × {art!.h}</span>
          </div>
        </li>
      ))}
    </ul>
  ),
  play: async ({ canvasElement }) => {
    const cells = within(canvasElement).getAllByRole('listitem')
    await expect(cells).toHaveLength(Object.keys(EMPTY_ILLUSTRATIONS).length)
    for (const cell of cells) {
      const drawing = within(cell).getByRole('img')
      const board = drawing.parentElement!.getBoundingClientRect()
      const art = drawing.getBoundingClientRect()
      await expect(art.left - board.left).toBeGreaterThanOrEqual(12)
      await expect(art.top - board.top).toBeGreaterThanOrEqual(12)
    }
  },
}
