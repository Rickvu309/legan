import { Fragment, useLayoutEffect, useRef } from 'react'
import { Button, Icon, IconButton, Input, LeganLogo, Sidebar, SidebarItem, Text, useHotkey } from '../../design-system/index.ts'
import { navigate, useRoute } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { AccountBar } from '../../shell/AccountBar.tsx'
import { actions } from '../../shell/actions.ts'
import { SIDEBARS } from '../../shell/home.ts'
import { entryAt } from './entries.ts'
import { useFoundEntries } from './useFoundEntries.ts'
import { wayBack } from './wayBack.ts'

function WorkspaceName() {
  const name = useStore(s => s.workspace.name)
  const several = useStore(s => s.workspaces.length > 1)
  if (several) return (
    <SidebarItem className="fac-switch" icon={<LeganLogo size={16} />} aria-haspopup="dialog" aria-label={`Workspace: ${name}. Switch workspace`}
      onClick={() => actions.switchWorkspace?.()}>{name}</SidebarItem>
  )
  return <div className="nav-item fac-switch fac-name"><LeganLogo size={16} /><Text tone="inherit" truncate title={name}>{name}</Text></div>
}

type SearchProps = { value: string; onChange: (value: string) => void; onEnter: () => boolean }

function SettingsSearch({ value, onChange, onEnter }: SearchProps) {
  const input = useRef<HTMLInputElement>(null)
  useHotkey('/', () => { input.current?.focus(); input.current?.select() })
  return (
    <label className="nav-item fac-search fac-search-field">
      <Icon name="railSearch" />
      <Input bare ref={input} type="text" role="searchbox" value={value} placeholder="Search settings" aria-label="Search settings" aria-keyshortcuts="/" autoComplete="off" spellCheck={false}
        onChange={event => onChange(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            if (value) onChange('')
            else event.currentTarget.blur()
          } else if (event.key === 'Enter' && onEnter()) {
            onChange('')
            event.currentTarget.blur()
          }
        }} />
      {value && <IconButton size="sm" icon="close" label="Clear search" onClick={() => { onChange(''); input.current?.focus() }} />}
    </label>
  )
}

export function AccountSidebar() {
  const list = useRef<HTMLDivElement>(null)
  const current = entryAt(useRoute().path)
  const { query, setQuery, searching, groups, openFirst } = useFoundEntries()
  const picked = () => setQuery('')
  useLayoutEffect(() => { list.current?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest' }) }, [current])
  return (
    <Sidebar {...SIDEBARS.factory} label="Settings" navigation toggle>
      <div className="side-head"><WorkspaceName /></div>
      <SettingsSearch value={query} onChange={setQuery} onEnter={openFirst} />
      <div className="fac-above">
        <SidebarItem icon="back" to={wayBack()} onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return
          event.preventDefault()
          navigate(wayBack())
        }}>Back to Factory</SidebarItem>
      </div>
      <div ref={list} className="fac-scroll fac-ruled scroll-fade">
        <nav aria-label="Settings sections" className="fac-set-list">
          {groups.map(({ group, items }) => (
            <section key={group} className="fac-chats" aria-label={group}>
              <h3>{group}</h3>
              {items.map(item => (
                <Fragment key={item.id}>
                  <SidebarItem to={item.to} current={!searching && current === item.id} onClick={picked}>{item.label}</SidebarItem>
                  {item.hits?.map(hit => <SidebarItem key={hit} className="fac-hit" to={item.to} onClick={picked}>{hit}</SidebarItem>)}
                </Fragment>
              ))}
            </section>
          ))}
        </nav>
        <div role="status">{searching && !groups.length && (
          <div className="fac-nothing">
            <p>No settings match “{query.trim()}”.</p>
            <Button size="sm" onClick={picked}>Clear search</Button>
          </div>
        )}</div>
      </div>
      <div className="fac-below"><AccountBar /></div>
    </Sidebar>
  )
}
