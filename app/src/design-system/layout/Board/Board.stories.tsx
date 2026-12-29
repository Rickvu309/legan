import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState, type MouseEvent, type ReactNode } from 'react'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { Board, BoardColumn, BoardCard, BoardHiddenRail, type BoardColumnProps } from './Board.tsx'
import { Tag } from '../../components/data-display/Tag/Tag.tsx'
import { Chip, LabelChip } from '../../components/data-display/Chip/Chip.tsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { StatusIcon } from '../../components/data-display/Status/Status.tsx'
import { Icon } from '../../icons/Icon.tsx'
import { Menu } from '../../overlays/Menu/Menu.tsx'
import { NewIssueDialog } from '../../docs/IssueActions.tsx'
import { openDialog, toast } from '../../overlays/OverlayHost/OverlayHost.tsx'
import type { MenuItem } from '../../overlays/Menu/Menu.tsx'

const ORDER = ['triage', 'backlog', 'todo', 'in-progress', 'in-review', 'done', 'canceled'] as const
type ColumnId = typeof ORDER[number]

interface BoardIssue {
  id: string
  status: ColumnId
  title: string
  footer: string
  assignee?: string
  parent?: string
  chips?: ReactNode
}

interface BoardStoryArgs extends Omit<BoardColumnProps, 'onAdd' | 'onMore'> {
  onAdd?: (value: ColumnId | MouseEvent<HTMLButtonElement>) => void
  onMore?: (value: ColumnId | MouseEvent<HTMLButtonElement>) => void
  onReveal?: (id: ColumnId) => void
  onOpen?: () => void
  onEdit?: () => void
}

interface ColumnMenu {
  status: ColumnId
  anchor: HTMLButtonElement
}

interface FullBoardProps {
  args: BoardStoryArgs
  initialHidden?: ColumnId[]
  onReveal?: ((id: ColumnId) => void) | undefined
}

const LABELS: Record<ColumnId, string> = { triage: 'Triage', backlog: 'Backlog', todo: 'Todo', 'in-progress': 'In Progress', 'in-review': 'In Review', done: 'Done', canceled: 'Canceled' }
const glyphFor = (id: ColumnId) => id === 'triage' ? <Icon name="railInbox" color="var(--pending)" /> : <StatusIcon status={id} />
const q1 = <Chip icon="project">Tax alert</Chip>
const ISSUES: BoardIssue[] = [
  { id: 'ADV-97', status: 'triage', title: 'Customer asked about pricing', footer: 'Created Jan 10' },
  { id: 'ADV-96', status: 'backlog', assignee: 'ln', title: 'Plan the spring newsletter', footer: 'Created Jan 9' },
  { id: 'ADV-84', status: 'todo', parent: 'Draft the client tax alert', assignee: 'mv', title: 'Clean up the client mailing list', chips: <>{q1}<LabelChip id="audience" /></>, footer: 'Created Jan 7' },
  { id: 'ADV-85', status: 'todo', assignee: 'hp', title: 'Prepare the tax briefing slides', chips: <><Chip icon="project">Client tax briefing</Chip><LabelChip id="event" /></>, footer: 'Created Jan 8' },
  { id: 'ADV-82', status: 'in-progress', assignee: 'ln', title: 'Review the client FAQ', chips: <>{q1}<LabelChip id="brief" /></>, footer: 'Created Jan 6' },
  { id: 'ADV-1', status: 'in-review', parent: 'Tax alert', assignee: 'mv', title: 'Draft the client tax alert', chips: <>{q1}<LabelChip id="email" /><Chip icon="draftDoc">Draft</Chip></>, footer: 'Created Jan 3' },
  { id: 'ADV-90', status: 'done', assignee: 'mv', title: 'Pick the launch date', footer: 'Created Dec 28' },
]

