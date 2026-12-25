import { useState, type CSSProperties, type ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import { PaneSection, SidePane } from './SidePane.tsx'
import { Row } from '../Row/Row.tsx'
import { Tag, type Tone } from '../../components/data-display/Tag/Tag.tsx'
import { Avatar } from '../../components/data-display/Avatar/Avatar.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { Composer } from '../../components/forms/Composer/Composer.tsx'
import { EmptyState } from '../../components/feedback/EmptyState/EmptyState.tsx'
import { Skeleton } from '../../components/feedback/Skeleton/Skeleton.tsx'
import { ActionMenu } from '../../overlays/ActionMenu/ActionMenu.tsx'

const dark = { globals: { theme: 'dark' } }

interface WorkOrder {
  id: string
  name: string
  tone: Tone
  icon: string
  state: string
}

const ORDERS: WorkOrder[] = [
  { id: 'WO-13', name: 'Match the reopen window to the invoice terms', tone: 'review', icon: 'statusInReview', state: 'In review' },
  { id: 'WO-21', name: 'Send one reminder per overdue invoice', tone: 'progress', icon: 'statusInProgress', state: 'Building' },
  { id: 'WO-8', name: 'Show the last payment on the invoice page', tone: 'success', icon: 'checkCircle', state: 'Delivered' },
]
const LONG = 'Hóa đơn đã quá hạn thanh toán nhưng khách hàng vẫn chưa nhận được thư nhắc nhở lần thứ hai'
const WORD = 'Rechtsschutzversicherungsgesellschaftsangestelltenzahlungserinnerungsbenachrichtigung'.slice(0, 80)

const OrderRow = ({ order }: { order: WorkOrder }) => (
  <Row role="listitem" href={'#' + order.id} title={<>{order.name}<small>{order.id}</small></>} trailing={<Tag tone={order.tone} icon={order.icon}>{order.state}</Tag>} />
)

const Relations = ({ orders = ORDERS }: { orders?: WorkOrder[] }) => (
  <>
    <PaneSection label="Requirements" icon="file" count={1}>
      <div role="list"><Row role="listitem" href="#REQ-4" title={<>Invoice reminders<small>Edited Jun 8</small></>} /></div>
    </PaneSection>
    <PaneSection label="Blueprints" icon="book" count={1}>
      <div role="list"><Row role="listitem" href="#BP-2" title={<>Reminder emails<small>Edited yesterday</small></>} /></div>
    </PaneSection>
    <PaneSection label="Work orders" icon="issues" count={orders.length} action={<IconButton icon="plus" size="sm" label="Link a work order" />}>
      <div role="list">{orders.map(order => <OrderRow key={order.id} order={order} />)}</div>
    </PaneSection>
  </>
)

const stack = (gap: string): CSSProperties => ({ display: 'flex', flexDirection: 'column', gap })

const Comment = ({ name, initials, color, time, quote, children }: { name: string, initials: string, color: string, time: string, quote?: string, children: ReactNode }) => (
  <article aria-label={'Comment by ' + name} style={{ display: 'grid', gridTemplateColumns: '20px minmax(0, 1fr)', gap: 'var(--space-1) var(--space-2)', padding: '0 var(--space-4)' }}>
    <Avatar size={20} person={{ name, initials, color }} />
    <div style={{ lineHeight: '20px' }}>{name} <time style={{ color: 'var(--caption)', fontWeight: 'var(--weight-normal)', fontSize: 'var(--text-xs)' }}>{time}</time></div>
    {quote && <blockquote style={{ gridColumn: 2, paddingLeft: 'var(--space-2)', borderLeft: '2px solid var(--pending)', color: 'var(--muted)', fontWeight: 'var(--weight-normal)', lineHeight: '18px' }}>{quote}</blockquote>}
    <p style={{ gridColumn: 2, color: 'var(--body)', fontWeight: 'var(--weight-normal)', lineHeight: '20px' }}>{children}</p>
  </article>
)

const Comments = () => (
  <div style={{ ...stack('var(--space-6)'), padding: 'var(--space-4) 0' }}>
    <div style={{ padding: '0 var(--space-4)' }}><Composer variant="comment" placeholder="Add a comment" submitLabel="Post comment" /></div>
    <Comment name="Priya Shah" initials="PS" color="#647572" time="2h ago" quote="a reminder goes out three days after the due date">Three working days, or three calendar days? Finance counts working days.</Comment>
    <Comment name="Nguyễn Hoàng Bảo Trân" initials="NT" color="#43987C" time="Yesterday">Khách hàng ở Đà Nẵng nhận thư vào cuối tuần, nên mình đề nghị tính theo ngày làm việc.</Comment>
  </div>
)

const History = () => (
  <>
    {[['Today', ['Priya Shah', '10:42', 'Changed the reminder schedule'], ['Legan', '09:15', 'Drafted acceptance criteria']],
      ['Yesterday', ['Trân Nguyễn', '16:20', 'Added payment terms'], ['Priya Shah', '11:03', 'Created the requirement']]].map(([day, ...edits]) => (
      <PaneSection key={day as string} label={day as string}>
        <div role="list">{(edits as string[][]).map(([who, time, what]) => <Row key={time} role="listitem" onOpen={() => {}} title={<>{what}<small>{who}, {time}</small></>} />)}</div>
      </PaneSection>
    ))}
  </>
)

const Loading = () => (
  <div role="status" aria-label="Loading relations" style={{ ...stack('var(--space-5)'), padding: 'var(--space-4)' }}>
    {['64%', '82%', '51%', '73%', '60%'].map(width => <div key={width} aria-hidden="true" style={stack('var(--space-2)')}><Skeleton width={width} /><Skeleton width={56} height={8} /></div>)}
  </div>
)

type PaneName = 'relations' | 'comments' | 'history'
const PANES: Record<PaneName, { title: string, icon: string, body: ReactNode, actions?: ReactNode }> = {
  relations: { title: 'Relations', icon: 'connection', body: <Relations /> },
  comments: {
    title: 'Comments', icon: 'chat', body: <Comments />,
    actions: <ActionMenu label="Show" items={[{ label: 'Open', radio: true, checked: true }, { label: 'Resolved', radio: true, checked: false }]}><IconButton icon="filter" label="Show" /></ActionMenu>,
  },
  history: { title: 'History', icon: 'clock', body: <History /> },
}

interface WorkspaceProps {
  id?: string
  width?: number | string
  height?: number | string
  pane?: PaneName | null
  title?: string
  initial?: number
  actions?: ReactNode
  body?: ReactNode
  onClose?: () => void
}

function Workspace({ id = 'story', width = '100%', height = 600, pane: first = null, title, initial, actions, body, onClose }: WorkspaceProps) {
  const [pane, setPane] = useState(first)
  const shown = pane && PANES[pane]
  return (
    <div data-testid="row" style={{ display: 'flex', width, maxWidth: '100%', height, overflow: 'hidden', background: 'var(--panel)' }}>
      <main data-testid="document" style={{ ...stack('0'), flex: 1, minWidth: 0 }}>
        <div role="toolbar" aria-label="Document" style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 'var(--space-0-5)', flex: 'none', height: 'var(--toolbar-height)', padding: '0 var(--space-2)', borderBottom: '.5px solid var(--rule)' }}>
          {(Object.keys(PANES) as PaneName[]).map(name => <IconButton key={name} icon={PANES[name].icon} label={PANES[name].title} pressed={pane === name} onClick={() => setPane(pane === name ? null : name)} />)}
        </div>
        <div style={{ flex: 1, overflow: 'auto', padding: 'var(--space-8) var(--space-6)' }}>
          <article style={{ ...stack('var(--space-4)'), maxWidth: 640, margin: '0 auto', font: 'var(--type-reading)', color: 'var(--body)' }}>
            <h1 className="type-title">Invoice reminders</h1>
            <p>A client who has not paid gets one email, and a reminder goes out three days after the due date. The email links to the invoice in the portal, where they can pay or ask a question.</p>
            <p>Reminders stop as soon as a payment is recorded, or when someone on the team marks the invoice as disputed. <a href="#terms">Payment terms</a> come from the client record.</p>
          </article>
        </div>
      </main>
      {shown && <SidePane id={id} title={title ?? shown.title} initial={initial} actions={actions ?? shown.actions} onClose={() => { onClose?.(); setPane(null) }}>{body ?? shown.body}</SidePane>}
    </div>
  )
}

