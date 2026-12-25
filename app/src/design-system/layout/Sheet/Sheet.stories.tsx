import { useState, type CSSProperties, type ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { Sheet, type SheetProps } from './Sheet.tsx'
import { DataTable, type DataTableColumn } from '../DataTable/DataTable.tsx'
import { Tag } from '../../components/data-display/Tag/Tag.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { PriorityIcon } from '../../components/data-display/Priority/Priority.tsx'
import { Input } from '../../components/forms/Input/Input.tsx'
import { ActionMenu } from '../../overlays/ActionMenu/ActionMenu.tsx'
import type { Tone } from '../../tokens/contrast.ts'

const dark = { globals: { theme: 'dark' } }

interface WorkOrder {
  id: string
  name: string
  phase: 1 | 2 | 3
  state: string
  tone: Tone
  icon: string
}

const READY = { state: 'Ready', tone: 'info', icon: 'caretRight' } as const
const BUILDING = { state: 'Building', tone: 'progress', icon: 'statusInProgress' } as const
const REVIEW = { state: 'In review', tone: 'review', icon: 'statusInReview' } as const
const DONE = { state: 'Delivered', tone: 'success', icon: 'checkCircle' } as const

const NAMES = [
  'Show a paid invoice as paid within a minute', 'Remind a client three days before the due date', 'Let a client download every invoice as one file', 'Ask before a reminder goes to more than ten people',
  'Keep the filter when someone comes back to the list', 'Send the receipt to the billing contact', 'Show which bank transfer paid which invoice', 'Hide drafts from the client',
  'Let a client name a second billing contact', 'Say why a card was refused', 'Stop reminders the moment a payment arrives', 'Write the empty state for a client with no invoices',
  'Open an invoice from the reminder email', 'Round tax the same way on screen and in the file', 'Show the exchange rate used on the day', 'Let the office pause reminders for one client',
  'Log who changed a due date', 'Move old invoices to the archive after two years', 'Check the portal with a screen reader', 'Count open invoices on the home page',
]
const ORDERS: WorkOrder[] = NAMES.map((name, i) => ({ id: 'WO-' + (i + 1), name, phase: i < 7 ? 1 : i < 14 ? 2 : 3, ...[READY, BUILDING, REVIEW, DONE][i % 4]! }))
const VIETNAMESE = 'Gửi email nhắc thanh toán cho khách hàng trước ngày đến hạn ba ngày, kèm liên kết mở thẳng hóa đơn và thông tin người phụ trách để khách hàng liên hệ khi cần điều chỉnh'
const ONE_WORD = 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft'

const COLUMNS: DataTableColumn<WorkOrder>[] = [
  { key: 'name', label: 'Name', sortable: true },
  { key: 'state', label: 'Status', width: 140, render: order => <Tag tone={order.tone} icon={order.icon}>{order.state}</Tag> },
  { key: 'id', label: 'Key', width: 88 },
  { key: 'copy', label: '', width: 56, render: order => <IconButton size="sm" icon="link" label={'Copy link to ' + order.id} /> },
]

const line: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-3)', flexWrap: 'wrap' }
const heading: CSSProperties = { margin: 0, fontSize: 'var(--text-md)', fontWeight: 'var(--weight-medium)', color: 'var(--heading)' }
const FACTS: Array<[string, ReactNode]> = [
  ['Assignee', 'Linh Nguyen'], ['Parent', 'None'], ['Phase', 'Phase 2'], ['Status', <Tag key="s" tone="info" icon="caretRight">Ready</Tag>],
  ['Priority', <Tag key="p" iconNode={<PriorityIcon priority="low" />}>Low</Tag>], ['Type', <Tag key="t">Fix</Tag>], ['Requirements', 'Payment reminders'], ['Blueprints', 'Reminder emails'], ['Tests', 'None yet'],
]

