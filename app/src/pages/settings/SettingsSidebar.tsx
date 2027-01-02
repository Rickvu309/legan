import { Fragment, useLayoutEffect, useRef } from 'react'
import { Icon, IconButton, Input, Sidebar, usePopover } from '../../design-system/index.ts'
import { hrefTo, navigate, useRoute } from '../../lib/router.ts'
import { HelpMenu } from '../../shell/HelpMenu.tsx'
import { entryAt, type NavGroup } from './entries.ts'
import { useFoundEntries } from './useFoundEntries.ts'
import { wayBack } from './wayBack.ts'

function NavSearch({ value, onChange, onEnter }: { value: string; onChange: (value: string) => void; onEnter: () => boolean }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <label className="s-search">
      <Icon name="search16" />
      <Input bare ref={input} value={value} placeholder="Search…" aria-label="Search settings" spellCheck={false}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Escape') {
            e.preventDefault(); e.stopPropagation()
            if (value) onChange(''); else input.current!.blur()
          } else if (e.key === 'Enter' && onEnter()) { onChange(''); input.current!.blur() }
        }} />
      {value && <IconButton size="xs" aria-label="Clear search" onClick={() => { onChange(''); input.current!.focus() }}><Icon name="close" size={12} /></IconButton>}
    </label>
  )
}

function NavGroups({ groups, current, query, onPick }: { groups: NavGroup[]; current: string; query: string; onPick: () => void }) {
  return (
    <>
      {groups.map(g => (
        <div key={g.group || 'top'} className="s-navgroup">
          {g.group && <div className="s-group">{g.group}</div>}
          {g.items.map(i => (
            <Fragment key={i.id}>
              <a href={hrefTo(i.to)} className="s-item" aria-current={!query && current === i.id ? 'page' : undefined} onClick={onPick}>
                <span className="s-ico"><Icon name={i.icon} /></span><span className="s-item-text" title={i.label}>{i.label}</span>
              </a>
              {i.hits?.map(h => <a key={h} href={hrefTo(i.to)} className="s-item s-hit" onClick={onPick}><span className="s-item-text">{h}</span></a>)}
            </Fragment>
          ))}
        </div>
      ))}
      {groups.length === 0 && <div className="s-none" role="status">No results for “{query}”</div>}
    </>
  )
}

export function SettingsSidebar() {
  const nav = useRef<HTMLElement>(null)
  const help = usePopover<HTMLButtonElement>()
  const cur = entryAt(useRoute().path)
  const { query, setQuery, searching, groups, openFirst } = useFoundEntries()
  useLayoutEffect(() => {
    const list = nav.current, item = list?.querySelector<HTMLElement>('[aria-current=page]')
    if (!item || !list) return
    const top = item.offsetTop - list.offsetTop
    const fade = parseFloat(getComputedStyle(list, '::after').height) || 0
    if (top < list.scrollTop + fade || top + item.offsetHeight > list.scrollTop + list.clientHeight - fade) list.scrollTop = top - (list.clientHeight - item.offsetHeight) / 2
  }, [cur])
  return (
    <Sidebar id="settings" navigation className="s-side" label="Settings">
      <a href={hrefTo(wayBack())} className="s-back" onClick={e => { e.preventDefault(); navigate(wayBack()) }}><Icon name="sBack" />Back to app</a>
      <NavSearch value={query} onChange={setQuery} onEnter={openFirst} />
      <nav ref={nav} className={'s-nav scroll-fade' + (searching ? ' is-search' : '')} aria-label="Settings sections">
        <NavGroups groups={groups} current={cur} query={query} onPick={() => setQuery('')} />
      </nav>
      <IconButton ref={help.ref} icon="help" size="sm" className="s-help" label="Help" align="start"
        aria-haspopup="menu" aria-expanded={help.open} onClick={help.toggle} />
      {help.open && <HelpMenu anchor={help.anchor} onClose={help.close} />}
    </Sidebar>
  )
}
