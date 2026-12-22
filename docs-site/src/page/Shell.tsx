import type { ReactNode } from 'react'
import { Icon, LeganLogo } from '../../../app/src/design-system/index.ts'
import { SearchButton } from '../search/SearchButton.tsx'
import { PageActions } from '../actions/PageActions.tsx'
import { searchAttributes } from '../search/attributes.ts'
import type { FolderNode, PageNode, ShellProps, Tab, TreeNode } from './types.ts'

const firstUrl = (tab: Tab) => tab.pages[0]?.url ?? tab.base

const stroke = { stroke: 'currentColor', strokeWidth: 1.31, strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none' } as const

function Sun() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="2.6" {...stroke} />
      <path d="M7 1.2v1.1M7 11.7v1.1M1.2 7h1.1M11.7 7h1.1M2.9 2.9l.8.8M10.3 10.3l.8.8M2.9 11.1l.8-.8M10.3 3.7l.8-.8" {...stroke} />
    </svg>
  )
}

function Moon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path d="M11.9 8.6A5 5 0 0 1 5.4 2.1a5 5 0 1 0 6.5 6.5Z" {...stroke} />
    </svg>
  )
}

const choices = [
  { id: 'light', label: 'Light', icon: <Sun /> },
  { id: 'dark', label: 'Dark', icon: <Moon /> },
  { id: 'system', label: 'System', icon: <Icon name="computer" /> },
] as const

function ThemeSwitch() {
  return (
    <div className="docs-theme" role="group" aria-label="Theme">
      {choices.map(choice => (
        <button key={choice.id} type="button" className="docs-theme-choice" data-theme-choice={choice.id} aria-pressed={choice.id === 'system'} aria-label={choice.label} title={choice.label}>
          {choice.icon}
        </button>
      ))}
    </div>
  )
}

function Header({ tabs, page, menu = true }: { tabs: Tab[]; page: PageNode; menu?: boolean }) {
  return (
    <header className="docs-header">
      <div className="docs-header-row">
        <div className="docs-header-start">
          {menu && <button type="button" className="docs-icon-button docs-menu-button" aria-controls="docs-sidebar" aria-expanded="false" aria-label="Open navigation" data-sidebar-toggle>
            <Icon name="sidebar" />
          </button>}
          <a className="docs-brand" href="/">
            <span className="docs-brand-mark" aria-hidden="true"><LeganLogo size={20} color="var(--heading)" /></span>
            <span className="docs-brand-name">Legan</span>
            <span className="docs-brand-docs">Docs</span>
          </a>
        </div>
        <div className="docs-header-search">
          <SearchButton />
        </div>
        <div className="docs-header-end">
          <ThemeSwitch />
        </div>
      </div>
      <nav className="docs-tabs-nav" aria-label="Sections">
        {tabs.map(tab => (
          <a key={tab.id} href={firstUrl(tab)} className="docs-tab-link" aria-current={tab.id === page.tab ? 'page' : undefined}>{tab.label}</a>
        ))}
      </nav>
    </header>
  )
}

const contains = (node: TreeNode, url: string): boolean =>
  node.type === 'page' ? node.url === url : node.type === 'folder' ? node.children.some(child => contains(child, url)) : false

function Items({ nodes, current, labelledBy }: { nodes: TreeNode[]; current: string; labelledBy?: string }) {
  return (
    <ul className="docs-nav-list" aria-labelledby={labelledBy}>
      {nodes.map((node, i) => {
        if (node.type === 'separator') return <li key={'s' + i} className="docs-nav-separator">{node.label}</li>
        if (node.type === 'page') {
          return (
            <li key={node.url}>
              <a href={node.url} className="docs-nav-link" aria-current={node.url === current ? 'page' : undefined}>{node.title}</a>
            </li>
          )
        }
        return (
          <li key={node.name}>
            <details className="docs-nav-folder" open={contains(node, current)}>
              <summary className="docs-nav-folder-title">
                <span>{node.title}</span>
                <Icon name="chevronRight" className="docs-nav-chevron" />
              </summary>
              <Items nodes={node.children} current={current} />
            </details>
          </li>
        )
      })}
    </ul>
  )
}

function Group({ folder, current }: { folder: FolderNode; current: string }) {
  const id = `docs-nav-${folder.name}`
  return (
    <div className="docs-nav-group">
      <p className="docs-nav-group-title" id={id}>{folder.title}</p>
      <Items nodes={folder.children} current={current} labelledBy={id} />
    </div>
  )
}