const Section = ({ title, empty, children }: { title: string, empty: string, children?: ReactNode }) => (
  <section style={{ display: 'grid', gap: 'var(--space-3)' }}>
    <div style={line}><h3 style={heading}>{title}</h3>{children}</div>
    <p style={{ margin: 0, padding: 'var(--space-6)', textAlign: 'center', color: 'var(--muted)', border: '1px dashed var(--rule)', borderRadius: 'var(--r-card)' }}>{empty}</p>
  </section>
)

function Record({ title }: { title: string }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-8) var(--space-6)', padding: 'var(--space-2) var(--sheet-inset) var(--space-12)' }}>
      <div style={{ flex: '999 1 min(100%, 380px)', minWidth: 0, display: 'grid', gap: 'var(--space-8)', alignContent: 'start' }}>
        <div>
          <h2 style={{ margin: '0 0 var(--space-3)', fontSize: 'var(--text-xl)', lineHeight: 1.25, fontWeight: 'var(--weight-semibold)', color: 'var(--heading)', textWrap: 'balance', overflowWrap: 'anywhere' }}>{title}</h2>
          <p style={{ margin: 0, maxWidth: '68ch', color: 'var(--body)', textWrap: 'pretty' }}>The portal and the reminder email say different things about the same invoice. Agree on one rule with the billing team, then make both follow it.</p>
        </div>
        <Section title="Child work orders" empty="No child work orders">
          <span style={{ display: 'flex', gap: 'var(--space-2)' }}><Button size="sm" icon="link">Link existing</Button><Button size="sm" icon="plus">Create</Button></span>
        </Section>
        <Section title="Agents" empty="No agent has worked on this yet" />
        <section style={{ display: 'grid', gap: 'var(--space-3)' }}>
          <h3 style={heading}>Activity</h3>
          <Input aria-label="Comment" placeholder="Leave a comment" />
          {Array.from({ length: 12 }, (_, i) => <p key={i} style={{ margin: 0, color: 'var(--muted)' }}>Linh Nguyen changed the due date rule, {i + 2} days ago</p>)}
        </section>
      </div>
      <dl style={{ flex: '1 1 280px', minWidth: 0, alignSelf: 'start', margin: 0, padding: 'var(--space-4)', display: 'grid', gridTemplateColumns: '104px minmax(0, 1fr)', alignItems: 'center', rowGap: 'var(--space-4)', border: '1px solid var(--rule)', borderRadius: 'var(--r-card)' }}>
        {FACTS.flatMap(([name, value]) => [<dt key={name} style={{ color: 'var(--muted)' }}>{name}</dt>, <dd key={name + 'v'} style={{ margin: 0, color: 'var(--heading)' }}>{value}</dd>])}
      </dl>
    </div>
  )
}

interface DemoProps extends Partial<SheetProps> {
  height?: number
  width?: number
  start?: string | null
  title?: string
  agent?: boolean
}

function Demo({ width, height, start = 'WO-13', title, agent, onClose, ...props }: DemoProps) {
  const [at, setAt] = useState(start)
  const order = ORDERS.find(o => o.id === at)
  const name = order && (title ?? order.name)
  return (
    <div style={{ display: 'flex', height: height ?? '100dvh', maxWidth: '100%', width: width ?? '100%', background: 'var(--panel)' }}>
      <Sheet id="story" onClose={() => { setAt(null); onClose?.() }} label={order ? order.id + ' ' + name : ''} record={order ? <Record key={order.id} title={name!} /> : null}
        head={order?.id}
        actions={<>
          <IconButton icon="bell" label="Follow" />
          <IconButton icon="link" label="Copy link" />
          <ActionMenu size="md" label="More for this work order" items={[{ label: 'Duplicate' }, { label: 'Delete', danger: true }]} />
        </>} {...props}>
        <div style={{ padding: 'var(--space-3)' }}><Input aria-label="Search work orders" placeholder="Search work orders" /></div>
        <div data-testid="blank" style={{ flex: 1, minHeight: 0, overflow: 'auto', paddingBottom: 'var(--space-12)' }}>
          <DataTable label="Work orders" columns={COLUMNS} selectedIds={at ? [at] : []} onRowClick={row => setAt(row.id)}
            groups={([1, 2, 3] as const).map(phase => ({ id: String(phase), label: 'Phase ' + phase, rows: ORDERS.filter(o => o.phase === phase) }))} />
        </div>
      </Sheet>
      {agent && (
        <aside aria-label="Agent" style={{ width: 320, flex: 'none', display: 'grid', alignContent: 'space-between', padding: 'var(--space-3)', borderLeft: '1px solid var(--rule)' }}>
          <p style={{ margin: 0, color: 'var(--muted)' }}>Ask about this work order, or have an agent start on it.</p>
          <Input aria-label="Message the agent" placeholder="Message the agent" />
        </aside>
      )}
    </div>
  )
}

