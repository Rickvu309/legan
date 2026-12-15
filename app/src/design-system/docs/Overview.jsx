import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Button, Dialog, Icon, IconButton, Inline, Kbd, Popover, PrefixInput, Select, Tabs, useHotkey, usePopover } from '../index.js'
import { IssuePreview } from './Composition.jsx'
import { StoryLink } from './Guide.jsx'
import { ComponentSample, FoundationSample } from './OverviewSamples.jsx'
import catalog, { featureStories } from 'virtual:legan-parts'
import './Overview.css'

const parts = Object.entries(catalog).map(([title, meta]) => {
  const segments = title.split('/')
  return { ...meta, title, name: segments.at(-1), layer: segments[0] }
})
const partFor = name => parts.find(part => part.exports.includes(name))
const anatomy = ['Collection', 'Button', 'Tabs', 'GroupHead', 'IssueRow', 'StatusIcon', 'PriorityIcon', 'Avatar']
const layers = ['Atoms', 'Molecules', 'Organisms', 'Templates']
const layerOptions = [{ value: 'all', label: 'All layers' }, ...layers]
const views = [{ id: 'components', label: 'Components' }, { id: 'foundations', label: 'Foundations' }, { id: 'pages', label: 'Pages' }]
const foundations = [
  ['color', 'Color'], ['typography', 'Typography'], ['layout', 'Spacing'],
  ['radius-and-elevation', 'Radius and elevation'], ['motion', 'Motion'], ['motion-lab', 'Motion lab'], ['icons', 'Icons'],
]
const pages = [
  ['Issues', [
    ['my-issues', 'My issues', 'issues'], ['marketing-issues', 'Team issues', 'teamMarketing'],
    ['marketing-board', 'Board', 'views'], ['issue', 'Issue detail', 'issue'],
  ]],
  ['Workspace', [
    ['workspace-home', 'Home', 'home'], ['inbox', 'Inbox', 'railInbox'], ['inbox-issue', 'Inbox issue', 'issue'],
    ['reviews', 'Reviews', 'railReviews'], ['review-detail', 'Review detail', 'mail'],
    ['recipients', 'Recipients', 'members'], ['choose-recipient', 'Choose recipient', 'mail'],
    ['search', 'Search', 'search'], ['search-results', 'Search results', 'search'],
    ['views', 'Views', 'views'], ['saved-view', 'Saved view', 'views'],
  ]],
  ['Work', [
    ['work', 'Work', 'railWorkbench'], ['work-session', 'Work session', 'railWorkbench'],
    ['agent-profile', 'Agent profile', 'agent'],
    ['automations', 'Automations', 'automations'], ['automation-detail', 'Automation detail', 'clock'],
  ]],
  ['Projects and documents', [
    ['projects', 'Projects', 'projects'], ['project-detail', 'Project detail', 'project'],
    ['project-issues', 'Project issues', 'issues'],
    ['initiatives', 'Initiatives', 'initiatives'], ['initiative-detail', 'Initiative detail', 'details'],
    ['documents', 'Documents', 'documents'], ['document-detail', 'Document detail', 'docRow'], ['library', 'Library', 'file'],
  ]],
  ['People', [
    ['members', 'Members', 'members'], ['member-profile', 'Member profile', 'user'],
    ['teams', 'Teams', 'teams'], ['team-overview', 'Team overview', 'teamMarketing'],
  ]],
  ['Settings', [
    ['settings', 'Workspace', 'railSettings'], ['settings-account', 'Account', 'user'],
    ['settings-labels', 'Labels', 'tag'],
    ['settings-members', 'Members', 'members'], ['settings-teams', 'Teams', 'teams'],
    ['settings-templates', 'Templates', 'file'], ['settings-import', 'Import', 'file'], ['settings-billing', 'Billing', 'details'],
  ]],
  ['Getting started', [['sign-in', 'Sign in', 'mail'], ['empty-workspace', 'Empty workspace', 'home']]],
  ['Workflows', [
    ['select-issues', 'Select issues', 'checkSel'], ['filter-issues', 'Filter issues', 'filter'],
    ['schedule-issue', 'Schedule issue', 'calendar'],
    ['pin-documents', 'Pin documents', 'documents'],
    ['plan-issue', 'Plan issue', 'agent'], ['open-chat-in-work', 'Open chat in Work', 'railWorkbench'],
    ['continue-draft-in-work', 'Continue draft in Work', 'pencil'],
    ['project-dates', 'Project dates', 'clock'], ['create-label', 'Create label', 'tag'],
    ['manage-label-group', 'Manage label group', 'details'],
    ['create-team', 'Create team', 'teams'], ['edit-profile', 'Edit profile', 'pencil'],
    ['change-theme', 'Change theme', 'display'],
  ]],
]

