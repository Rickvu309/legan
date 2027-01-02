import { useMemo } from 'react'
import type { PullRequest, WorkOrderGrouping, WorkOrderSort } from '../../../../../shared/index.ts'
import { Avatar, Button, CellText, Icon, PriorityIcon, Tag, Tooltip, priorityLabel, useCut, useRowAlone, useRowStop, type RecordTableColumn } from '../../../design-system/index.ts'
import { asksYou } from '../home/home.ts'
import { useStore } from '../../../lib/store.ts'
import { dayText } from '../kit/kinds.ts'
import { useRecords } from '../kit/useEdits.ts'
import type { OrderFacts } from './arrange.ts'
import { editOrder, pickBlueprint } from './changes.ts'
import { assigneeItems, blueprintItems, labelItems, phaseItems, priorityItems, stageItems, typeItems, type MenuItem } from './menus.tsx'
import { blockersOf, blockerWords } from './waiting.ts'
import { typeLabel, type OrderRow } from './row.ts'
import { RowMark } from './OrderStage.tsx'
import { sentence } from '../press/words.ts'
import './orders-icons.ts'

export const COLUMNS = [
  { id: 'stage', label: 'Stage' },
  { id: 'priority', label: 'Priority' },
  { id: 'assignee', label: 'Assignee' },
  { id: 'phase', label: 'Phase' },
  { id: 'type', label: 'Type' },
  { id: 'blueprint', label: 'Blueprint' },
  { id: 'labels', label: 'Labels' },
  { id: 'pull', label: 'Pull request' },
  { id: 'updated', label: 'Updated' },
] as const

export const SORTS: readonly WorkOrderSort[] = ['name', 'stage', 'priority', 'assignee', 'phase', 'type', 'updated']

export const columnOf = (group: WorkOrderGrouping): string | null => group === 'label' ? 'labels' : group === 'none' || group === 'stage' ? null : group

export const pinsMayChange = ({ order, stage }: OrderRow): boolean => !order.attempts && (stage === 'draft' || stage === 'ready')

const SEARCH_FROM = 9

const textOf = (item: MenuItem): string => String(item.searchText ?? item.label ?? '').toLowerCase()

function menu(label: string, size: number, build: () => MenuItem[]) {
  return {
    label, search: size >= SEARCH_FROM,
    items: (query: string) => query ? build().filter(one => !one.separator && textOf(one).includes(query.toLowerCase())) : build(),
  }
}

const PULLS = { open: { icon: 'woPullOpen', word: 'open' }, merged: { icon: 'woPullMerged', word: 'merged' }, closed: { icon: 'woPullClosed', word: 'closed' } } as const

export const pullWords = ({ number, state }: PullRequest): string => `#${number}, ${PULLS[state].word}`

const PullMark = ({ pull }: { pull: PullRequest }) => <Icon name={PULLS[pull.state].icon} size={14} className={`ot-pull-${pull.state}`} />

const Quiet = ({ icon, children }: { icon?: string; children: string }) => <span className="ot-quiet">{icon && <Icon name={icon} />}<span className={icon ? 'sr-only' : ''}>{children}</span></span>

export type Folds = { count: (id: string) => number; open: (id: string) => boolean; toggle: (id: string) => void }

function Fold({ id, folds }: { id: string; folds: Folds }) {
  const count = folds.count(id)
  if (!count) return null
  const open = folds.open(id)
  return (
    <Tooltip label={open ? 'Hide child work orders' : 'Show child work orders'}>
      <Button size="sm" kind="ghost" className="ot-fold" aria-expanded={open} aria-label={`${count} child work ${count === 1 ? 'order' : 'orders'}`} onClick={() => folds.toggle(id)}><Icon name="caretDown" />{count}</Button>
    </Tooltip>
  )
}

const needsYou = ({ order: { line }, stage }: OrderRow): boolean => line ? line.why.kind === 'not_merged' || line.why.kind === 'unseen' || line.why.kind === 'refused' : asksYou(stage)