const meta = {
  title: 'Organisms/Layout/Sheet',
  id: 'layout-sheet',
  component: Sheet,
  args: { id: 'story', label: '', children: null, onClose: fn() },
  argTypes: {
    id: { control: false, description: 'Remembers the width under this name.' },
    children: { control: false, description: 'The list. It stays mounted at full width while the sheet lies over it.' },
    record: { control: false, description: 'What lies over the list. Null closes the sheet. Give it a key, so another record starts at the top.' },
    label: { control: 'text', description: 'Names the region, such as "WO-13 Open an invoice from the reminder email".' },
    onClose: { description: 'Close, Esc, or a click on an empty part of the list.' },
    head: { control: 'text', description: 'Left of the top row, usually the key.' },
    actions: { control: false, description: 'Right of the top row, before Expand and Close.' },
    expanded: { control: 'boolean', description: 'Covers the whole list. Leave it out and the sheet keeps it itself.' },
    onExpandedChange: { description: 'Called with the next value when someone presses Expand or Collapse.' },
  },
  parameters: { layout: 'fullscreen', docs: { story: { inline: false, height: '640px' }, description: { component: 'A record over the list it came from. The list keeps its place and its left edge, so the next record is one click away. It is part of the page: the sidebar and the agent panel stay usable. When its parent is narrower than 640 px it becomes a full page. Use Dialog when nothing else may happen first.' } } },
  render: ({ onClose }) => <Demo onClose={onClose} />,
} satisfies Meta<typeof Sheet>

export default meta

type Story = StoryObj<typeof meta>

const sheet = (canvas: HTMLElement) => within(canvas).queryByRole('region', { name: /^WO-/ })!
const rowOf = (canvas: HTMLElement, key: string) => within(canvas).getByText(key, { selector: 'td' }).closest('tr')!
const listOf = (canvas: HTMLElement) => canvas.querySelector<HTMLElement>('.sheet-list')!
const shift = (el: HTMLElement) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m41
const gone = (canvas: HTMLElement) => waitFor(() => expect(sheet(canvas)).toBeNull())

export const Playground: Story = {
  argTypes: { label: { control: false }, head: { control: false } },
  render: ({ onClose, expanded, onExpandedChange }) => <Demo onClose={onClose} expanded={expanded} onExpandedChange={onExpandedChange} />,
}

export const OpensAndCloses: Story = {
  render: ({ onClose }) => <Demo start={null} onClose={onClose} />,
  play: async ({ canvasElement, args }) => {
    const before = rowOf(canvasElement, 'WO-3').getBoundingClientRect().width
    await userEvent.click(rowOf(canvasElement, 'WO-3'))
    await expect(sheet(canvasElement)).toHaveFocus()
    await expect(sheet(canvasElement)).toHaveAccessibleName(/^WO-3 /)
    await expect(rowOf(canvasElement, 'WO-3').getBoundingClientRect().width).toBe(before)
    await userEvent.click(within(sheet(canvasElement)).getByRole('button', { name: 'Close' }))
    await gone(canvasElement)
    await expect(rowOf(canvasElement, 'WO-3')).toHaveFocus()
    await expect(args.onClose).toHaveBeenCalledTimes(1)
  },
}

