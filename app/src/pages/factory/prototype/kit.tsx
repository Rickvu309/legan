import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react'
import type { Block, Criterion, WorkOrderStage } from '../../../../../shared/index.ts'
import {
  Button, Crumbs, EmptyState, Icon, IconButton, Menu, Panel, StatusIcon, Textarea, WorkSessionMark, WorkSpinner, copyWithToast, toast, useHotkey, usePopover, type PropertyList,
} from '../../../design-system/index.ts'
import type { ComponentProps } from 'react'
import { navigate } from '../../../lib/router.ts'
import { AgentButton } from '../../../shell/AgentButton.tsx'
import { Editor } from '../../workspace/documents/index.ts'
import '../../issue/index.tsx'
import '../../workspace/index.tsx'
import '../../assist/index.tsx'
import { edited, useWorld } from './state.tsx'
import { PROJECT } from './world.ts'
import './prototype.css'

export type Tab = 'requirements' | 'blueprints' | 'work-orders'

export const tabPath = (tab: Tab) => `/project/${PROJECT.id}?tab=${tab}`

export const STAGES: Record<WorkOrderStage, { words: string; group: string; mark: ReactNode }> = {
  draft: { words: 'Draft', group: 'Draft', mark: <StatusIcon status="backlog" /> },
  ready: { words: 'Ready', group: 'Ready', mark: <StatusIcon status="todo" /> },
  queued: { words: 'Waiting for a computer', group: 'Working', mark: <WorkSessionMark status="waiting" /> },
  running: { words: 'Building', group: 'Working', mark: <WorkSpinner /> },
  needs_input: { words: 'Needs your input', group: 'Needs you', mark: <WorkSessionMark status="needs-review" /> },
  failed: { words: 'Build failed', group: 'Needs you', mark: <WorkSessionMark status="failed" /> },
  review: { words: 'Ready for review', group: 'Needs you', mark: <StatusIcon status="in-review" /> },
  changes_requested: { words: 'Changes requested', group: 'Needs you', mark: <StatusIcon status="in-progress" /> },
  accepted: { words: 'Accepted, not delivered', group: 'Needs you', mark: <Icon name="check" className="pf-accepted" /> },
  delivering: { words: 'Delivering', group: 'Working', mark: <WorkSpinner /> },
  delivery_failed: { words: 'Delivery failed', group: 'Needs you', mark: <WorkSessionMark status="failed" /> },
  delivered: { words: 'Delivered', group: 'Delivered', mark: <StatusIcon status="done" /> },
  canceled: { words: 'Canceled', group: 'Canceled', mark: <StatusIcon status="canceled" /> },
}

export const GROUPS = ['Needs you', 'Working', 'Ready', 'Draft', 'Delivered', 'Canceled']

export const StageMark = ({ stage }: { stage: WorkOrderStage }) => <span className="pf-mark">{STAGES[stage].mark}</span>

type Spec = { revision: number | null; revisionMark: string | null; approved?: { revision: number } | null }

export const specWords = (r: Spec) => !r.revision ? 'Draft' : edited(r) ? `Edited since revision ${r.approved?.revision ?? r.revision}` : r.approved !== undefined ? r.approved ? 'Approved' : 'Draft' : `Revision ${r.revision}`

export function SpecMark({ record }: { record: Spec }) {
  const mark = !record.revision ? <StatusIcon status="backlog" /> : edited(record) ? <Icon name="pencil" className="pf-edited" />
    : record.approved ? <Icon name="checkCircle" className="pf-approved" /> : <Icon name="docRow" className="pf-frozen" />
  return <span className="pf-mark">{mark}</span>
}

function SaveNote() {
  const { world, change } = useWorld()
  return (
    <span className="pf-save" role="status" data-state={world.save}>
      {world.save === 'saving' && 'Saving…'}
      {world.save === 'saved' && 'Saved'}
      {world.save === 'refused' && <>Not saved <Button size="sm" kind="ghost" onClick={() => change(w => ({ ...w, save: 'saved' }))}>Try again</Button></>}
    </span>
  )
}

const splitLines = (text: string) => text.split(/\r?\n/).map(l => l.replace(/^\s*(?:[-*•]|\d+[.)])?\s*(?:\[[ x]?\])?\s*/i, '').trim()).filter(Boolean)

let made = 0
const newId = () => `new-${++made}`