function FullBoard({ args, initialHidden = ['triage', 'backlog', 'done', 'canceled'], onReveal }: FullBoardProps) {
  const [issues, setIssues] = useState(ISSUES)
  const [hidden, setHidden] = useState(initialHidden)
  const [selected, setSelected] = useState<string | null>(null)
  const [menu, setMenu] = useState<ColumnMenu | null>(null)
  const shown = ORDER.filter(id => !hidden.includes(id))
  const cardsIn = (status: ColumnId) => issues.filter(i => i.status === status)

  const add = (status: ColumnId) => {
    args.onAdd?.(status)
    openDialog(close => <NewIssueDialog heading={'New issue in ' + LABELS[status]} close={close} onCreate={title => {
      const next = Math.max(...issues.map(i => Number(i.id.split('-')[1]))) + 1
      const issue: BoardIssue = { id: 'ADV-' + next, status, title, footer: 'Created today' }
      setIssues(list => [...list, issue])
      setSelected(issue.id)
      toast(`Created ${issue.id} in ${LABELS[status]}`)
    }} />)
  }
  const more = (status: ColumnId, anchor: HTMLButtonElement) => { args.onMore?.(status); setMenu({ status, anchor }) }
  const hide = (status: ColumnId) => setHidden(h => [...h, status])
  const moveAll = (from: ColumnId, to: ColumnId) => {
    setIssues(list => list.map(i => i.status === from ? { ...i, status: to } : i))
    setHidden(h => h.filter(x => x !== to))
  }
  const menuItems = (status: ColumnId): MenuItem[] => {
    const count = cardsIn(status).length
    return [
      { id: 'hide', label: 'Hide column', icon: 'close', onSelect: () => hide(status) },
      { id: 'move', label: 'Move all cards to', icon: 'arrowRight', disabled: !count, submenu: ORDER.filter(id => id !== status && id !== 'triage').map(id => ({
        id, label: LABELS[id], iconNode: glyphFor(id), onSelect: () => moveAll(status, id),
      })) },
    ]
  }

  return (
    <Board>
      {shown.map(id => (
        <BoardColumn key={id} title={LABELS[id]} count={cardsIn(id).length} glyph={glyphFor(id)} width={args.width} empty={args.empty} addLabel={args.addLabel}
          onAdd={() => add(id)} onMore={e => more(id, e.currentTarget)} menuOpen={menu?.status === id}>
          {cardsIn(id).map(c => (
            <BoardCard key={c.id} {...c} selected={selected === c.id} onClick={() => setSelected(s => s === c.id ? null : c.id)} />
          ))}
        </BoardColumn>
      ))}
      <BoardHiddenRail
        items={hidden.map(id => ({ id, label: LABELS[id], glyph: glyphFor(id), count: cardsIn(id).length }))}
        onReveal={id => { setHidden(h => h.filter(x => x !== id)); onReveal?.(id) }} />
      {menu && <Menu anchor={menu.anchor} onClose={() => setMenu(null)} label={LABELS[menu.status] + ' column options'} width={200} items={menuItems(menu.status)} />}
    </Board>
  )
}

const meta = {
  title: 'Organisms/Layout/Board',
  id: 'layout-board',
  component: BoardColumn,
  subcomponents: { Board, BoardCard, BoardHiddenRail },
  args: { title: 'Todo', count: 2, onAdd: fn(), onMore: fn(), addLabel: 'Add issue', empty: 'No issues' },
  argTypes: {
    title: { description: 'Column name, usually a Status.' },
    count: { description: 'Cards in the column. Derive it from the same records you render.' },
    meta: { control: 'text', description: 'Quiet line under the title, such as dates.' },
    badge: { control: false, description: 'A Tag after the title, such as Current.' },
    glyph: { control: false, description: 'Icon before the title, usually a StatusIcon.' },
    onMore: { description: 'Shows the round more button. Receives the click event; anchor a Menu to its currentTarget.' },
    menuOpen: { control: false, table: { type: { summary: 'boolean' } }, description: 'Keeps column actions visible while the menu is open.' },
    onAdd: { description: 'Shows the round add button and is called when it is clicked.' },
    addLabel: { description: 'Tooltip of the add button; its accessible name is "<addLabel> to <title>".' },
    empty: { control: 'text', description: 'Shown in place of cards when the column has none.' },
    width: { control: { type: 'number', min: 240, max: 400, step: 2 }, description: 'Column width in px. The default fits a 324px card.' },
    children: { table: { disable: true } }, className: { table: { disable: true } },
  },
  parameters: {
    layout: 'fullscreen',
    docs: { description: { component: 'A Kanban board of status columns. Each column shows its Status, a card count, an options menu and an add button. Try it: add an issue to Todo, hide In Review from its options menu, bring Done back from Hidden columns, and select a card with Enter.' } },
  },
  decorators: [Story => <div style={{ height: 520, background: 'var(--panel)' }}><Story /></div>],
} satisfies Meta<BoardStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {
  argTypes: { title: { table: { disable: true } }, count: { table: { disable: true } } },
  render: args => <FullBoard args={args} />,
}