const meta = {
  title: 'Organisms/Layout/Side pane',
  id: 'layout-side-pane',
  component: SidePane,
  subcomponents: { PaneSection },
  args: { id: 'playground', title: 'Relations', initial: 340, onClose: () => {}, children: null },
  argTypes: {
    id: { control: 'text', description: 'Remembers the width. Use one id for every pane that opens in the same place, so switching keeps it.' },
    title: { control: 'text', description: 'Names the pane, in the header and for a screen reader.' },
    onClose: { control: false, description: 'Close, or Esc with the focus inside. Unmount the pane here: focus goes back to what opened it.' },
    actions: { control: false, description: 'Icon buttons left of Close.' },
    children: { control: false, description: 'The content. It scrolls by itself under the header.' },
    initial: { control: { type: 'number', min: 280, max: 560 }, description: 'Width in px until someone drags the edge, and after a double click on it.' },
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'Relations, comments or history beside a document. Make it the last child of the flex row that holds the document. Under 740 px it covers the document instead. Use PaneSection for the lists inside, with a Row per record: put the key or date in a small element after the name.' } } },
  render: args => <Workspace {...args} pane="relations" body={args.children} />,
} satisfies Meta<typeof SidePane>

export default meta

type Story = StoryObj<typeof meta>

const saved = (id: string, width?: number) => () => { localStorage.removeItem('legan.pane.' + id); if (width) localStorage.setItem('legan.pane.' + id, String(width)) }
const frame = (props: WorkspaceProps): Pick<Story, 'render' | 'beforeEach'> => ({ beforeEach: saved(props.id ?? 'story'), render: () => <Workspace {...props} /> })
const widthOf = (element: HTMLElement) => Math.round(element.getBoundingClientRect().width)
const noSideways = (pane: HTMLElement) => {
  const body = pane.querySelector<HTMLElement>('.side-pane-body')!
  return expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
}