function Why({ icon, children }: { icon?: string; children: string }) {
  const [text, cut] = useCut<HTMLSpanElement>()
  const stop = useRowStop()
  return <Tooltip label={cut ? children : ''}><span className="ot-why" tabIndex={cut ? stop ? 0 : -1 : undefined}>{icon && <Icon name={icon} size={14} />}<span ref={text}>{children}</span></span></Tooltip>
}

function NameCell({ row, folds }: { row: OrderRow; folds: Folds }) {
  const alone = useRowAlone()
  const blockers = blockersOf(row).map(blockerWords)
  return (
    <>
      <CellText trail={(
        <span className="ot-trail">
          <span className="ot-marks">
            {needsYou(row) && <Tooltip label={`${row.key} needs you. ${sentence(row.why ?? row.words)}`}><span className="fac-decision"><Icon name="alert" size={13} /><span className="sr-only">Needs you</span></span></Tooltip>}
            <Fold id={row.id} folds={folds} />
            {blockers.length > 0 && <Tooltip label={<>Blocked by {blockers.join(', ')}</>}><span className="ot-blocked"><Icon name="woBlocked" size={14} /><span className="sr-only">Blocked by {blockers.join(', ')}</span></span></Tooltip>}
            {row.pull && <Tooltip label={`Pull request ${pullWords(row.pull)}`}><span className="ot-mark"><PullMark pull={row.pull} /><span className="sr-only">Pull request {pullWords(row.pull)}</span></span></Tooltip>}
          </span>
          {row.why ? <Why icon="clock">{row.why}</Why> : row.conflict && <Why>{row.conflict}</Why>}
          <span className="ot-key">{row.key}</span>
        </span>
      )}>{row.name || 'Untitled'}</CellText>
      {alone && <span className="ot-stage-under">{row.short === row.words ? row.words : <><span aria-hidden="true">{row.short}</span><span className="sr-only">{row.words}</span></>}</span>}
      {(row.why ?? row.conflict) && <span className="ot-why-under">{row.why ?? row.conflict}</span>}
    </>
  )
}

const StageCell = ({ row }: { row: OrderRow }) => (
  <Tooltip label={row.short === row.words ? '' : row.words}>
    <Tag tone={row.tone} iconNode={<RowMark row={row} />}>
      {row.short === row.words ? row.words : <><span aria-hidden="true">{row.short}</span><span className="sr-only">{row.words}</span></>}
    </Tag>
  </Tooltip>
)

function LabelsCell({ ids, facts }: { ids: readonly string[]; facts: OrderFacts }) {
  const [name, cut] = useCut<HTMLSpanElement>()
  const own = facts.labels.filter(one => ids.includes(one.id))
  if (!own.length) return <Quiet>None</Quiet>
  return (
    <Tooltip label={cut || own.length > 1 ? own.map(one => one.name).join(', ') : ''}>
      <span className="ot-labels">
        <span className="wo-dot" style={{ background: own[0]!.color }} />
        <span ref={name} className="ot-cut">{own[0]!.name}</span>
        {own.length > 1 && <span className="ot-more"><span aria-hidden="true">+{own.length - 1}</span><span className="sr-only">, {own.slice(1).map(one => one.name).join(', ')}</span></span>}
      </span>
    </Tooltip>
  )
}