const guides = [
  ['introduction-composition--playground', 'Composition', 'views'],
  ['introduction-atomic-architecture--docs', 'Atomic architecture', 'project'],
  ['introduction-domain-model--docs', 'Domain model', 'connection'],
  ['introduction-harness-and-parity--docs', 'Checks', 'checkCircle'],
]

function Guides() {
  const menu = usePopover()
  return <>
    <Button ref={menu.ref} kind="ghost" className="overview-guide-button" aria-label="Guides" aria-haspopup="dialog" aria-expanded={menu.open} onClick={menu.toggle}>
      <Icon name="documents" className="overview-pocket" /><span>Guides</span><Icon name="chevronDown" size={12} />
    </Button>
    {menu.open && (
      <Popover anchor={menu.anchor} align="end" width={214} label="Guides" onClose={menu.close}>
        <nav className="overview-guides" aria-label="Guides">
          {guides.map(([id, title, icon]) => (
            <StoryLink key={id} id={id}><Icon name={icon} />{title}</StoryLink>
          ))}
        </nav>
      </Popover>
    )}
  </>
}

function Inspect({ close }) {
  return (
    <Dialog onClose={close} title="Issue list" width={954} className="overview-inspector">
      <div className="overview-specimen">
        <IssuePreview />
        <nav aria-label="Parts in the issue list" className="overview-anatomy">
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
      </div>
    </Dialog>
  )
}

const pageSections = pages.map(([label, entries]) => ({
  label,
  items: entries.map(([slug, name, icon]) => ({
    id: (label === 'Workflows' ? 'pages-workflows--' : 'pages--') + slug, name, icon, slug,
  })),
}))
if (featureStories.length) pageSections.push({ label: 'Features', items: featureStories })
const sections = {
  components: layers.map(label => ({
    label, items: parts.filter(p => p.layer === label).sort((a, b) => a.name.localeCompare(b.name)),
  })),
  foundations: [{ label: 'Foundations', items: foundations.map(([token, name]) => ({ id: 'foundations-' + token + '--docs', token, name })) }],
  pages: pageSections,
}

const normalize = value => value.toLowerCase().replace(/[\s_-]/g, '')
function results(view, query, layer) {
  const groups = view === 'components' && layer !== 'all'
    ? sections.components.filter(section => section.label === layer)
    : sections[view]
  const search = normalize(query)
  if (!search) return groups
  return groups.map(({ label, items }) => ({
    label,
    items: items.filter(item => [label, item.name, item.slug, item.token, item.title, ...(item.exports || [])]
      .some(text => text && normalize(text).includes(search))),
  })).filter(section => section.items.length)
}

