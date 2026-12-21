import { useEffect, useMemo, useState } from 'react'
import { Button, Icon, IconButton, Kbd, Tabs, Menu, usePopover, useHotkey, Sidebar } from '../../design-system/index.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { actions } from '../../shell/actions.ts'
import type { Review } from '../../../../shared/index.ts'
import { useReviews, useAs, useUi, buildQueue, tabCount, iconOf, trailOf, ageLabel, setUi } from './model.ts'

type QueueProps = { current: string | null; tab: string }

type QueueGroup = ReturnType<typeof buildQueue>[number]

export function Queue({ current, tab }: QueueProps) {
  const reviews = useReviews()
  const as = useAs()
  const ui = useUi()
  const created = useMemo(() => tabCount(reviews, as, 'created'), [reviews, as])
  const groups = useMemo(() => buildQueue(reviews, as, tab, ui), [reviews, as, tab, ui])
  const display = usePopover<HTMLButtonElement>()
  const filter = usePopover<HTMLButtonElement>()
  const filtered = !!ui.kind && ui.kind !== 'all'
  const collapsed = (key: string) => ui.collapsed?.[key] ?? key === 'done'
  const isOpen = (g: QueueGroup) => !collapsed(g.key) || g.items.some((r: Review) => r.id === current)
  const flat = useMemo(() => groups.filter(isOpen).flatMap(g => g.items), [groups, ui, current]) // eslint-disable-line react-hooks/exhaustive-deps
  const [cursor, setCursor] = useState(current)
  useEffect(() => { setCursor(current) }, [current])
  useEffect(() => { if (cursor && !flat.some(r => r.id === cursor)) setCursor(current) }, [flat]) // eslint-disable-line react-hooks/exhaustive-deps

  const move = (d: number) => {
    if (!flat.length) return
    const i = flat.findIndex(r => r.id === cursor)
    const next = flat[i < 0 ? (d > 0 ? 0 : flat.length - 1) : Math.min(flat.length - 1, Math.max(0, i + d))]!
    setCursor(next.id)
    document.getElementById('rv-' + next.id)?.scrollIntoView({ block: 'nearest' })
  }
  const idle = (e: KeyboardEvent) => e.target === document.body || (e.target instanceof Element && e.target.closest('.rv-queue'))
  useHotkey(['j', 'arrowdown'], e => { if (idle(e)) move(1) })
  useHotkey(['k', 'arrowup'], e => { if (idle(e)) move(-1) })
  useHotkey('enter', e => { if (idle(e) && cursor && !(e.target instanceof Element && e.target.closest('a,button'))) navigate('/review/' + cursor) })
  useHotkey('b', () => actions.newIssue?.({ mode: 'chat' }))

  return (
    <Sidebar id="reviews" label="Reviews" className="rv-queue" initial={244} min={220} max={420}>
      <div className="side-head">
        <span className="side-title">Reviews</span>
        <IconButton ref={display.ref} icon="rvDisplay" label="Display options" pressed={display.open} onClick={display.toggle} />
        <IconButton icon="rvCompose" label="Create new…" kind="tinted" onClick={() => actions.newIssue?.()}
          tooltip={<span className="rv-create-tip"><span><Kbd>C</Kbd>to create an issue</span><span><Kbd>B</Kbd>to start an agent chat</span></span>} />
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
      <div className="rv-tabs">
        <Tabs variant="sidebar" label="Reviews" value={tab} panelId="review-queue" onChange={tab => navigate(tab === 'created' ? '/reviews/created' : '/reviews')}
          tabs={[{ id: 'review', label: 'To review' }, { id: 'created', label: 'Created', count: created || undefined }]} />
        <IconButton ref={filter.ref} icon="rvFilter" label="Filter" pressed={filter.open || filtered} onClick={filter.toggle} />
      </div>
      {filter.open && (
        <Menu anchor={filter.ref.current} onClose={filter.close} align="end" width={180} items={[
          { header: 'Type' },
          { label: 'All', checked: !ui.kind || ui.kind === 'all', onSelect: () => setUi({ kind: 'all' }) },
          { label: 'Email', icon: 'rvMail', checked: ui.kind === 'email', onSelect: () => setUi({ kind: 'email' }) },
          { label: 'Document', icon: 'rvDocRow', checked: ui.kind === 'doc', onSelect: () => setUi({ kind: 'doc' }) },
        ]} />
      )}
      <div className="rv-list" role="tabpanel" id="review-queue" aria-labelledby={`review-queue-${tab}`}>
        {groups.map(g => {
          const open = isOpen(g)
          return (
            <div key={g.key} className={'rv-section' + (open ? ' open' : '')}>
              <button className="rv-group" aria-expanded={open} onClick={() => setUi({ collapsed: { ...ui.collapsed, [g.key]: open } })}>
                {g.label}<span className="count">{g.items.length}</span><span className="rv-caret"><Icon name={open ? 'rvCaretD' : 'rvCaretR'} /></span>
              </button>
              {open && g.items.map(r => {
                const trail = trailOf(r, g.key)
                return (
                  <a key={r.id} id={'rv-' + r.id} href={hrefTo('/review/' + r.id)} className={'rv-row' + (cursor === r.id && cursor !== current ? ' cursor' : '')} aria-current={current === r.id ? 'page' : undefined}>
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
        {!groups.length && filtered && (
          <div className="rv-list-empty" role="status">
            <span>No {ui.kind === 'doc' ? 'document' : 'email'} reviews here</span>
            <Button kind="ghost" size="sm" onClick={() => setUi({ kind: 'all' })}>Show all types</Button>
          </div>
        )}
      </div>
    </Sidebar>
  )
}