export const Playground: Story = {}

export const RelationsBesideADocument: Story = {
  ...frame({ id: 'relations', width: 1180, pane: 'relations' }),
  play: async ({ canvas }) => {
    const pane = canvas.getByRole('complementary', { name: 'Relations' })
    await expect(widthOf(pane)).toBe(340)
    const toolbar = canvas.getByRole('toolbar').getBoundingClientRect(), head = within(pane).getByText('Relations').closest('header')!.getBoundingClientRect()
    await expect(head.bottom).toBe(toolbar.bottom)
    const orders = canvas.getByRole('button', { name: /^Work orders/ })
    await expect(orders).toHaveAttribute('aria-expanded', 'true')
    orders.focus()
    await userEvent.keyboard('{Enter}')
    await expect(orders).toHaveAttribute('aria-expanded', 'false')
    await expect(canvas.getByText(/reopen window/).closest('[inert]')).not.toBeNull()
    await userEvent.keyboard('{Enter}')
    await expect(canvas.getByRole('link', { name: /reopen window/ })).toBeVisible()
    orders.blur()
  },
}

export const CommentsBesideADocument: Story = {
  ...frame({ id: 'comments', width: 1180, pane: 'comments' }),
  play: async ({ canvas }) => {
    const field = canvas.getByRole('textbox')
    await userEvent.type(field, 'Working days')
    await userEvent.keyboard('{Escape}')
    await expect(canvas.getByRole('complementary')).toHaveFocus()
    await expect(field).toHaveValue('Working days')
    await userEvent.clear(field)
    await userEvent.click(canvas.getByRole('heading', { name: 'Comments' }))
  },
}

export const HistoryBesideADocument: Story = frame({ id: 'history', width: 1180, pane: 'history' })

export const Dark: Story = { ...dark, ...frame({ id: 'dark', width: 1180, pane: 'relations', body: <><Relations /><Comments /></> }) }

