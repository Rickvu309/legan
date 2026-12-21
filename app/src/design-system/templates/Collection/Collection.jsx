import { isValidElement, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Panel } from '../../layout/Panel/Panel.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { Select } from '../../components/forms/Select/Select.jsx'
import { Tabs } from '../../components/navigation/Tabs/Tabs.jsx'
import { Inline } from '../../components/primitives/Stack/Stack.jsx'
import { SkeletonRow } from '../../components/feedback/Skeleton/Skeleton.jsx'
import './Collection.css'

export function Collection({
  as, title, actions, create, tabs, value, onChange, label, search, tools, filters, inspector, footer, resultsRef, className = '',
  loading = false, contained = false, onMouseLeave, children,
}) {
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

function useFold(tabs, value) {
  const probe = useRef(null)
  const natural = useRef({ key: '', tabs: 0, pick: 0, others: 0 })
  const [fit, setFit] = useState('open')
  const key = tabs ? tabs.map(t => t.label ?? t.id).join('\n') : ''
  useLayoutEffect(() => {
    const bar = probe.current?.parentElement
    if (!bar) return
    const measure = () => {
      const seen = natural.current
      const list = bar.querySelector(':scope > [role=tablist]')
      const pick = bar.querySelector(':scope > .collection-pick')
      if (list) natural.current = { ...seen, key, tabs: list.offsetWidth, pick: seen.key === key ? seen.pick : 0 }
      else if (seen.key !== key) return setFit('open')
      const style = getComputedStyle(bar)
      const gap = parseFloat(style.columnGap) || 0
      if (fit !== 'compact') natural.current.others = [...bar.children].filter(el => el !== list && el !== pick && !el.hidden)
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

function useTuckedSearch(search, compact) {
  const labelled = search && !isValidElement(search) && 'node' in search
  const node = labelled ? search.node : search
  const [open, setOpen] = useState(false)
  const button = useRef(null)
  const box = useRef(null)
  const back = useRef(false)
  const tucked = labelled && compact
  const shown = tucked && open
  useLayoutEffect(() => { if (shown) box.current?.querySelector('input')?.focus() }, [shown])
  useEffect(() => {
    if (shown || !back.current) return
    back.current = false
    button.current?.focus()
  }, [shown])
  const close = toButton => { back.current = toButton; setOpen(false) }
  if (!tucked) return { open: false, view: node }
  if (!shown) return { open: false, view: <IconButton ref={button} icon="search" label={search.label} kind="secondary" aria-expanded={false} onClick={() => setOpen(true)} /> }
  return {
    open: true,
    view: <div ref={box} className="collection-search"
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close(true) } }}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget) && !box.current?.querySelector('input')?.value) close(false) }}>{node}</div>,
  }
}
