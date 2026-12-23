import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { Button, Dialog, Icon, IconButton, Inline, Kbd, Popover, PrefixInput, Select, Tabs, useHotkey, usePopover } from '../index.ts'
import { IssuePreview } from './Composition.tsx'
import { StoryLink } from './Guide.tsx'
import { ComponentSample, FoundationSample } from './OverviewSamples.tsx'
import catalog, { pageSections } from 'virtual:legan-parts'
import './Overview.css'

export interface CatalogPart {
  id: string
  exports: string[]
}

export interface OverviewItem {
  id: string
  name: string
  title?: string
  token?: string
  exports?: string[]
  slug?: string
  icon?: string
}

export interface OverviewSection {
  label: string
  items: OverviewItem[]
}

type OverviewView = 'components' | 'foundations' | 'pages'
type OverviewLayout = 'list' | 'gallery'

interface OverviewOptions {
  view: OverviewView
  layer: string
  layout: OverviewLayout
  query: string
  top: number
}

const parts = Object.entries<CatalogPart>(catalog).map(([title, meta]) => {
  const segments = title.split('/')
  return { ...meta, title, name: segments.at(-1)!, layer: segments[0]! }
})
const partFor = (name: string) => parts.find(part => part.exports.includes(name))
const anatomy = ['Collection', 'Button', 'Tabs', 'GroupHead', 'IssueRow', 'StatusIcon', 'PriorityIcon', 'Avatar']
const layers = ['Atoms', 'Molecules', 'Organisms', 'Templates']
const layerOptions = [{ value: 'all', label: 'All layers' }, ...layers]
const views: { id: OverviewView, label: string }[] = [{ id: 'components', label: 'Components' }, { id: 'foundations', label: 'Foundations' }, { id: 'pages', label: 'Pages' }]
const foundations: [token: string, name: string][] = [
  ['color', 'Color'], ['typography', 'Typography'], ['layout', 'Spacing'],
  ['radius-and-elevation', 'Radius and elevation'], ['motion', 'Motion'], ['motion-lab', 'Motion lab'], ['escape-order', 'Escape order'], ['list-keys', 'List keys'], ['icons', 'Icons'],
]
const pageIcons: Record<string, string> = {
  Workspace: 'home', Issues: 'issues', Documents: 'documents', Projects: 'projects', 'People and teams': 'members',
  Views: 'views', Inbox: 'railInbox', Work: 'railWorkbench', Reviews: 'railReviews', Search: 'search',
  Settings: 'railSettings', Access: 'user', Workflows: 'connection',
}

const guides: [id: string, title: string, icon: string][] = [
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

interface InspectProps {
  close: () => void
}

function Inspect({ close }: InspectProps) {
  return (
    <Dialog onClose={close} title="Issue list" width={954} className="overview-inspector">
      <div className="overview-specimen">
        <IssuePreview />
        <nav aria-label="Parts in the issue list" className="overview-anatomy">
          {anatomy.map(name => {
            const part = partFor(name)!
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

const sections: Record<OverviewView, OverviewSection[]> = {
  components: layers.map(label => ({
    label, items: parts.filter(p => p.layer === label).sort((a, b) => a.name.localeCompare(b.name)),
  })),
  foundations: [{ label: 'Foundations', items: foundations.map(([token, name]) => ({ id: 'foundations-' + token + '--docs', token, name })) }],
  pages: pageSections,
}

const normalize = (value: string) => value.toLowerCase().replace(/[\s_-]/g, '')
function results(view: OverviewView, query: string, layer: string): OverviewSection[] {
  const groups = view === 'components' && layer !== 'all'
    ? sections.components.filter(section => section.label === layer)
    : sections[view]
  const search = normalize(query)
  if (!search) return groups
  const words = query.trim().split(/\s+/).map(normalize)
  return groups.map(({ label, items }) => ({
    label,
    items: items.filter(item => {
      if (view === 'pages') {
        const haystack = normalize([label, item.name, item.slug].join(' '))
        return words.every(word => haystack.includes(word))
      }
      return [label, item.name, item.token, item.title, ...(item.exports || [])].some(text => text && normalize(text).includes(search))
    }),
  })).filter(section => section.items.length)
}

interface IndexProps {
  groups: OverviewSection[]
  layout: OverviewLayout
  view: OverviewView
}

function Index({ groups, layout, view }: IndexProps) {
  const pages = view === 'pages'
  return (
    <nav className={'overview-results is-' + layout + (pages ? ' overview-pages' : '')} aria-label={views.find(tab => tab.id === view)!.label}>
      {groups.map(({ label, items }) => (
        <section key={label}>
          <h2>{pages && <Icon name={pageIcons[label] || 'file'} />}{label}{!pages && <span>{items.length}</span>}</h2>
          <ul className="overview-links">
            {items.map(item => (
              <li key={item.id} className="overview-entry">
                {layout === 'gallery' && (
                  <div className="overview-sample" inert aria-hidden="true">
                    {item.token ? <FoundationSample token={item.token} /> : <ComponentSample name={item.exports![0]!} />}
                  </div>
                )}
                <StoryLink id={item.id} aria-label={pages && label !== item.name ? item.name + ', ' + label : undefined}>
                  {item.icon && <Icon name={item.icon} />}
                  {item.name}
                  {!pages && <Icon className="overview-arrow" name="arrowRight" size={14} />}
                </StoryLink>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  )
}

interface LayoutSwitchProps {
  value: OverviewLayout
  onChange: (layout: OverviewLayout) => void
}

function LayoutSwitch({ value, onChange }: LayoutSwitchProps) {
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

const returnKey = 'legan.overview.return'
function previousView(): OverviewOptions {
  try {
    const visit: OverviewOptions | null = JSON.parse(sessionStorage.getItem(returnKey) ?? 'null')
    if (visit && views.some(tab => tab.id === visit.view) && (visit.layer === 'all' || layers.includes(visit.layer))
      && ['list', 'gallery'].includes(visit.layout) && typeof visit.query === 'string' && Number.isFinite(visit.top)) return visit
  } catch {}
  return { view: 'components', layer: 'all', layout: 'gallery', query: '', top: 0 }
}

export function Overview() {
  const panel = useId()
  const filter = useRef<HTMLInputElement>(null)
  const catalogStart = useRef<HTMLDivElement>(null)
  const [options, setOptions] = useState(previousView)
  const [inspect, setInspect] = useState(false)
  const { view, query, layer, layout } = options
  const matches = results(view, query, layer)
  const count = matches.reduce((sum, section) => sum + section.items.length, 0)

  function browse(change: Partial<OverviewOptions>) {
    setOptions(current => ({ ...current, ...change }))
    if (catalogStart.current!.getBoundingClientRect().top < 0) catalogStart.current!.scrollIntoView()
  }

  function remember(event: MouseEvent<HTMLDivElement>) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !(event.target as Element).closest('a')) return
    try {
      sessionStorage.setItem(returnKey, JSON.stringify({ ...options, top: document.body.scrollTop }))
    } catch {}
  }

  useLayoutEffect(() => {
    document.body.scrollTop = options.top
    try { sessionStorage.removeItem(returnKey) } catch {}
  }, [options.top])
  useHotkey('/', () => filter.current?.focus())

  function filterKey(event: KeyboardEvent<HTMLInputElement>) {
    if (!count || event.nativeEvent.isComposing || !['Enter', 'ArrowDown'].includes(event.key)) return
    const first = document.getElementById(panel)!.querySelector<HTMLAnchorElement>('.overview-entry > a')!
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
            onChange={next => browse({ view: next as OverviewView, query: '', layer: 'all' })} />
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