export const Empty: Story = {
  ...frame({ id: 'empty', width: 1180, pane: 'relations', body: <EmptyState variant="compact" title="Nothing linked yet" text="Requirements, blueprints and work orders that mention this page show up here." action={<Button>Link a work order</Button>} /> }),
}

export const LoadingRelations: Story = frame({ id: 'loading', width: 1180, pane: 'relations', body: <Loading /> })

export const OpenSwitchAndClose: Story = {
  ...frame({ id: 'switch', width: 1180 }),
  play: async ({ canvas }) => {
    const relations = canvas.getByRole('button', { name: 'Relations' }), comments = canvas.getByRole('button', { name: 'Comments' })
    await userEvent.click(relations)
    const pane = canvas.getByRole('complementary', { name: 'Relations' })
    await expect(relations).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect(pane).toBeInTheDocument()

    await userEvent.click(comments)
    await expect(canvas.getByRole('complementary', { name: 'Comments' })).toBe(pane)
    await expect(widthOf(pane)).toBe(340)
    await userEvent.click(within(pane).getByRole('button', { name: 'Close' }))
    await expect(canvas.queryByRole('complementary')).toBeNull()
    await expect(comments).toHaveFocus()

    await userEvent.keyboard('{Enter}')
    await expect(canvas.getByRole('complementary')).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect(comments).toHaveFocus()
  },
}

export const Keyboard: Story = {
  ...frame({ id: 'keys', width: 1180 }),
  play: async ({ canvas }) => {
    const opener = canvas.getByRole('button', { name: 'Relations' })
    opener.focus()
    await userEvent.keyboard('{Enter}')
    const pane = canvas.getByRole('complementary', { name: 'Relations' }), inside = within(pane)
    await expect(pane).toHaveFocus()
    await userEvent.tab()
    await expect(canvas.getByRole('separator', { name: 'Resize Relations' })).toHaveFocus()
    await userEvent.tab()
    await expect(inside.getByRole('button', { name: 'Close' })).toHaveFocus()
    await userEvent.tab()
    const requirements = inside.getByRole('button', { name: /^Requirements/ })
    await expect(requirements).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(requirements).toHaveAttribute('aria-expanded', 'false')
    await expect(requirements).toHaveFocus()
    await userEvent.keyboard(' ')
    await expect(requirements).toHaveAttribute('aria-expanded', 'true')
    await userEvent.tab()
    await expect(inside.getByRole('link', { name: /^Invoice reminders/ })).toHaveFocus()
    await userEvent.tab()
    await userEvent.tab()
    await userEvent.tab()
    await expect(inside.getByRole('button', { name: /^Work orders/ })).toHaveFocus()
    await userEvent.tab()
    await expect(inside.getByRole('button', { name: 'Link a work order' })).toHaveFocus()
    await userEvent.tab()
    await expect(inside.getByRole('link', { name: /reopen window/ })).toHaveFocus()
    await userEvent.tab({ shift: true })
    const link = inside.getByRole('button', { name: 'Link a work order' })
    await expect(link).toHaveFocus()
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Link a work order')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    await expect(pane).toBeInTheDocument()
    await expect(link).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect(canvas.queryByRole('complementary')).toBeNull()
    await expect(opener).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(canvas.getByRole('complementary', { name: 'Relations' })).toHaveFocus()
  },
}

export const Resizing: Story = {
  ...frame({ id: 'resize', width: 1180, pane: 'relations' }),
  play: async ({ canvas }) => {
    const pane = canvas.getByRole('complementary'), edge = canvas.getByRole('separator', { name: 'Resize Relations' })
    edge.focus()
    await userEvent.keyboard('{ArrowLeft}')
    await expect(widthOf(pane)).toBe(348)
    await userEvent.keyboard('{End}')
    await expect(widthOf(pane)).toBe(560)
    await userEvent.keyboard('{Home}')
    await expect(widthOf(pane)).toBe(280)
    await expect(localStorage.getItem('legan.pane.resize')).toBe('280')
    await userEvent.dblClick(edge)
    await expect(widthOf(pane)).toBe(340)
  },
}

