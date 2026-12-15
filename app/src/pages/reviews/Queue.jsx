import { useEffect, useMemo, useState } from 'react'
import { Icon, IconButton, Badge, Menu, usePopover, useHotkey, Sidebar } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { actions } from '../../shell/actions.js'
import { useReviews, useAs, useUi, buildQueue, tabCount, iconOf, trailOf, ageLabel, setUi } from './model.js'

export function Queue({ current, tab }) {
  const reviews = useReviews()
  const as = useAs()
  const ui = useUi()
  const created = useMemo(() => tabCount(reviews, as, 'created'), [reviews, as])
  const groups = useMemo(() => buildQueue(reviews, as, tab, ui), [reviews, as, tab, ui])
  const display = usePopover()
  const filter = usePopover()
  const collapsed = key => ui.collapsed?.[key] ?? key === 'done'
  const isOpen = g => !collapsed(g.key) || g.items.some(r => r.id === current)
  const flat = useMemo(() => groups.filter(isOpen).flatMap(g => g.items), [groups, ui, current]) // eslint-disable-line
  const [cursor, setCursor] = useState(current)
  useEffect(() => { setCursor(current) }, [current])
  useEffect(() => { if (cursor && !flat.some(r => r.id === cursor)) setCursor(current) }, [flat]) // eslint-disable-line

  const move = d => {
    if (!flat.length) return
    const i = flat.findIndex(r => r.id === cursor)
    const next = flat[i < 0 ? (d > 0 ? 0 : flat.length - 1) : Math.min(flat.length - 1, Math.max(0, i + d))]
    setCursor(next.id)
    document.getElementById('rv-' + next.id)?.scrollIntoView({ block: 'nearest' })
  }
  const idle = e => e.target === document.body || e.target.closest?.('.rv-queue')
  useHotkey(['j', 'arrowdown'], e => { if (idle(e)) move(1) })
  useHotkey(['k', 'arrowup'], e => { if (idle(e)) move(-1) })
  useHotkey('enter', e => { if (idle(e) && cursor && !e.target.closest?.('a,button')) navigate('/review/' + cursor) })

  return (
    <Sidebar id="reviews" label="Reviews" className="wide rv-queue" initial={480} min={300} max={600}>
      <div className="side-head">
        <span className="side-title">Reviews</span>
        <IconButton ref={display.ref} icon="rvDisplay" label="Display options" pressed={display.open} onClick={display.toggle} />
        <IconButton icon="rvCompose" label="Ask Legan to draft" kind="secondary" onClick={() => actions.askLegan ? actions.askLegan('Draft a message for review') : navigate('/workbench')} />
      </div>
      {display.open && (
        <Menu anchor={display.ref.current} onClose={display.close} width={200} items={[
          { header: 'Order' },
          { label: 'Recently updated', checked: ui.order !== 'oldest', onSelect: () => setUi({ order: 'recent' }) },
          { label: 'Oldest first', checked: ui.order === 'oldest', onSelect: () => setUi({ order: 'oldest' }) },
          { separator: true },
          { label: 'Show done', checked: ui.showDone !== false, onSelect: () => setUi({ showDone: ui.showDone === false }) },
        ]} />
      )}
      <div className="rv-tabs" role="tablist">
        <button role="tab" className="rv-tab" aria-selected={tab === 'review'} onClick={() => setUi({ tab: 'review' })}>To review</button>
        <button role="tab" className="rv-tab" aria-selected={tab === 'created'} onClick={() => setUi({ tab: 'created' })}>Created{created > 0 && <Badge size="sm" className="rv-tab-count">{created}</Badge>}</button>
        <IconButton ref={filter.ref} icon="rvFilter" label="Filter" pressed={filter.open || (ui.kind && ui.kind !== 'all')} onClick={filter.toggle} />
      </div>
      {filter.open && (
        <Menu anchor={filter.ref.current} onClose={filter.close} align="end" width={180} items={[
          { header: 'Type' },
          { label: 'All', checked: !ui.kind || ui.kind === 'all', onSelect: () => setUi({ kind: 'all' }) },
          { label: 'Email', icon: 'rvMail', checked: ui.kind === 'email', onSelect: () => setUi({ kind: 'email' }) },
          { label: 'Document', icon: 'rvDocRow', checked: ui.kind === 'doc', onSelect: () => setUi({ kind: 'doc' }) },
        ]} />
      )}
      <div className="rv-list">
        {groups.map(g => {
          const open = isOpen(g)
          return (
            <div key={g.key}>
              <button className="rv-group" aria-expanded={open} onClick={() => setUi({ collapsed: { ...ui.collapsed, [g.key]: open } })}>
                {g.label}<span className="count">{g.items.length}</span><Icon name={open ? 'rvCaretD' : 'rvCaretR'} />
              </button>
              {open && g.items.map(r => {
                const trail = trailOf(r, g.key)
                return (
                  <a key={r.id} id={'rv-' + r.id} href={'#/review/' + r.id} className={'rv-row' + (cursor === r.id && cursor !== current ? ' cursor' : '')} aria-current={current === r.id ? 'page' : undefined}>
                    <span className="lead"><Icon name={iconOf(r, g.key, as)} /></span>
                    <span className="name">{r.title}</span>
                    {trail && <span className="trail"><Icon name={trail} /></span>}
                    <span className="age">{ageLabel(r.age)}</span>
                  </a>
                )
              })}
            </div>
          )
        })}
      </div>
    </Sidebar>
  )
}
