import { useState, type ReactNode } from 'react'
import { Chip, GroupHead, Row, VirtualList, useHotkey } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { openedFrom } from './fromList.ts'
import { KINDS, recordPath, type RecordKind } from './kinds.ts'
import './kit.css'

export type RecordRow = { key: string; title: string; mark?: ReactNode; chips?: readonly string[]; words: string; short?: string; date: string }

export type RecordGroup = { id: string; label?: string; rows: readonly RecordRow[] }

const VIRTUAL_OVER = 60

export function RecordList({ kind, groups, empty }: { kind: RecordKind; groups: readonly RecordGroup[]; empty: ReactNode }) {
  const [shut, setShut] = useState<readonly string[]>([])
  const [focused, setFocused] = useState<string | null>(null)
  const filled = groups.filter(g => g.rows.length)
  const keys = filled.flatMap(g => shut.includes(g.id) ? [] : g.rows.map(r => r.key))
  const at = focused ? keys.indexOf(focused) : -1
  const go = (to: number) => setFocused(keys[Math.max(0, Math.min(keys.length - 1, to))] ?? null)
  const remember = () => openedFrom({ kind, keys })
  useHotkey('j|arrowdown', () => go(at + 1))
  useHotkey('k|arrowup', () => go(at - 1))
  useHotkey('enter|o', () => {
    remember()
    navigate(recordPath(kind, keys[at]!))
  }, { enabled: at >= 0 })
  if (!filled.length) return empty
  return (
    <div className="fac-list" onClickCapture={remember}>
      {filled.map(group => {
        const open = !shut.includes(group.id)
        const toggle = () => setShut(ids => open ? [...ids, group.id] : ids.filter(id => id !== group.id))
        return (
          <div key={group.id} role="group" aria-label={group.label ?? KINDS[kind].plural}>
            {group.label && <GroupHead label={group.label} count={group.rows.length} open={open} onToggle={toggle} />}
            {open && <VirtualList items={group.rows} itemKey={r => r.key} threshold={VIRTUAL_OVER} activeKey={focused}
              renderItem={r => <ListRow key={r.key} kind={kind} row={r} focused={r.key === focused} />} />}
          </div>
        )
      })}
    </div>
  )
}

function ListRow({ kind, row, focused }: { kind: RecordKind; row: RecordRow; focused: boolean }) {
  return (
    <Row className="fac-row" focused={focused} title={row.title} to={recordPath(kind, row.key)}
      leading={<><span className="type-id fac-key">{row.key}</span>{row.mark}</>}
      trailing={(
        <span className="fac-row-end">
          {!!row.chips?.length && <span className="fac-chips">{row.chips.map(text => <Chip key={text}>{text}</Chip>)}</span>}
          <span className="fac-words">{row.short && row.short !== row.words && <span className="fac-short" aria-hidden="true">{row.short}</span>}<span className="fac-full">{row.words}</span></span>
          <span className="date fac-date">{row.date}</span>
        </span>
      )} />
  )
}