export const ReversesMidway: Story = {
  render: () => <Demo start={null} />,
  play: async ({ canvasElement }) => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    await userEvent.click(rowOf(canvasElement, 'WO-3'))
    const over = sheet(canvasElement).parentElement!
    const opening = await waitFor(() => over.getAnimations()[0] ?? Promise.reject(new Error('The sheet does not slide')))
    opening.pause()
    opening.currentTime = 80
    await opening.ready
    const midway = shift(over)
    await expect(midway).toBeGreaterThan(50)
    await userEvent.click(within(sheet(canvasElement)).getByRole('button', { name: 'Close', hidden: true }), { pointerEventsCheck: 0 })
    const closing = over.getAnimations()[0]!
    closing.pause()
    closing.currentTime = 0
    await closing.ready
    await expect(Math.abs(shift(over) - midway)).toBeLessThan(2)
    closing.play()
    await gone(canvasElement)
  },
}

export const SwapsRecords: Story = {
  render: ({ onClose }) => <Demo height={560} onClose={onClose} />,
  play: async ({ canvasElement }) => {
    const face = sheet(canvasElement)
    face.scrollTop = 200
    await waitFor(() => expect(face.firstElementChild).toHaveAttribute('data-scrolled'))
    const left = face.getBoundingClientRect().left
    await userEvent.click(rowOf(canvasElement, 'WO-4').cells[0]!)
    await expect(sheet(canvasElement)).toBe(face)
    await expect(face.scrollTop).toBe(0)
    await expect(face.getBoundingClientRect().left).toBe(left)
    await expect(within(canvasElement).getByRole('status')).toHaveTextContent(/^WO-4 /)
    await userEvent.keyboard('{Escape}')
    await gone(canvasElement)
    await expect(rowOf(canvasElement, 'WO-4')).toHaveFocus()
  },
}

export const ClosesFromTheListEdge: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('columnheader', { name: 'Name' }))
    await expect(sheet(canvasElement)).toBeVisible()
    await userEvent.click(within(canvasElement).getByTestId('blank'))
    await gone(canvasElement)
  },
}

export const Expanded: Story = {
  play: async ({ canvasElement }) => {
    const button = within(sheet(canvasElement)).getByRole('button', { name: 'Expand' })
    await userEvent.click(button)
    await expect(button).toHaveAccessibleName('Collapse')
    await expect(listOf(canvasElement)).toHaveAttribute('inert')
    await waitFor(() => expect(sheet(canvasElement).getBoundingClientRect().left).toBe(canvasElement.getBoundingClientRect().left))
    await userEvent.keyboard('{Shift>}F{/Shift}')
    await expect(listOf(canvasElement)).not.toHaveAttribute('inert')
    await userEvent.keyboard('{Shift>}F{/Shift}')
    await expect(listOf(canvasElement)).toHaveAttribute('inert')
  },
}

export const MenuThenEscape: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(sheet(canvasElement)).getByRole('button', { name: 'More for this work order' }))
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Duplicate' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Duplicate' })).toBeNull())
    await expect(sheet(canvasElement)).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await gone(canvasElement)
  },
}

export const FieldThenEscape: Story = {
  play: async ({ canvasElement }) => {
    const field = within(sheet(canvasElement)).getByRole('textbox', { name: 'Comment' })
    await userEvent.type(field, 'Hỏi lại khách hàng')
    await userEvent.keyboard('{Escape}')
    await expect(sheet(canvasElement)).toHaveFocus()
    await expect(field).toHaveValue('Hỏi lại khách hàng')
    await userEvent.keyboard('{Escape}')
    await gone(canvasElement)
  },
}

export const TabSkipsWhatIsCovered: Story = {
  play: async ({ canvasElement }) => {
    const first = rowOf(canvasElement, 'WO-1')
    first.focus()
    await userEvent.tab()
    await expect(rowOf(canvasElement, 'WO-2')).toHaveFocus()
    await userEvent.tab({ shift: true })
    await expect(first).toHaveFocus()
    rowOf(canvasElement, 'WO-20').focus()
    await userEvent.tab()
    await expect(within(canvasElement).getByRole('separator', { name: 'Resize record' })).toHaveFocus()
    await userEvent.tab({ shift: true })
    await expect(rowOf(canvasElement, 'WO-20')).toHaveFocus()
  },
}

