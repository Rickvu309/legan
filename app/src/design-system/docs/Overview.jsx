import { useId, useState } from 'react'
import { Icon, Inline, PrefixInput, Tabs } from '../index.js'
import { IssuePreview } from './Composition.jsx'
import { StoryLink } from './Guide.jsx'
import catalog from 'virtual:legan-parts'
import './Overview.css'

const parts = Object.entries(catalog).map(([title, meta]) => {
  const segments = title.split('/')
  return { ...meta, title, name: segments.at(-1), group: segments.at(-2) }
})
const partFor = name => parts.find(part => part.exports.includes(name))
const anatomy = ['Collection', 'Button', 'Tabs', 'GroupHead', 'IssueRow', 'StatusIcon', 'PriorityIcon', 'Avatar']
const groups = ['Actions', 'Forms', 'Navigation', 'Layout', 'Data display', 'Overlays', 'Feedback', 'Disclosure', 'Primitives', 'Brand', 'Templates']
const views = [{ id: 'components', label: 'Components' }, { id: 'foundations', label: 'Foundations' }, { id: 'pages', label: 'Pages' }]
const foundations = [
  ['color', 'Color'], ['typography', 'Typography'], ['layout', 'Spacing'],
  ['radius-and-elevation', 'Radius and elevation'], ['motion', 'Motion'], ['motion-lab', 'Motion lab'], ['icons', 'Icons'],
]
const pages = [
  ['my-issues', 'My issues', 'issues'], ['marketing-board', 'Board', 'views'], ['issue', 'Issue detail', 'issue'],
  ['inbox', 'Inbox', 'railInbox'], ['projects', 'Projects', 'projects'], ['project-detail', 'Project detail', 'project'],
  ['documents', 'Documents', 'documents'], ['document-detail', 'Document', 'file'], ['teams', 'Teams', 'teams'],
  ['members', 'Members', 'members'], ['reviews', 'Reviews', 'railReviews'], ['work', 'Work', 'railWorkbench'],
  ['search', 'Search', 'search'], ['settings', 'Settings', 'railSettings'], ['empty-workspace', 'Empty workspace', 'home'],
]

function Specimen() {
  return (
    <section className="overview-specimen" aria-label="Issue list">
      <IssuePreview />
      <nav aria-label="Parts in the issue list" className="overview-anatomy">
        <h2>In this view</h2>
        {anatomy.map(name => {
          const part = partFor(name)
          return (
            <StoryLink key={name} id={part.id} data-part={name}>
              {part.name}<Icon name="chevronRight" size={12} />
            </StoryLink>
          )
        })}
        <StoryLink id="pages--my-issues" className="overview-open">
          Open page <Icon name="arrowRight" size={14} />
        </StoryLink>
      </nav>
    </section>
  )
}

function FoundationLink({ token, name }) {
  return (
    <StoryLink id={'foundations-' + token + '--docs'}>
      <span className={'overview-swatch swatch-' + token} aria-hidden="true">
        {token === 'color' && ['heading', 'muted', 'status', 'rule'].map(role =>
          <i key={role} style={{ backgroundColor: 'var(--' + role + ')' }} />)}
        {token === 'typography' && 'Aa'}
        {token === 'layout' && [1, 2, 3, 4].map(step => <i key={step} style={{ width: 'var(--space-' + step + ')' }} />)}
        {token === 'radius-and-elevation' && <i />}
        {token === 'motion' && <svg width="40" height="26" viewBox="0 0 40 26" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M2 23C17 23 11 3 38 3" /><circle cx="2" cy="23" r="1.5" /><circle cx="38" cy="3" r="1.5" />
        </svg>}
        {token === 'motion-lab' && <Icon name="clock" size={22} />}
        {token === 'icons' && ['calendar', 'star', 'issues'].map(icon => <Icon key={icon} name={icon} size={16} />)}
      </span>
      {name}
    </StoryLink>
  )
}

function Index({ view, query }) {
  const search = query.toLowerCase().trim().replace(/[\s_-]/g, '')
  const contains = value => value.toLowerCase().replace(/[\s_-]/g, '').includes(search)
  if (view === 'foundations') return (
    <nav className="overview-foundations" aria-label="Foundations">
      {foundations.map(([token, name]) => <FoundationLink key={token} token={token} name={name} />)}
    </nav>
  )
  if (view === 'pages') return (
    <nav className="overview-links overview-pages" aria-label="Pages">
      {pages.map(([slug, name, icon]) => <StoryLink key={slug} id={'pages--' + slug}><Icon name={icon} />{name}</StoryLink>)}
    </nav>
  )
  const matches = parts.filter(part => [part.title, ...part.exports].some(contains))
  return (
    <nav className="overview-index" aria-label="Components">
      {!matches.length && <p role="status">No matching components</p>}
      {groups.map(group => {
        const items = matches.filter(part => part.group === group)
        if (!items.length) return null
        return (
          <section key={group}>
            <h3>{group}</h3>
            <div className="overview-links">
              {items.map(part => <StoryLink key={part.id} id={part.id}>{part.name}</StoryLink>)}
            </div>
          </section>
        )
      })}
    </nav>
  )
}

export function Overview() {
  const panel = useId()
  const [view, select] = useState('components')
  const [query, setQuery] = useState('')
  return (
    <main className="comp-overview sb-unstyled">
      <header className="comp-heading">
        <h1>Legan design system</h1>
        <StoryLink id="introduction-composition--playground">
          Composition <Icon name="arrowRight" size={14} />
        </StoryLink>
      </header>
      <Specimen />
      <div className="overview-browser">
        <Tabs label="Browse" variant="line" tabs={views} value={view} onChange={select} panelId={panel} />
        {view === 'components' && (
          <PrefixInput icon="search" size="sm" clearable bare aria-label="Filter components"
            value={query} onChange={setQuery} placeholder="Filter components" />
        )}
      </div>
      <div role="tabpanel" id={panel} aria-labelledby={panel + '-' + view}>
        <Index query={query} view={view} />
      </div>
      <Inline as="nav" aria-label="Guides" gap={5} wrap className="overview-guides">
        <StoryLink id="introduction-atomic-architecture--docs">Atomic architecture</StoryLink>
        <StoryLink id="introduction-domain-model--docs">Domain model</StoryLink>
        <StoryLink id="introduction-harness-and-parity--docs">Checks</StoryLink>
      </Inline>
    </main>
  )
}