export const NarrowRow: Story = {
  render: () => <Workspace id="narrow-row" width={800} pane="relations" />,
  beforeEach: saved('narrow-row', 560),
  play: async ({ canvas }) => {
    await expect(widthOf(canvas.getByTestId('document'))).toBe(420)
    await expect(widthOf(canvas.getByRole('complementary'))).toBe(380)
  },
}

export const CoversAt700: Story = {
  ...frame({ id: 'cover', width: 700 }),
  play: async ({ canvas }) => {
    const opener = canvas.getByRole('button', { name: 'Relations' })
    await userEvent.click(opener)
    const pane = canvas.getByRole('complementary')
    await waitFor(() => expect(pane).toHaveFocus())
    await expect(widthOf(pane)).toBe(420)
    await expect(widthOf(canvas.getByTestId('document'))).toBe(700)
    await userEvent.keyboard('{Escape}')
    await expect(canvas.queryByRole('complementary')).toBeNull()
    await expect(opener).toHaveFocus()
    await userEvent.click(opener)
  },
}

export const FillsAt390: Story = {
  ...frame({ id: 'fill', width: 390, height: 640 }),
  play: async ({ canvas }) => {
    const opener = canvas.getByRole('button', { name: 'Comments' }), page = canvas.getByTestId('document')
    await userEvent.click(opener)
    const pane = canvas.getByRole('complementary')
    await expect(widthOf(pane)).toBe(widthOf(canvas.getByTestId('row')))
    await expect(pane).toHaveFocus()
    await expect(page.inert).toBe(true)
    await userEvent.click(within(pane).getByRole('button', { name: 'Close' }))
    await expect(page.inert).toBe(false)
    await expect(opener).toHaveFocus()
    await userEvent.click(opener)
  },
}

const LONG_ORDERS: WorkOrder[] = [
  { ...ORDERS[0]!, name: LONG }, { ...ORDERS[1]!, name: WORD, state: 'Đang chờ khách hàng xác nhận' }, { ...ORDERS[2]!, name: 'Pay' },
]

export const LongText: Story = {
  ...frame({ id: 'long', width: 1180, pane: 'relations', title: LONG, body: <><PaneSection label={LONG} icon="file" count={1284} action={<IconButton icon="plus" size="sm" label="Link a work order" />}><div role="list">{LONG_ORDERS.map(order => <OrderRow key={order.id} order={order} />)}</div></PaneSection><PaneSection label={WORD} count={0}><div style={{ padding: '0 var(--space-4)' }}><EmptyState variant="inline" title="Nothing linked yet" /></div></PaneSection></> }),
  play: async ({ canvas }) => { await noSideways(canvas.getByRole('complementary')) },
}

export const At320: Story = {
  ...frame({ id: 'phone', width: 320, height: 640, pane: 'relations', body: <Relations orders={LONG_ORDERS} /> }),
  play: async ({ canvas }) => {
    const pane = canvas.getByRole('complementary')
    await expect(widthOf(pane)).toBeLessThanOrEqual(320)
    await noSideways(pane)
  },
}

const MANY = Array.from({ length: 500 }, (_, i): WorkOrder => ({ ...ORDERS[i % 3]!, id: 'WO-' + (i + 1) }))

export const FiveHundredRows: Story = {
  ...frame({ id: 'many', width: 1180, pane: 'relations', body: <><PaneSection label="Work orders" icon="issues" count={500}><div role="list">{MANY.map(order => <OrderRow key={order.id} order={order} />)}</div></PaneSection><PaneSection label="Blueprints" icon="book" count={1}><Row href="#BP-2" title={<>Reminder emails<small>Edited yesterday</small></>} /></PaneSection></> }),
  play: async ({ canvas }) => {
    const head = canvas.getByRole('button', { name: /^Work orders/ }), body = head.closest('.side-pane-body')!
    body.scrollTop = 9000
    await waitFor(() => expect(head.getBoundingClientRect().top - body.getBoundingClientRect().top).toBeLessThan(12))
    fireEvent.click(head)
    await waitFor(() => expect(canvas.getByRole('button', { name: /^Blueprints/ })).toBeVisible())
    await expect(head.getBoundingClientRect().top).toBeGreaterThanOrEqual(body.getBoundingClientRect().top)
    fireEvent.click(head)
  },
}

