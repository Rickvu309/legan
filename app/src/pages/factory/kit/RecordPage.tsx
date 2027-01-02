import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import type { Block } from '../../../../../shared/index.ts'
import { Button, Crumbs, EmptyState, Panel, Textarea, Tooltip, toast, useCut } from '../../../design-system/index.ts'
import { FACTORY_START } from '../frame/paths.ts'
import { hrefTo, navigate } from '../../../lib/router.ts'
import { Editor } from '../../workspace/documents/index.ts'
import '../../issue/issue.css'
import { nowISO } from './clock.ts'
import { KINDS, listPath, recordPath, type DraftCollection, type RecordKind } from './kinds.ts'
import { LeftText } from './LeftText.tsx'
import { useArriving } from './useArriving.ts'
import { editRecord, useLeftText } from './useEdits.ts'
import './kit.css'

type TitleProps = { label: string; value: string; onChange: (title: string) => void; selected?: boolean; className?: string }

export function Title({ label, value, onChange, selected = false, className = 'iss-title' }: TitleProps) {
  const [text, setText] = useState(value)
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (selected) field.current?.select() }, [selected])
  const before = useRef<string | null>(null)
  const undone = useRef(false)
  const typed = useRef(value)
  useEffect(() => {
    if (typed.current === value) return
    typed.current = value
    if (before.current !== null) before.current = value
    setText(value)
  }, [value])
  const send = (title: string) => {
    typed.current = title
    onChange(title)
  }
  return (
    <Textarea ref={field} bare autoSize rows={1} className={className.split(' ').includes('type-title') ? className : className + ' type-title'} aria-label={label} placeholder={label} value={text}
      onFocus={() => { before.current = value }}
      onChange={e => {
        const next = e.target.value.replace(/\n/g, ' ')
        setText(next)
        if (next.trim()) send(next.trim())
      }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          undone.current = true
          e.currentTarget.blur()
        }
      }}
      onBlur={() => {
        const was = before.current ?? value
        before.current = null
        const undo = undone.current
        undone.current = false
        if (text.trim() && !undo) return setText(text.trim())
        setText(was)
        send(was)
      }} />
  )
}

export function archiveRecord(kind: RecordKind, record: { id: string; key: string; project: string }): void {
  const collection: DraftCollection = KINDS[kind].collection
  editRecord(collection, record.id, { archivedAt: nowISO() })
  navigate(listPath(kind, record.project))
  toast(`${record.key} archived`, { action: 'Undo', onAction: () => editRecord(collection, record.id, { archivedAt: null }) })
}

const hasText = (block: Block): boolean => block.type !== 'p' || ('text' in block && !!block.text?.trim())

const withoutEmptyEnd = (blocks: Block[]): Block[] => blocks.slice(0, blocks.findLastIndex(hasText) + 1)

type RecordBodyProps = { id: string; value: Block[]; placeholder: string; onChange?: (next: Block[]) => void; controls?: ComponentProps<typeof Editor>['controls'] }

export function RecordBody({ id, value, placeholder, onChange, controls }: RecordBodyProps) {
  const [initial] = useState(value)
  const typed = useRef<Block[]>(value)
  const [incoming, setIncoming] = useState<Block[]>()
  useEffect(() => {
    if (typed.current === value || JSON.stringify(typed.current) === JSON.stringify(value)) return
    typed.current = value
    setIncoming(value)
  }, [value])
  return (
    <div className="fac-body">
      <Editor key={id} initial={initial} incoming={incoming} placeholder={placeholder} readOnly={!onChange} controls={controls} onChange={blocks => {
        typed.current = withoutEmptyEnd(blocks)
        onChange?.(typed.current)
      }} />
    </div>
  )
}

export function Section({ title, count, action, children }: { title: string; count?: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="fac-section" aria-label={title}>
      <div className="fac-section-head"><h2 className="fac-head">{title} {!!count && <span className="fac-count">{count}</span>}</h2>{action}</div>
      {children}
    </section>
  )
}

export function RefRow({ kind, record, mark, end, onClick }: { kind: RecordKind; record: { key: string; title: string }; mark?: ReactNode; end?: ReactNode; onClick?: () => void }) {
  const [title, cut] = useCut<HTMLSpanElement>()
  return (
    <Tooltip label={cut ? record.title : ''} align="start">
      <a className="fac-ref press-row" href={hrefTo(recordPath(kind, record.key))} onClick={onClick}>
        {mark}<span className="type-id fac-ref-id">{record.key}</span><span ref={title} className="fac-ref-title" dir="auto">{record.title}</span>{end && <span className="fac-ref-end">{end}</span>}
      </a>
    </Tooltip>
  )
}

export function RecordNotFound({ kind, id }: { kind: RecordKind; id: string }) {
  const { name, collection } = KINDS[kind]
  const arriving = useArriving()
  const left = useLeftText(collection, id)
  if (arriving) return <Panel title="" aria-busy="true" />
  if (left) return <Panel title={<Crumbs items={[{ label: 'Factory', to: FACTORY_START }, { label: id }]} />}><LeftText id={id} left={left} /></Panel>
  return (
    <Panel title={<Crumbs items={[{ label: 'Factory', to: FACTORY_START }, { label: 'Not found' }]} />}>
      <EmptyState variant="compact" title={`${name} not found`}>
        <Button kind="primary" onClick={() => navigate(FACTORY_START)}>Back to Factory</Button>
      </EmptyState>
    </Panel>
  )
}