export function useOrderColumns(project: string, facts: OrderFacts, group: WorkOrderGrouping, folds: Folds): RecordTableColumn<OrderRow>[] {
  const me = useStore(s => s.session.me)
  const blueprints = useRecords('blueprints', project)
  return useMemo(() => {
    const { people, phases, labels } = facts
    const names = new Map(people.map(one => [one.id, one.name]))
    const phaseNames = new Map(phases.map(one => [one.id, one.name]))
    const columns: RecordTableColumn<OrderRow>[] = [
      { key: 'name', label: 'Name', sortable: true, minWidth: 160, fit: row => [row.name || 'Untitled', (row.why ?? row.conflict ? 220 : 0) + 52 + 24 * [needsYou(row), folds.count(row.id) > 0, folds.count(row.id) > 0, blockersOf(row).length > 0, !!row.pull].filter(Boolean).length], render: row => <NameCell row={row} folds={folds} /> },
      { key: 'stage', label: 'Stage', sortable: true, width: 'var(--ot-stage, clamp(118px, 36cqi, 140px))', minWidth: 104, foldBelow: 330, render: row => <StageCell row={row} />, menu: row => menu('Stage', 0, () => stageItems(row)) },
      {
        key: 'priority', label: 'Priority', sortable: true, width: 80, minWidth: 72, foldBelow: 812,
        render: row => <span className="ot-priority"><PriorityIcon priority={row.priority} /><span className="ot-word">{priorityLabel(row.priority)}</span></span>,
        menu: row => menu('Priority', 0, () => priorityItems(row.priority, priority => editOrder(row.id, { priority }))),
      },
      {
        key: 'assignee', label: 'Assignee', sortable: true, width: 142, minWidth: 92, foldBelow: 724, fit: row => [names.get(row.assignee ?? '') ?? '', 28],
        render: row => row.assignee && names.has(row.assignee) ? <><Avatar id={row.assignee} size={20} /><CellText>{names.get(row.assignee)}</CellText></> : <Quiet icon="person">No assignee</Quiet>,
        menu: row => menu('Assignee', people.length, () => assigneeItems(people, me, row.assignee, assignee => editOrder(row.id, { assignee }))),
      },
      {
        key: 'phase', label: 'Phase', sortable: true, width: 160, foldBelow: 640, fit: row => [phaseNames.get(row.phase ?? '') ?? ''],
        render: row => row.phase && phaseNames.has(row.phase) ? <CellText>{phaseNames.get(row.phase)}</CellText> : <Quiet>No phase</Quiet>,
        menu: row => menu('Phase', phases.length, () => phaseItems(phases, project, row.phase, phase => editOrder(row.id, { phase }))),
      },
      { key: 'type', label: 'Type', sortable: true, width: 124, foldBelow: 640, render: row => typeLabel(row.type), menu: row => menu('Type', 0, () => typeItems(row.type, type => editOrder(row.id, { type }))) },
      {
        key: 'blueprint', label: 'Blueprint', width: 220, foldBelow: 640, fit: row => [row.blueprint?.name ?? '', 48],
        render: row => row.blueprint ? <CellText trail={row.blueprint.key}>{row.blueprint.name}</CellText> : <Quiet>No blueprint</Quiet>,
        menu: row => pinsMayChange(row) ? menu('Blueprint', blueprints.length, () => blueprintItems(blueprints, row.blueprint?.id ?? null, (id, revision) => pickBlueprint(row.id, id, revision))) : null,
      },
      { key: 'labels', label: 'Labels', width: 148, foldBelow: 640, render: row => <LabelsCell ids={row.labels} facts={facts} />, menu: row => menu('Labels', labels.length, () => labelItems(labels, row.labels, ids => editOrder(row.id, { labels: ids }))) },
      {
        key: 'pull', label: 'Pull request', width: 128, foldBelow: 640,
        render: ({ pull }) => pull ? <a className="ot-pull" href={pull.url} target="_blank" rel="noreferrer" tabIndex={-1}><PullMark pull={pull} />#{pull.number}<span className="ot-state">{PULLS[pull.state].word}</span></a> : <Quiet>None</Quiet>,
      },
      { key: 'updated', label: 'Updated', sortable: true, width: 88, foldBelow: 920, render: row => <span className="ot-quiet">{dayText(row.updated)}</span> },
    ]
    return columns.filter(one => one.key !== columnOf(group))
  }, [project, facts, group, me, blueprints, folds])
}
