import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { Board, BoardColumn, BoardCard, BoardHiddenRail } from './Board.jsx'
import { Chip, LabelChip } from '../../components/data-display/Chip/Chip.jsx'
import { StatusIcon } from '../../components/data-display/Status/Status.jsx'
import { Icon } from '../../icons/Icon.jsx'

export default {
  title: 'Layout/Board',
  component: BoardColumn,
  subcomponents: { Board, BoardCard, BoardHiddenRail },
  args: { title: 'Todo', count: 2, onAdd: fn(), onMore: fn(), addLabel: 'Add issue' },
  argTypes: {
    title: { description: 'Column name, usually a Status.' },
    count: { description: 'Cards in the column.' },
    glyph: { control: false, description: 'Icon before the title, usually a StatusIcon.' },
    onMore: { description: 'Shows the round more button and is called when it is clicked.' },
    onAdd: { description: 'Shows the round add button and is called when it is clicked.' },
    addLabel: { description: 'Tooltip of the add button; its accessible name is "<addLabel> to <title>".' },
    empty: { control: 'text', description: 'Shown in place of cards when the column has none.' },
    width: { control: { type: 'number' }, description: 'Column width in px (324 by default).' },
    children: { table: { disable: true } }, className: { table: { disable: true } },
  },
  parameters: {
    layout: 'fullscreen',
    docs: { description: { component: 'A Kanban board: status columns of Raised issue cards (id, parent crumb, assignee, status and title, chips, created date) and a rail of hidden columns that reveal on click.' } },
  },
  decorators: [Story => <div style={{ height: 520, background: 'var(--panel)' }}><Story /></div>],
}

const project = <Chip icon="project">Q1 launch</Chip>
const CARDS = {
  todo: [
    { id: 'MKT-84', parent: 'Draft the Q1 launch email', assignee: 'mv', title: 'Prepare the audience survey', chips: <>{project}<LabelChip id="audience" /></>, footer: 'Created Jan 7' },
    { id: 'MKT-85', assignee: 'hp', title: 'Prepare the webinar outline', chips: <><Chip icon="project">Q1 webinar</Chip><LabelChip id="event" /></>, footer: 'Created Jan 8' },
  ],
  'in-progress': [
    { id: 'MKT-82', assignee: 'ln', title: 'Review the launch FAQ', chips: <>{project}<LabelChip id="brief" /></>, footer: 'Created Jan 6' },
  ],
  'in-review': [
    { id: 'MKT-1', parent: 'Q1 launch', assignee: 'mv', title: 'Draft the Q1 launch email', chips: <>{project}<LabelChip id="email" /><Chip icon="draftDoc">Draft</Chip></>, footer: 'Created Jan 3' },
  ],
  backlog: [{ id: 'MKT-96', assignee: 'ln', title: 'Plan the spring newsletter', footer: 'Created Jan 9' }],
  done: [{ id: 'MKT-90', assignee: 'mv', title: 'Pick the launch date', footer: 'Created Dec 28' }],
  canceled: [],
  triage: [{ id: 'MKT-97', title: 'Customer asked about pricing', footer: 'Created Jan 10' }],
}
const LABELS = { triage: 'Triage', backlog: 'Backlog', todo: 'Todo', 'in-progress': 'In Progress', 'in-review': 'In Review', done: 'Done', canceled: 'Canceled' }
const glyphFor = id => id === 'triage' ? <Icon name="railInbox" color="var(--pending)" /> : <StatusIcon status={id} />

function Cards({ status, selected, onPick }) {
  return CARDS[status].map(c => (
    <BoardCard key={c.id} {...c} status={status} selected={selected === c.id} onClick={onPick && (() => onPick(c.id))} />
  ))
}

function FullBoard({ args, initialHidden = ['triage', 'backlog', 'done', 'canceled'], onReveal }) {
  const [hidden, setHidden] = useState(initialHidden)
  const [selected, setSelected] = useState(null)
  const shown = Object.keys(LABELS).filter(id => !hidden.includes(id))
  return (
    <Board>
      {shown.map(id => (
        <BoardColumn key={id} title={LABELS[id]} count={CARDS[id].length} glyph={glyphFor(id)} onAdd={args.onAdd} onMore={args.onMore} addLabel={args.addLabel} empty="No issues">
          <Cards status={id} selected={selected} onPick={setSelected} />
        </BoardColumn>
      ))}
      <BoardHiddenRail
        items={hidden.map(id => ({ id, label: LABELS[id], glyph: glyphFor(id), count: CARDS[id].length }))}
        onReveal={id => { setHidden(h => h.filter(x => x !== id)); onReveal?.(id) }} />
    </Board>
  )
}

export const Playground = { render: args => <FullBoard args={args} /> }

export const SelectedCard = {
  render: args => (
    <Board>
      <BoardColumn {...args} title="In Review" count={1} glyph={<StatusIcon status="in-review" />}>
        <BoardCard {...CARDS['in-review'][0]} status="in-review" selected onClick={fn()} />
        <BoardCard id="MKT-92" parent="Draft the Q1 launch email" assignee="ln" status="in-review" title="Confirm the 248 recipients" dragging footer="Created Jan 4" />
      </BoardColumn>
    </Board>
  ),
}

export const EmptyColumn = {
  args: { title: 'Canceled', count: 0, empty: 'No issues' },
  render: args => <Board><BoardColumn {...args} glyph={<StatusIcon status="canceled" />} /></Board>,
}

export const Interactive = {
  args: { onReveal: fn() },
  argTypes: { onReveal: { table: { disable: true } } },
  render: args => <FullBoard args={args} onReveal={args.onReveal} />,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Add issue to Todo' }))
    await expect(args.onAdd).toHaveBeenCalled()
    await expect(c.queryByRole('region', { name: 'Done' })).not.toBeInTheDocument()
    await userEvent.click(c.getByRole('button', { name: 'Show Done column' }))
    await expect(args.onReveal).toHaveBeenCalledWith('done')
    await expect(c.getByRole('region', { name: 'Done' })).toBeInTheDocument()
    await expect(c.queryByRole('button', { name: 'Show Done column' })).not.toBeInTheDocument()
    const card = c.getByRole('button', { name: /MKT-84/ })
    await userEvent.click(card)
    await expect(card).toHaveAttribute('data-selected', 'true')
  },
}