function Index({ groups, layout, view }) {
  return (
    <nav className={'overview-results is-' + layout} aria-label={views.find(tab => tab.id === view).label}>
      {groups.map(({ label, items }) => (
        <section key={label}>
          <h2>{label}<span>{items.length}</span></h2>
          <ul className="overview-links">
            {items.map(item => (
              <li key={item.id} className="overview-entry">
                {layout === 'gallery' && (
                  <div className="overview-sample" inert aria-hidden="true">
                    {item.token ? <FoundationSample token={item.token} /> : <ComponentSample name={item.exports[0]} />}
                  </div>
                )}
                <StoryLink id={item.id}>
                  {item.icon && <Icon name={item.icon} />}
                  {item.name}
                  <Icon className="overview-arrow" name="arrowRight" size={14} />
                </StoryLink>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  )
}

function LayoutSwitch({ value, onChange }) {
  return (
    <Inline gap={0.5} role="group" aria-label="Layout" className="overview-layout">
      <IconButton label="Grid view" pressed={value === 'gallery'} onClick={() => onChange('gallery')}>
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden="true">
          {[2, 9].map(x => [2, 9].map(y => <rect key={x + '-' + y} x={x} y={y} width="5" height="5" rx="1.2" />))}
        </svg>
      </IconButton>
      <IconButton label="List view" pressed={value === 'list'} onClick={() => onChange('list')}>
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
          <path d="M2 3.5h.5M2 8h.5M2 12.5h.5M5.5 3.5H14M5.5 8H14M5.5 12.5H14" />
        </svg>
      </IconButton>
    </Inline>
  )
}

// Storybook can replace the entire preview when opening a page. Restore a single
// visit in this tab, including the filter and scroll position, on the way back.
const returnKey = 'legan.overview.return'
function previousView() {
  try {
    const visit = JSON.parse(sessionStorage.getItem(returnKey))
    if (visit && views.some(tab => tab.id === visit.view) && (visit.layer === 'all' || layers.includes(visit.layer))
      && ['list', 'gallery'].includes(visit.layout) && typeof visit.query === 'string' && Number.isFinite(visit.top)) return visit
  } catch { /* Storage is optional in embedded previews. */ }
  return { view: 'components', layer: 'all', layout: 'gallery', query: '', top: 0 }
}

export function Overview() {
  const panel = useId()
  const filter = useRef(null)
  const catalogStart = useRef(null)
  const [options, setOptions] = useState(previousView)
  const [inspect, setInspect] = useState(false)
  const { view, query, layer, layout } = options
  const matches = results(view, query, layer)
  const count = matches.reduce((sum, section) => sum + section.items.length, 0)

  function browse(change) {
    setOptions(current => ({ ...current, ...change }))
    if (catalogStart.current.getBoundingClientRect().top < 0) catalogStart.current.scrollIntoView()
  }

  function remember(event) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !event.target.closest('a')) return
    try {
      sessionStorage.setItem(returnKey, JSON.stringify({ ...options, top: document.body.scrollTop }))
    } catch { /* Navigation also works with storage disabled. */ }
  }

  useLayoutEffect(() => {
    document.body.scrollTop = options.top
    try { sessionStorage.removeItem(returnKey) } catch { /* Storage unavailable. */ }
  }, [options.top])
  useHotkey('/', () => filter.current?.focus())

  function filterKey(event) {
    if (!count || event.nativeEvent.isComposing || !['Enter', 'ArrowDown'].includes(event.key)) return
    const first = document.getElementById(panel).querySelector('.overview-entry > a')
    if (event.key === 'Enter' && query.trim()) first.click()
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <main className="comp-overview sb-unstyled">
      <header className="comp-heading">
        <h1>Design system</h1>
        <Inline>
          <Guides />
          <Button icon="issues" className="overview-inspect-button" aria-label="Inspect issue list" aria-haspopup="dialog" onClick={() => setInspect(true)}>
            <span>Inspect<span className="overview-extra"> issue list</span></span>
          </Button>
        </Inline>
      </header>
      <div ref={catalogStart}>
        <div className="overview-browser">
          <Tabs label="Browse" variant="line" tabs={views} value={view} panelId={panel}
            onChange={next => browse({ view: next, query: '', layer: 'all' })} />
          <div className="overview-tools">
            <PrefixInput ref={filter} icon="search" clearable bare aria-label={'Filter ' + view} aria-keyshortcuts="/"
              value={query} onChange={query => browse({ query })} placeholder={'Filter ' + view}
              suffix={!query && <Kbd>/</Kbd>} onKeyDown={filterKey} />
            {view === 'components' && (
              <div className={'overview-layer' + (layer !== 'all' ? ' is-filtered' : '')}>
                <Select ariaLabel="Layer" value={layer} variant="ghost" width={178} options={layerOptions} onChange={layer => browse({ layer })} />
                <Icon name="filter" className="overview-pocket" />
              </div>
            )}
            {view !== 'pages' && <LayoutSwitch value={layout} onChange={layout => browse({ layout })} />}
          </div>
        </div>
        <div role="tabpanel" id={panel} aria-labelledby={panel + '-' + view} onClickCapture={remember}>
          <span className="sr-only" role="status">{count && query ? count + (count === 1 ? ' result' : ' results') : ''}</span>
          {count ? <Index view={view} groups={matches} layout={view === 'pages' ? 'list' : layout} /> : (
            <div className="overview-empty">
              <p role="status">No matching {view}</p>
              <Button onClick={() => { browse({ query: '', layer: 'all' }); filter.current?.focus() }}>Clear filter</Button>
            </div>
          )}
        </div>
      </div>
      {inspect && <Inspect close={() => setInspect(false)} />}
    </main>
  )
}