export function Criteria({ value, onChange, from }: { value: Criterion[]; onChange?: (next: Criterion[]) => void; from?: string | undefined }) {
  const fields = useRef<(HTMLTextAreaElement | null)[]>([])
  const [draft, setDraft] = useState('')
  const focus = (i: number, end = true) => requestAnimationFrame(() => {
    const el = fields.current[i]
    el?.focus()
    if (el && end) el.setSelectionRange(el.value.length, el.value.length)
  })
  const add = (texts: string[], index = value.length) => {
    onChange?.(value.toSpliced(index, 0, ...texts.map(text => ({ id: newId(), text }))))
    setDraft('')
    focus(index + texts.length)
  }
  const remove = (i: number) => {
    const before = value
    onChange?.(value.toSpliced(i, 1))
    toast('Criterion removed', { action: 'Undo', onAction: () => onChange?.(before) })
    focus(Math.max(0, i - 1))
  }
  const paste = (e: ClipboardEvent<HTMLTextAreaElement>, index: number) => {
    const lines = splitLines(e.clipboardData.getData('text'))
    if (lines.length < 2) return
    e.preventDefault()
    add(lines, index)
  }
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>, i: number) => {
    const text = e.currentTarget.value
    const row = i < value.length
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      if (!row) { if (text.trim()) add([text.trim()]) } else if (i === value.length - 1) focus(value.length)
      else add([''], i + 1)
    } else if (e.key === 'Backspace' && !text && (row || i > 0)) {
      e.preventDefault()
      if (row) onChange?.(value.toSpliced(i, 1))
      focus(Math.max(0, i - 1))
    } else if (e.altKey && row && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      const to = i + (e.key === 'ArrowUp' ? -1 : 1)
      e.preventDefault()
      if (to < 0 || to >= value.length) return
      onChange?.(value.toSpliced(i, 1).toSpliced(to, 0, value[i]!))
      focus(to)
    } else if (e.key === 'ArrowUp' && e.currentTarget.selectionStart === 0 && i > 0) { e.preventDefault(); focus(i - 1) }
    else if (e.key === 'ArrowDown' && e.currentTarget.selectionEnd === text.length && i < value.length) { e.preventDefault(); focus(i + 1) }
    else if (e.key === 'Escape') { e.stopPropagation(); e.currentTarget.blur() }
  }
  return (
    <section className="pf-criteria" aria-label="Acceptance criteria">
      <h2 className="pf-head">Acceptance criteria <span>{value.length || ''}</span></h2>
      {!value.length && onChange && <p className="pf-hint">Write what a person can check when it’s built, one line each.</p>}
      <ol className="pf-crit-list">
        {value.map((c, i) => (
          <li key={c.id} className="pf-crit">
            <span className="pf-crit-n">{i + 1}</span>
            {onChange ? (
              <Textarea bare autoSize rows={1} ref={el => { fields.current[i] = el }} className="pf-crit-text type-reading" aria-label={`Criterion ${i + 1}`} value={c.text}
                onChange={e => onChange(value.map(x => x.id === c.id ? { ...x, text: e.target.value.replace(/\n/g, ' ') } : x))} onKeyDown={e => keys(e, i)} onPaste={e => paste(e, i + 1)} />
            ) : <span className="pf-crit-text type-reading">{c.text}</span>}
            {from && <span className="pf-crit-from type-id">{from}</span>}
            {onChange && <IconButton size="sm" icon="close" label={`Remove criterion ${i + 1}`} className="pf-crit-x" onClick={() => remove(i)} />}
          </li>
        ))}
        {onChange && (
          <li className="pf-crit is-new">
            <span className="pf-crit-n"><Icon name="plus" /></span>
            <Textarea bare autoSize rows={1} ref={el => { fields.current[value.length] = el }} className="pf-crit-text type-reading" aria-label="Add a criterion" placeholder="Add a criterion…" value={draft}
              onChange={e => setDraft(e.target.value)} onKeyDown={e => keys(e, value.length)} onPaste={e => paste(e, value.length)} onBlur={() => { if (draft.trim()) { onChange([...value, { id: newId(), text: draft.trim() }]); setDraft('') } }} />
          </li>
        )}
      </ol>
    </section>
  )
}

export const Body = ({ id, value, placeholder, onChange }: { id: string; value: Block[]; placeholder: string; onChange?: ((next: Block[]) => void) | undefined }) => (
  <div className="ws-pdesc2 pf-body"><Editor key={id} initial={value} placeholder={placeholder} readOnly={!onChange} onChange={next => onChange?.(next as Block[])} /></div>
)

const KIND = { requirements: 'Requirement', blueprints: 'Blueprint', 'work-orders': 'Work order' }

export const pathOf = (tab: Tab, key: string) => `/${tab === 'work-orders' ? 'work-order' : tab.slice(0, -1)}/${key}`

export function NotFound({ tab, id }: { tab: Tab; id: string }) {
  return (
    <Panel title={<Crumbs items={[{ label: PROJECT.name, to: tabPath(tab) }, { label: 'Not found' }]} />}>
      <EmptyState variant="compact" title={`${KIND[tab]} not found`} text={`${id} was moved, archived or never existed.`}>
        <Button kind="primary" onClick={() => navigate(tabPath(tab))}>Back to {PROJECT.name}</Button>
      </EmptyState>
    </Panel>
  )
}

export type Side = { primary?: ReactNode; note?: ReactNode; properties: ReactNode; more?: ReactNode }

type RecordPageProps = {
  tab: Tab
  record: { id: string; key: string; title: string }
  siblings: string[]
  onTitle?: ((title: string) => void) | undefined
  callout?: ReactNode
  side: Side
  menu?: ComponentProps<typeof Menu>['items']
  children: ReactNode
  wide?: boolean
}