function Sidebar({ tab, current }: { tab: Tab; current: string }) {
  const loose: TreeNode[] = []
  const blocks: ReactNode[] = []
  const flush = () => {
    if (loose.length) blocks.push(<div key={'l' + blocks.length} className="docs-nav-group"><Items nodes={loose.splice(0)} current={current} /></div>)
  }
  for (const node of tab.children) {
    if (node.type === 'folder') {
      flush()
      blocks.push(<Group key={node.name} folder={node} current={current} />)
    } else loose.push(node)
  }
  flush()
  return (
    <>
      <nav id="docs-sidebar" className="docs-sidebar" aria-label={`${tab.label} pages`}>
        <div className="docs-sidebar-head">
          <span className="docs-sidebar-head-title">{tab.label}</span>
          <button type="button" className="docs-icon-button" aria-label="Close navigation" data-sidebar-close>
            <Icon name="close" />
          </button>
        </div>
        <div className="docs-sidebar-scroll">{blocks}</div>
        <div className="docs-sidebar-foot">
          <a className="docs-support-link" href="/resources/support">
            Contact support
            <Icon name="help" />
          </a>
        </div>
      </nav>
      <div className="docs-scrim" data-sidebar-scrim aria-hidden="true" />
    </>
  )
}

function Outline({ items }: { items: ShellProps['outline'] }) {
  if (!items.length) return <div className="docs-outline-space" />
  return (
    <nav className="docs-outline" aria-labelledby="docs-outline-title" data-outline>
      <p className="docs-outline-title" id="docs-outline-title">
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2 3.5h10M2 7h10M4.5 10.5H12" {...stroke} /></svg>
        <span>On this page</span>
      </p>
      <ul className="docs-outline-list">
        {items.map(item => (
          <li key={item.id} className={`docs-outline-item depth-${item.depth}`}>
            <a href={`#${item.id}`} data-outline-link={item.id}>{item.title}</a>
          </li>
        ))}
      </ul>
    </nav>
  )
}

function Pager({ prev, next }: Pick<ShellProps, 'prev' | 'next'>) {
  if (!prev && !next) return null
  return (
    <nav className="docs-pager" aria-label="Previous and next pages">
      {prev && (
        <a className="docs-pager-link prev" href={prev.url} rel="prev">
          <span className="docs-pager-label"><Icon name="arrowLeft" /> Previous</span>
          <span className="docs-pager-title">{prev.title}</span>
        </a>
      )}
      {next && (
        <a className="docs-pager-link next" href={next.url} rel="next">
          <span className="docs-pager-label">Next <Icon name="arrowRight" /></span>
          <span className="docs-pager-title">{next.title}</span>
        </a>
      )}
    </nav>
  )
}

export function Shell({ tabs, page, outline, prev, next, children }: ShellProps) {
  const tab = tabs.find(item => item.id === page.tab) ?? tabs[0]
  return (
    <>
      <a className="docs-skip" href="#docs-main">Skip to content</a>
      <Header tabs={tabs} page={page} />
      <div className="docs-layout">
        <Sidebar tab={tab} current={page.url} />
        <main id="docs-main" className="docs-main">
          <article className="docs-article" {...searchAttributes(tab, page)}>
            <header className="docs-page-head">
              <h1 className="docs-title">{page.title}</h1>
              <PageActions url={page.url} />
              {page.description && <p className="docs-description">{page.description}</p>}
            </header>
            <hr className="docs-rule" />
            <div className="docs-body">{children}</div>
          </article>
          <Pager prev={prev} next={next} />
        </main>
        <Outline items={outline} />
      </div>
    </>
  )
}

export function NotFound({ tabs }: { tabs: ShellProps['tabs'] }) {
  return (
    <>
      <a className="docs-skip" href="#docs-main">Skip to content</a>
      <Header tabs={tabs} page={{ type: 'page', tab: '', file: '', url: '', title: '', description: '' }} menu={false} />
      <main id="docs-main" className="docs-main docs-not-found">
        <p className="docs-not-found-code">404</p>
        <h1 className="docs-title">Page not found</h1>
        <p className="docs-description">This page does not exist or has moved.</p>
        <p><a className="docs-inline-link" href="/">Go to the docs home</a></p>
      </main>
    </>
  )
}
