import { useRef } from 'react'
import { Button, ContextMenu, Icon, IconButton, Tag } from '../../../design-system/index.ts'
import { StageMark } from '../kit/marks.tsx'
import { addPhase, phaseState, spanText } from '../phases/phases.ts'
import type { OrderGroup } from './arrange.ts'
import { BlockedTag } from './BoardOrderCard.tsx'
import { useCards } from './dragCards.ts'
import { isLate } from './roadmapRows.ts'
import type { OrdersViewProps } from './viewProps.ts'

const SCROLL = { x: '.wor-list', y: '.wor-list' }

export function RoadmapList({ project, facts, view, set, openId, onOpen, onAdd, groups }: OrdersViewProps & { groups: OrderGroup[] }) {
  const root = useRef<HTMLDivElement>(null)
  const { held, menu, said, onKeyDown, onFocus, onPointerDown } = useCards({ root, groups, walk: 'rows', scroll: SCROLL, closed: view.closed, project, facts, view, set, openId, onOpen })
  return (
    <div ref={root} className="wor-phone" onPointerDown={onPointerDown} onKeyDown={onKeyDown} onFocus={onFocus}>
      <div className="wor-list">
        {groups.map(group => {
          const { id, label, phase, rows, done, counted } = group
          const open = !view.closed.includes(id)
          const about = [phase && (spanText(phase) || 'No dates'), counted ? `${done} of ${counted} delivered` : !rows.length && 'No work orders'].filter(Boolean).join(', ')
          return (
            <section key={id} className="wor-section" aria-label={label} data-drop={id} data-verdict={held?.carried ? held.verdicts.get(id)?.kind : undefined}>
              <Button kind="ghost" className="wob-plain wor-section-head" aria-label={[label, about].filter(Boolean).join(', ')} aria-expanded={open} onClick={() => set({ closed: open ? [...view.closed, id] : view.closed.filter(one => one !== id) })}>
                <span className="wor-caret"><Icon name="caretDown" /></span>
                <span className="wor-section-text">
                  <span className="wor-section-name"><b>{label}</b>{phase && phaseState(phase, facts.phases, facts.today) === 'current' && <Tag>Current</Tag>}</span>
                  <span className="wor-quiet">{about}</span>
                </span>
              </Button>
              {counted > 0 && <span className="wor-section-share" aria-hidden="true"><span style={{ transform: `scaleX(${done / counted})` }} /></span>}
              {open && (
                <div role="list" aria-label={`${label} work orders`}>
                  {rows.map(row => (
                    <ContextMenu key={row.id} className="wor-item" role="listitem" data-card={row.id} data-in={id} data-grab="" data-held={held?.id === row.id || undefined} data-open={openId === row.id || undefined} items={() => menu(row)} width={240}>
                      {(show, isOpen) => (
                        <>
                          <StageMark stage={row.stage} latestAttempt={row.state} />
                          <span className="wor-item-text">
                            <Button kind="ghost" className="wob-plain wob-road-open" aria-label={`${row.key} ${row.name || 'Untitled'}`} onClick={() => onOpen(row.key)}>{row.name || 'Untitled'}</Button>
                            <span className="wor-item-more"><span className="wor-quiet">{row.key}</span><span className="wor-quiet">{row.short}</span>{isLate(row, phase, facts.today) && <Tag tone="danger" icon="clock">Late</Tag>}<BlockedTag row={row} /></span>
                          </span>
                          <IconButton icon="more" label={`Options for ${row.key}`} tooltip={false} aria-haspopup="menu" aria-expanded={isOpen} onClick={show} />
                        </>
                      )}
                    </ContextMenu>
                  ))}
                  <Button kind="ghost" icon="plus" className="wob-plain wor-item-add" aria-label={`Add work order to ${label}`} onClick={() => onAdd(group)}>Add work order</Button>
                </div>
              )}
            </section>
          )
        })}
        <Button icon="plus" className="wor-list-phase" onClick={() => addPhase(project)}>Add phase</Button>
      </div>
      <div role="status" className="sr-only">{said}</div>
    </div>
  )
}
