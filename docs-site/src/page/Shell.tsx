import type { ReactNode } from 'react'
import { Icon, LeganLogo } from '../../../app/src/design-system/index.ts'
import { SearchButton, SearchDialog } from '../search/SearchButton.tsx'
import { PageActions } from '../actions/PageActions.tsx'
import type { FolderNode, PageNode, ShellProps, Tab, TreeNode } from './types.ts'

const firstUrl = (tab: Tab) => tab.pages[0]?.url ?? tab.base

function ThemeSwitch() {
  return (
    <div className="docs-theme" role="group" aria-label="Theme">
      {(['light', 'dark', 'system'] as const).map(choice => (
        <button key={choice} type="button" className="docs-theme-choice" data-theme-choice={choice} aria-pressed={choice === 'system'}>
          {choice.charAt(0).toUpperCase() + choice.slice(1)}
        </button>
      ))}
    </div>
  )
}

function Header({ tabs, page }: { tabs: Tab[]; page: PageNode }) {
  return (
    <header className="docs-header">
      <div className="docs-header-row">
        <button type="button" className="docs-menu-button" aria-controls="docs-sidebar" aria-expanded="false" data-sidebar-toggle>
          <Icon name="sidebar" />
          <span className="docs-visually-hidden">Menu</span>
        </button>
        <a className="docs-brand" href="/">
          <LeganLogo size={20} />
          <span className="docs-brand-name">Docs</span>
        </a>
        <div className="docs-header-actions">
          <SearchButton />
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

function Items({ nodes, current }: { nodes: TreeNode[]; current: string }) {
  return (
    <ul className="docs-nav-list">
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
              <summary className="docs-nav-folder-title">{node.title}</summary>
              <Items nodes={node.children} current={current} />
            </details>
          </li>
        )
      })}
    </ul>
  )
}

function Group({ folder, current }: { folder: FolderNode; current: string }) {
  return (
    <section className="docs-nav-group">
      <h2 className="docs-nav-group-title">{folder.title}</h2>
      <Items nodes={folder.children} current={current} />
    </section>
  )
}

function Sidebar({ tab, current }: { tab: Tab; current: string }) {
  const loose: TreeNode[] = []
  const blocks: ReactNode[] = []
  const flush = () => {
    if (loose.length) blocks.push(<Items key={'l' + blocks.length} nodes={loose.splice(0)} current={current} />)
  }
  for (const node of tab.children) {
    if (node.type === 'folder') {
      flush()
      blocks.push(<Group key={node.name} folder={node} current={current} />)
    } else loose.push(node)
  }
  flush()
  return (
    <nav id="docs-sidebar" className="docs-sidebar" aria-label={`${tab.label} pages`}>
      <div className="docs-sidebar-scroll">{blocks}</div>
      <a className="docs-support-link" href="/resources/support">Contact support</a>
    </nav>
  )
}

function Outline({ items }: { items: ShellProps['outline'] }) {
  if (!items.length) return null
  return (
    <nav className="docs-outline" aria-label="On this page">
      <p className="docs-outline-title">On this page</p>
      <ul>
        {items.map(item => (
          <li key={item.id} className={`docs-outline-item depth-${item.depth}`}><a href={`#${item.id}`}>{item.title}</a></li>
        ))}
      </ul>
    </nav>
  )
}

function Pager({ prev, next }: Pick<ShellProps, 'prev' | 'next'>) {
  if (!prev && !next) return null
  return (
    <nav className="docs-pager" aria-label="Previous and next pages">
      {prev ? (
        <a className="docs-pager-link prev" href={prev.url} rel="prev">
          <span className="docs-pager-label"><Icon name="arrowLeft" /> Previous</span>
          <span className="docs-pager-title">{prev.title}</span>
        </a>
      ) : <span />}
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
          <article className="docs-article">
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
      <SearchDialog />
    </>
  )
}

export function NotFound({ tabs }: { tabs: ShellProps['tabs'] }) {
  return (
    <>
      <a className="docs-skip" href="#docs-main">Skip to content</a>
      <Header tabs={tabs} page={{ type: 'page', tab: '', file: '', url: '', title: '', description: '' }} />
      <main id="docs-main" className="docs-main docs-not-found">
        <h1 className="docs-title">Page not found</h1>
        <p className="docs-description">This page does not exist or has moved.</p>
        <p><a className="docs-inline-link" href="/">Go to the docs home</a></p>
      </main>
      <SearchDialog />
    </>
  )
}