export const CardRhythm: Story = {
  name: 'Card rhythm',
  render: args => <FullBoard args={args} />,
  play: async ({ canvasElement }) => {
    const todo = within(await within(canvasElement).findByRole('region', { name: 'Todo' }))
    const head = todo.getByRole('button', { name: 'Todo column options' }).closest('.board-col-head')!.getBoundingClientRect()
    const card = (name: string) => todo.getByRole('button', { name }).closest('.board-card')!.getBoundingClientRect()
    const first = card('ADV-84 Clean up the client mailing list')
    const second = card('ADV-85 Prepare the tax briefing slides')
    const between = second.top - first.bottom
    await expect(between).toBe(8)
    await expect(Math.abs(first.top - head.bottom - between)).toBeLessThanOrEqual(0.5)
    await expect(Math.abs((first.left - head.left) - (head.right - first.right))).toBeLessThanOrEqual(0.5)
    await expect(Math.abs(second.left - first.left)).toBeLessThanOrEqual(0.5)
  },
}

function SelectedDemo(args: BoardStoryArgs) {
  const [selected, setSelected] = useState<string | null>('ADV-1')
  return (
    <Board>
      <BoardColumn title={args.title} count={2} glyph={<StatusIcon status="in-review" />} width={args.width}>
        <BoardCard {...ISSUES[5]!} selected={selected === 'ADV-1'} onClick={() => setSelected(s => s === 'ADV-1' ? null : 'ADV-1')} />
        <BoardCard id="ADV-92" parent="Draft the client tax alert" assignee="ln" status="in-review" title="Confirm the 248 recipients" dragging footer="Created Jan 4" />
      </BoardColumn>
    </Board>
  )
}

export const SelectedCard: Story = {
  args: { title: 'In Review' },
  argTypes: { count: { table: { disable: true } }, onAdd: { table: { disable: true } }, onMore: { table: { disable: true } } },
  render: args => <SelectedDemo {...args} />,
}

function EmptyDemo(args: BoardStoryArgs) {
  const [cards, setCards] = useState<{ id: string, title: string }[]>([])
  const add = () => {
    args.onAdd?.('backlog')
    openDialog(close => <NewIssueDialog heading="New issue in Backlog" close={close} onCreate={title => setCards(list => [...list, { id: 'ADV-' + (98 + list.length), title }])} />)
  }
  return (
    <Board>
      <BoardColumn title={args.title} count={cards.length} glyph={<StatusIcon status="backlog" />} empty={args.empty} width={args.width} addLabel={args.addLabel} onAdd={add}>
        {cards.map(c => <BoardCard key={c.id} {...c} status="backlog" footer="Created today" />)}
      </BoardColumn>
    </Board>
  )
}

export const DatesInTheHead: Story = {
  name: 'Head with dates and a badge',
  args: { title: 'Phase 2', count: 8, meta: 'Dec 13 to Jan 9', badge: <Tag>Current</Tag>, addLabel: 'New work order', onMore: undefined, width: 280 },
  render: args => (
    <Board>
      <BoardColumn {...args} glyph={<Icon name="calendar" />}><BoardCard id="WO-4" title="Show who pays late" onClick={() => {}} /></BoardColumn>
      <BoardColumn {...args} title="Gửi lời nhắc cho khách hàng trước ngày đến hạn thanh toán" glyph={<Icon name="calendar" />}><BoardCard id="WO-5" title="Gửi email" onClick={() => {}} /></BoardColumn>
    </Board>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(within(canvas.getByRole('region', { name: 'Phase 2' })).getByText('Dec 13 to Jan 9')).toBeVisible()
    for (const column of canvas.getAllByRole('region')) {
      const add = within(column).getByRole('button', { name: /^New work order to/ })
      await expect(within(column).getByText('Current')).toBeVisible()
      await expect(add.getBoundingClientRect().right).toBeLessThanOrEqual(column.getBoundingClientRect().right)
    }
  },
}

export const WrappingTitle: Story = {
  name: 'Title up to three lines',
  args: { title: 'Ready' },
  argTypes: { count: { table: { disable: true } }, onAdd: { table: { disable: true } }, onMore: { table: { disable: true } } },
  render: args => (
    <Board>
      <BoardColumn title={args.title} width={280}>
        <BoardCard id="WO-1" wrap title="Send reminders" onClick={() => {}} />
        <BoardCard id="WO-2" wrap title="Match every reminder email with the client’s own language, time zone and the template that finance approved in December, then keep a record of each one that went out" onClick={() => {}} />
      </BoardColumn>
    </Board>
  ),
  play: async ({ canvasElement }) => {
    const [short, long] = within(canvasElement).getAllByRole('button', { name: /^WO-/ }).map(card => card.querySelector('.board-card-name')) as [HTMLElement, HTMLElement]
    const linesOf = (name: HTMLElement) => name.getBoundingClientRect().height - parseFloat(getComputedStyle(name).paddingTop)
    await expect(linesOf(long)).toBe(linesOf(short) * 3)
    await expect(long.scrollHeight).toBeGreaterThan(long.clientHeight)
  },
}