export function RecordPage({ tab, record, siblings, onTitle, callout, side, menu = [], children }: RecordPageProps) {
  const [title, setTitle] = useState(record.title)
  useEffect(() => setTitle(record.title), [record.title])
  const body = useRef<HTMLDivElement>(null)
  const [inline, setInline] = useState(false)
  useLayoutEffect(() => {
    const el = body.current!
    const ro = new ResizeObserver(([e]) => setInline(e!.contentRect.width < 900))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const at = siblings.indexOf(record.key)
  const step = (d: number) => { const next = siblings[at + d]; if (next) navigate(pathOf(tab, next)) }
  useHotkey('j', () => step(1))
  useHotkey('k', () => step(-1))
  useHotkey('escape', () => navigate(tabPath(tab)))
  const more = usePopover<HTMLButtonElement>()
  const copyLink = () => copyWithToast(location.href, 'Link copied')
  const copyId = () => copyWithToast(record.key, 'ID copied')
  return (
    <Panel className="iss-page pf-page" bodyClassName="iss-body" bodyRef={body} data-inline={inline || undefined}
      title={<Crumbs items={[
        { label: <span className="iss-crumb-team"><Icon name="project" style={{ color: PROJECT.color }} /><span className="iss-crumb-team-name">{PROJECT.name}</span></span>, to: tabPath(tab) },
        { label: <span className="iss-crumb-record"><span className="iss-crumb-id">{record.key}</span><span className="iss-crumb-title" title={record.title}>{record.title}</span></span> },
      ]} after={<>
        <IconButton ref={more.ref} icon="more" label={`${KIND[tab]} options`} pressed={more.open} onClick={more.toggle} />
        {more.open && <Menu anchor={more.anchor} onClose={more.close} width={237} items={[
          { id: 'link', label: 'Copy link', icon: 'link', shortcut: '⌘ ⇧ ,', onSelect: copyLink },
          { id: 'id', label: 'Copy ID', icon: 'copy', shortcut: '⌘ .', onSelect: copyId }, ...(menu as object[]),
        ] as never} />}
      </>} />}
      actions={<>
        <SaveNote />
        {siblings.length > 1 && (
          <div className="iss-pager" role="group" aria-label={`${KIND[tab]}s in this list`}>
            <span className="iss-pager-at"><b>{at + 1}</b> / {siblings.length}</span>
            <IconButton icon="chevronUp" label="Previous" keys="K" disabled={at <= 0} onClick={() => step(-1)} />
            <IconButton icon="chevronDown" label="Next" keys="J" disabled={at >= siblings.length - 1} onClick={() => step(1)} />
          </div>
        )}
      </>}>
      <div className="iss-tools">
        {inline && side.primary}
        {!inline && <IconButton icon="link" label="Copy link" kind="secondary" onClick={copyLink} />}
        {!inline && <IconButton icon="copy" label="Copy ID" kind="secondary" onClick={copyId} />}
        {!inline && <AgentButton className="iss-agent" />}
      </div>
      <div className="iss-grid">
        <div className="iss-main">
          <Textarea bare autoSize rows={1} className="iss-title type-title" value={title} readOnly={!onTitle} aria-label="Title" placeholder={`${KIND[tab]} title`}
            onChange={e => setTitle(e.target.value.replace(/\n/g, ' '))}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } if (e.key === 'Escape') { e.stopPropagation(); setTitle(record.title); e.currentTarget.blur() } }}
            onBlur={() => { const t = title.trim(); if (!t) setTitle(record.title); else if (t !== record.title) onTitle?.(t) }} />
          {inline && side.note && <div className="pf-note">{side.note}</div>}
          {inline && <div className="pf-inline">{side.properties}</div>}
          {callout}
          {children}
          {inline && side.more && <div className="pf-inline-more">{side.more}</div>}
        </div>
        {!inline && (
          <aside className="iss-side" aria-label="Details">
            {side.primary && <div className="pf-next">{side.primary}{side.note && <div className="pf-note">{side.note}</div>}</div>}
            <div className="iss-props proplist">{side.properties}{side.more}</div>
          </aside>
        )}
      </div>
    </Panel>
  )
}

export type PropertyListProps = ComponentProps<typeof PropertyList>

export function Section({ title, count, action, children }: { title: string; count?: number | undefined; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="pf-section" aria-label={title}>
      <div className="pf-section-head"><h2 className="pf-head">{title} {count != null && <span>{count}</span>}</h2>{action}</div>
      {children}
    </section>
  )
}

export function RefRow({ mark, id, title, end, to }: { mark?: ReactNode; id: string; title: string; end?: ReactNode; to: string }) {
  return (
    <a className="pf-ref" href={'#' + to}>
      {mark}<span className="type-id pf-ref-id">{id}</span><span className="pf-ref-title">{title}</span>{end && <span className="pf-ref-end">{end}</span>}
    </a>
  )
}
