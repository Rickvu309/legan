import { isValidElement, useEffect, useId, useLayoutEffect, useRef, useState, type ElementType, type MouseEventHandler, type ReactElement, type ReactNode, type Ref } from 'react'
import { Panel } from '../../layout/Panel/Panel.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { Select } from '../../components/forms/Select/Select.tsx'
import { Tabs } from '../../components/navigation/Tabs/Tabs.tsx'
import { Inline } from '../../components/primitives/Stack/Stack.tsx'
import { SkeletonRow } from '../../components/feedback/Skeleton/Skeleton.tsx'
import './Collection.css'

export interface CollectionTab {
  id: string
  label?: string
  icon?: string
  count?: number
  quiet?: boolean
}

export interface CollectionCreate {
  label: string
  onClick: () => void
}

export interface CollectionSearch {
  node: ReactNode
  label: string
}

export interface CollectionProps {
  as?: ElementType
  title?: ReactNode
  actions?: ReactNode
  create?: CollectionCreate
  tabs?: CollectionTab[]
  tabsAction?: ReactNode
  value?: string
  onChange?: (value: string) => void
  label?: string
  search?: ReactElement | CollectionSearch | false | null
  tools?: ReactNode
  filters?: ReactNode
  inspector?: ReactNode
  footer?: ReactNode
  resultsRef?: Ref<HTMLDivElement>
  className?: string
  loading?: boolean
  contained?: boolean
  onMouseLeave?: MouseEventHandler<HTMLDivElement>
  children?: ReactNode
}

type Fit = 'open' | 'folded' | 'compact'

interface Natural {
  key: string
  tabs: number
  pick: number
  others: number
}

interface TuckedSearch {
  open: boolean
  view: ReactNode
}

export function Collection({
  as, title, actions, create, tabs, tabsAction, value, onChange, label, search, tools, filters, inspector, footer, resultsRef, className = '',
  loading = false, contained = false, onMouseLeave, children,
}: CollectionProps) {
  const id = useId()
  const tabsLabel = label || (typeof title === 'string' ? title : 'Views')
  const fold = useFold(tabs, value)
  const header = create ? <>
    {actions}
    <Button className="collection-create" kind="ghost" icon="plus" onClick={create.onClick} aria-label={create.label} title={create.label}>
      <span>{create.label}</span>
    </Button>
  </> : actions
  const find = useTuckedSearch(search, fold.compact)
  const toolbar = (tabs || search || tools) && <>
    {tabs && <span ref={fold.probe} hidden />}
    {tabs && (fold.folded
      ? <span className={'collection-pick' + (fold.compact ? ' is-compact' : '')} hidden={find.open}><Select variant="secondary" size="md" ariaLabel={tabsLabel} value={value} onChange={onChange}
          options={tabs.map(t => ({ value: t.id, label: t.label ?? t.id, icon: t.icon }))} /></span>
      : <Tabs tabs={tabs} value={value} onChange={onChange} label={tabsLabel} panelId={id} />)}
    {tabs && tabsAction && <span className="collection-tabs-action">{tabsAction}</span>}
    {find.view}
    {tools && <Inline className={'collection-tools' + (fold.compact ? ' is-compact' : '')} gap={1.5}>{tools}</Inline>}
  </>
  const named = tabs && !fold.folded
  return (
    <Panel as={as} title={title} actions={header} toolbar={toolbar} className={'collection ' + className} bodyClassName="collection-body">
      <div className="collection-main">
        {filters}
        <div ref={resultsRef} id={id} role={named ? 'tabpanel' : undefined} aria-labelledby={named ? `${id}-${value}` : undefined}
          className={'collection-results' + (contained ? ' is-contained' : '')} onMouseLeave={onMouseLeave}
          aria-busy={loading || undefined}>
          {loading
            ? <div role="status" aria-label="Loading"><SkeletonRow /><SkeletonRow titleWidth="32%" /><SkeletonRow /></div>
            : children}
        </div>
        {footer}
      </div>
      {inspector}
    </Panel>
  )
}

function useFold(tabs: CollectionTab[] | undefined, value: string | undefined) {
  const probe = useRef<HTMLSpanElement>(null)
  const natural = useRef<Natural>({ key: '', tabs: 0, pick: 0, others: 0 })
  const [fit, setFit] = useState<Fit>('open')
  const key = tabs ? tabs.map(t => t.label ?? t.id).join('\n') : ''
  useLayoutEffect(() => {
    const bar = probe.current?.parentElement
    if (!bar) return
    const measure = () => {
      const seen = natural.current
      const list = bar.querySelector<HTMLElement>(':scope > [role=tablist]')
      const pick = bar.querySelector<HTMLElement>(':scope > .collection-pick')
      if (list) natural.current = { ...seen, key, tabs: list.offsetWidth, pick: seen.key === key ? seen.pick : 0 }
      else if (seen.key !== key) return setFit('open')
      const style = getComputedStyle(bar)
      const gap = parseFloat(style.columnGap) || 0
      if (fit !== 'compact') natural.current.others = ([...bar.children] as HTMLElement[]).filter(el => el !== list && el !== pick && el.offsetWidth > 0)
        .reduce((sum, el) => sum + el.offsetWidth + gap, 0)
      if (pick && fit === 'folded') natural.current.pick = pick.offsetWidth
      const { tabs: wide, pick: narrow, others } = natural.current
      const room = bar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - others + 0.5
      setFit(wide <= room ? 'open' : narrow > room ? 'compact' : 'folded')
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [key, value, fit])
  return { probe, folded: fit !== 'open', compact: fit === 'compact' }
}

function useTuckedSearch(search: CollectionProps['search'], compact: boolean): TuckedSearch {
  const labelled = search && !isValidElement(search) && 'node' in search
  const node = labelled ? search.node : search
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const back = useRef(false)
  const tucked = labelled && compact
  const shown = tucked && open
  useLayoutEffect(() => { if (shown) box.current?.querySelector('input')?.focus() }, [shown])
  useEffect(() => {
    if (shown || !back.current) return
    back.current = false
    button.current?.focus()
  }, [shown])
  const close = (toButton: boolean) => { back.current = toButton; setOpen(false) }
  if (!tucked) return { open: false, view: node }
  if (!shown) return { open: false, view: <IconButton ref={button} icon="search" label={search.label} kind="secondary" aria-expanded={false} onClick={() => setOpen(true)} /> }
  return {
    open: true,
    view: <div ref={box} className="collection-search"
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close(true) } }}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget) && !box.current?.querySelector('input')?.value) close(false) }}>{node}</div>,
  }
}