export const EmptyColumn: Story = {
  args: { title: 'Backlog', empty: 'No issues. Add one to start the backlog.' },
  argTypes: { count: { table: { disable: true } }, onMore: { table: { disable: true } } },
  render: args => <EmptyDemo {...args} />,
}

export const Interactive: Story = {
  args: { onReveal: fn() },
  argTypes: { onReveal: { table: { disable: true } } },
  render: args => <FullBoard args={args} onReveal={args.onReveal} />,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const column = (name: string) => c.getByRole('region', { name })

    await userEvent.click(c.getByRole('button', { name: 'Add issue to Todo' }))
    await expect(args.onAdd).toHaveBeenCalledWith('todo')
    const dialog = await screen.findByRole('dialog', { name: 'New issue in Todo' })
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Issue title' }), 'Book the launch venue{Enter}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await expect(within(column('Todo')).getByText('3')).toBeVisible()
    await expect(within(column('Todo')).getAllByRole('article')).toHaveLength(3)
    await expect(within(column('Todo')).getByRole('button', { name: 'ADV-98 Book the launch venue' })).toHaveAccessibleDescription('Selected')

    await userEvent.click(c.getByRole('button', { name: 'In Review column options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Hide column' }))
    await expect(c.queryByRole('region', { name: 'In Review' })).not.toBeInTheDocument()
    await expect(c.getByRole('button', { name: /^Show column In Review/ })).toHaveTextContent('1')

    await expect(c.queryByRole('region', { name: 'Done' })).not.toBeInTheDocument()
    await userEvent.click(c.getByRole('button', { name: /^Show column Done/ }))
    await expect(args.onReveal).toHaveBeenCalledWith('done')
    await expect(column('Done')).toBeInTheDocument()
    await expect(c.queryByRole('button', { name: /^Show column Done/ })).not.toBeInTheDocument()

    const card = c.getByRole('button', { name: 'ADV-84 Clean up the client mailing list' })
    card.focus()
    await userEvent.keyboard('{Enter}')
    await expect(card).toHaveAccessibleDescription('Selected')
    await userEvent.keyboard('{Enter}')
    await expect(card).not.toHaveAccessibleDescription('Selected')
  },
}

export const CardActions: Story = {
  args: { onOpen: fn(), onEdit: fn() },
  argTypes: { onOpen: { table: { disable: true } }, onEdit: { table: { disable: true } } },
  render: function CardActionsDemo({ onOpen, onEdit }) {
    const [state, setState] = useState<'open' | 'edit' | null>(null)
    return (
      <Board>
        <BoardColumn title="Todo" count={1} glyph={<StatusIcon status="todo" />}>
          <BoardCard id="ADV-84" title="Clean up the client mailing list" selected={state === 'open'}
            footer={state === 'edit' ? 'Editing title' : state === 'open' ? 'Opened' : 'Created Jan 7'}
            onClick={() => { setState('open'); onOpen?.() }}
            glyph={<IconButton size="sm" icon="edit" label="Edit survey" onClick={() => { setState('edit'); onEdit?.() }} />} />
        </BoardColumn>
      </Board>
    )
  },
  play: async ({ args, canvasElement }) => {
    const c = within(canvasElement)
    const edit = c.getByRole('button', { name: 'Edit survey' })
    const title = c.getByRole('button', { name: /ADV-84/ })
    await userEvent.click(edit)
    await expect(args.onEdit).toHaveBeenCalledTimes(1)
    await expect(args.onOpen).not.toHaveBeenCalled()
    await expect(c.getByText('Editing title')).toBeVisible()
    await userEvent.tab()
    await expect(title).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(args.onOpen).toHaveBeenCalledTimes(1)
    await expect(title).toHaveAccessibleDescription('Selected')
  },
}

export const Narrow: Story = {
  decorators: [Story => <div style={{ width: 'min(320px, 100%)', height: 520 }}><Story /></div>],
  render: args => <FullBoard args={args} />,
  play: async ({ canvasElement }) => {
    const todo = within(canvasElement).getByRole('region', { name: 'Todo' })
    const board = todo.parentElement!
    await expect(todo.getBoundingClientRect().width).toBeLessThanOrEqual(board.clientWidth)
    await expect(board.scrollWidth).toBeGreaterThan(board.clientWidth)
    const add = within(todo).getByRole('button', { name: 'Add issue to Todo' })
    await expect(add.getBoundingClientRect().right).toBeLessThanOrEqual(board.getBoundingClientRect().right)
  },
}
