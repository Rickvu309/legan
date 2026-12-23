import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import type { Block } from '../../../../../shared/index.ts'
import {
  Button, Callout, Crumbs, EmptyState, IconButton, Menu, Panel, PropertyList, Textarea, copyWithToast, toast, useHotkey, usePopover,
} from '../../../design-system/index.ts'
import { pageLink } from '../../../lib/pageLink.ts'
import { hrefTo, navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { AgentButton } from '../../../shell/AgentButton.tsx'
import { Editor } from '../../workspace/documents/index.ts'
import '../../issue/issue.css'
import { listAround } from './fromList.ts'
import { KINDS, listPath, recordPath, type DraftCollection, type RecordKind } from './kinds.ts'
import { SaveNote, SaveProblem } from './SaveNote.tsx'
import { editRecord, type Edits } from './useEdits.ts'
import { nowISO } from './clock.ts'
import './kit.css'

type MenuItems = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>

const INLINE_BELOW = 900
const TOOLS_FOLD_BELOW = 560

type RecordPageProps = {
  kind: RecordKind
  record: { id: string; key: string; title: string; project: string; archivedAt?: string | null }
  edits: Edits
  primary?: ReactNode
  note?: ReactNode
  callout?: ReactNode
  properties: ReactNode
  more?: ReactNode
  menu?: MenuItems
  children: ReactNode
}

export function RecordPage({ kind, record, edits, primary, note, callout, properties, more, menu = [], children }: RecordPageProps) {
  const { name, plural, collection } = KINDS[kind]
  const { key } = record
  const project = useStore(s => s.projects.find(p => p.id === record.project))
  const agentOpen = useStore(s => !!s.agentPanel)
  const body = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(Infinity)
  useLayoutEffect(() => {
    const el = body.current
    if (!el) return
    setRoom(el.clientWidth)
    const observer = new ResizeObserver(([entry]) => setRoom(entry!.contentRect.width))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const inline = agentOpen || room < INLINE_BELOW
  const list = listAround(kind, key)
  const at = list.indexOf(key)
  const back = project ? listPath(kind, project.id) : '/projects'
  const step = (by: number) => { const next = list[at + by]; if (next) navigate(recordPath(kind, next)) }
  useHotkey('j', () => step(1), { enabled: list.length > 1 })
  useHotkey('k', () => step(-1), { enabled: list.length > 1 })
  useHotkey('escape', () => navigate(back))
  const copyLink = () => copyWithToast(pageLink(recordPath(kind, key)), 'Link copied')
  const copyId = () => copyWithToast(key, 'ID copied')
  useHotkey('mod+shift+,|mod+<', copyLink)
  useHotkey('mod+.', copyId)
  const options = usePopover<HTMLButtonElement>()
  const crumbs = (
    <Crumbs
      items={[
        { label: project ? plural : 'Projects', to: back },
        { label: <span className="iss-crumb-record"><span className="iss-crumb-id">{key}</span><span className="iss-crumb-title" title={record.title}>{record.title}</span></span> },
      ]}
      after={<IconButton ref={options.ref} icon="more" label={`${name} options`} pressed={options.open} onClick={options.toggle} />} />
  )
  return (
    <Panel className="iss-page fac-page" bodyClassName="iss-body" bodyRef={body} title={crumbs} data-drawer={agentOpen || undefined} data-inline={inline || undefined}
      actions={<>
        <SaveNote edits={edits} />
        {list.length > 1 && (
          <div className="iss-pager" role="group" aria-label={`${plural} in this list`}>
            <span className="iss-pager-at"><b>{at + 1}</b> / {list.length}</span>
            <IconButton icon="chevronUp" label={`Previous ${name.toLowerCase()}`} keys="K" disabled={at <= 0} onClick={() => step(-1)} />
            <IconButton icon="chevronDown" label={`Next ${name.toLowerCase()}`} keys="J" disabled={at >= list.length - 1} onClick={() => step(1)} />
          </div>
        )}
      </>}>
      {options.open && (
        <Menu anchor={options.anchor} onClose={options.close} width={237} items={[
          { id: 'link', label: 'Copy link', icon: 'link', shortcut: '⌘ ⇧ ,', onSelect: copyLink },
          { id: 'id', label: 'Copy ID', icon: 'copy', shortcut: '⌘ .', onSelect: copyId },
          ...menu,
        ]} />
      )}
      <div className="iss-tools">
        {inline && primary}
        {room >= TOOLS_FOLD_BELOW && <IconButton icon="link" label="Copy link" keys="Mod Shift ," kind="secondary" onClick={copyLink} />}
        {room >= TOOLS_FOLD_BELOW && <IconButton icon="copy" label="Copy ID" keys="Mod ." kind="secondary" onClick={copyId} />}
        <AgentButton className={'iss-agent' + (room < TOOLS_FOLD_BELOW ? ' is-icon' : '')} context={{ type: 'project', id: record.project }} />
      </div>
      <div className="iss-grid">
        <div className="iss-main">
          <Title key={record.id} label={`${name} title`} value={record.title} onChange={title => edits.edit({ title })} />
          {inline && note && <p className="fac-note">{note}</p>}
          {inline && <PropertyList className="iss-inline">{properties}</PropertyList>}
          <SaveProblem edits={edits} recordKey={key} />
          {record.archivedAt && (
            <Callout size="sm" title={`${key} is archived`}>
              <p>It’s hidden from the project’s list. Everything in it is kept.</p>
              <Button size="sm" onClick={() => editRecord(collection, record.id, { archivedAt: null })}>Restore</Button>
            </Callout>
          )}
          {!project && <Callout tone="pending" size="sm" icon="alert" title="This project was deleted"><p>{key} is kept, and you can still read, edit and copy it. Nothing new can start from it.</p></Callout>}
          {callout}
          {children}
          {inline && more && <PropertyList className="fac-inline-more">{more}</PropertyList>}
        </div>
        {!inline && (
          <aside className="iss-side" aria-label={`${name} details`}>
            {(primary || note) && <div className="fac-next">{primary}{note && <p className="fac-note">{note}</p>}</div>}
            <PropertyList className="iss-props">{properties}{more}</PropertyList>
          </aside>
        )}
      </div>
    </Panel>
  )
}

type TitleProps = { label: string; value: string; onChange: (title: string) => void; selected?: boolean; className?: string }

export function Title({ label, value, onChange, selected = false, className = 'iss-title type-title' }: TitleProps) {
  const [text, setText] = useState(value)
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (selected) field.current?.select() }, [selected])
  const before = useRef<string | null>(null)
  const undone = useRef(false)
  useEffect(() => { if (before.current === null) setText(value) }, [value])
  return (
    <Textarea ref={field} bare autoSize rows={1} className={className} aria-label={label} placeholder={label} value={text}
      onFocus={() => { before.current = value }}
      onChange={e => {
        const next = e.target.value.replace(/\n/g, ' ')
        setText(next)
        if (next.trim()) onChange(next.trim())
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
        onChange(was)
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

export function RefRow({ kind, record, mark, end }: { kind: RecordKind; record: { key: string; title: string }; mark?: ReactNode; end?: ReactNode }) {
  return (
    <a className="fac-ref" href={hrefTo(recordPath(kind, record.key))}>
      {mark}<span className="type-id fac-ref-id">{record.key}</span><span className="fac-ref-title">{record.title}</span>{end && <span className="fac-ref-end">{end}</span>}
    </a>
  )
}

const ARRIVING = new Set(['starting', 'connecting'])

export function RecordNotFound({ kind, id }: { kind: RecordKind; id: string }) {
  const { name } = KINDS[kind]
  const arriving = useStore(s => ARRIVING.has(s.remote?.status ?? 'live'))
  if (arriving) return <Panel title="" aria-busy="true" />
  return (
    <Panel title={<Crumbs items={[{ label: 'Projects', to: '/projects' }, { label: 'Not found' }]} />}>
      <EmptyState variant="compact" title={`${name} not found`} text={`${id} was moved, archived or never existed.`}>
        <Button kind="primary" onClick={() => navigate('/projects')}>Back to projects</Button>
      </EmptyState>
    </Panel>
  )
}