export const Resizes: Story = {
  beforeEach: () => { localStorage.removeItem('legan.sheet.story'); return () => localStorage.removeItem('legan.sheet.story') },
  render: () => <Demo width={1180} />,
  play: async ({ canvasElement }) => {
    const handle = within(canvasElement).getByRole('separator', { name: 'Resize record' })
    const width = () => sheet(canvasElement).getBoundingClientRect().width
    handle.focus()
    await userEvent.keyboard('{Home}')
    await expect(width()).toBe(480)
    await userEvent.keyboard('{ArrowLeft}')
    await expect(width()).toBe(488)
    await userEvent.keyboard('{End}')
    await expect(width()).toBeCloseTo(listOf(canvasElement).clientWidth * .9, 0)
  },
}

export const BesideTheAgentPanel: Story = {
  render: () => <Demo agent />,
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox', { name: 'Message the agent' })
    await userEvent.type(field, 'What is left?')
    await expect(field).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect(sheet(canvasElement)).toBeVisible()
    await expect(sheet(canvasElement)).not.toHaveAttribute('aria-modal')
  },
}

export const Dark: Story = { ...dark, render: () => <Demo agent /> }

export const At1180: Story = { render: () => <Demo width={1180} /> }
export const At900: Story = { render: () => <Demo width={900} /> }
const listEdge = (canvas: HTMLElement) => sheet(canvas).getBoundingClientRect().left - listOf(canvas).getBoundingClientRect().left
const keepsTheList: Story['play'] = async ({ canvasElement }) => {
  if (listOf(canvasElement).clientWidth < 640) return
  await expect(listEdge(canvasElement)).toBeGreaterThanOrEqual(89)
  const cell = rowOf(canvasElement, 'WO-4').cells[0]!, at = cell.getBoundingClientRect()
  await expect(cell.contains(document.elementFromPoint(at.left + 30, at.top + at.height / 2))).toBe(true)
  await userEvent.click(cell)
  await expect(sheet(canvasElement)).toHaveAccessibleName(/^WO-4 /)
}

export const At1152: Story = {
  render: () => (
    <div style={{ display: 'flex', width: 1152, maxWidth: '100%', background: 'var(--shell)' }}>
      <div style={{ flex: '0 1 292px' }} />
      <div style={{ flex: '1 0 min(860px, 100%)', minWidth: 0 }}><Demo /></div>
    </div>
  ),
  play: keepsTheList,
}
export const At640: Story = { render: () => <Demo width={640} />, play: keepsTheList }

const fullPage: Story['play'] = async ({ canvasElement }) => {
  await expect(listOf(canvasElement)).toHaveAttribute('inert')
  await expect(within(canvasElement).queryByRole('separator')).toBeNull()
  await expect(sheet(canvasElement).scrollWidth).toBeLessThanOrEqual(sheet(canvasElement).clientWidth)
  await userEvent.click(within(sheet(canvasElement)).getByRole('button', { name: 'Back' }))
  await gone(canvasElement)
  await userEvent.click(rowOf(canvasElement, 'WO-1').cells[0]!)
  await expect(sheet(canvasElement)).toHaveFocus()
}

export const At390: Story = { render: () => <Demo width={390} />, play: fullPage }
export const At320: Story = { render: () => <Demo width={320} />, play: fullPage }
export const LongVietnameseTitle: Story = { render: () => <Demo title={VIETNAMESE} head={'WO-13 ' + VIETNAMESE} /> }
export const OneLongWord: Story = {
  render: () => <Demo width={320} title={ONE_WORD} head={ONE_WORD} />,
  play: async ({ canvasElement }) => {
    await expect(sheet(canvasElement).scrollWidth).toBeLessThanOrEqual(sheet(canvasElement).clientWidth)
    await expect(within(sheet(canvasElement)).getByRole('button', { name: 'Back' })).toBeVisible()
  },
}
