import { useMemo, useState } from 'react'
import {
  Avatar, Button, Chip, Collection, ContextMenu, EmptyState, GroupHead, Icon, IconButton, PrefixInput, Row, SegmentedControl, Spinner, Text,
} from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { createDeck, deckProject, deckTask, formatWhen } from './deckModel.js'
import { deleteDeck, duplicateDeck } from './DeckEditor.jsx'
import { SlideView } from './SlideView.jsx'

const VIEWS = [{ id: 'list', label: 'List' }, { id: 'gallery', label: 'Gallery' }]

export function DecksIndex({ query }) {
  const decks = useStore(s => s.decks)
  const betaProjects = useStore(s => s.betaProjects)
  const tasks = useStore(s => s.tasks)
  const [text, setText] = useState('')
  const [view, setView] = useState(query.view === 'gallery' ? 'gallery' : 'list')
  const projectFilter = query.project
  const rows = useMemo(() => {
    const state = { betaProjects, tasks }
    return decks.map(deck => ({ deck, project: deckProject(deck, state), task: deckTask(deck, state) }))
  }, [decks, betaProjects, tasks])
  const needle = text.trim().toLowerCase()
  const matches = rows.filter(r => (!projectFilter || r.project?.id === projectFilter)
    && (!needle || [r.deck.title, r.project?.name, r.task?.id, r.task?.title].some(v => v?.toLowerCase().includes(needle))))
  const groups = useMemo(() => {
    const map = new Map()
    for (const r of matches) {
      const key = r.project?.id || 'none'
      if (!map.has(key)) map.set(key, { key, label: r.project?.name || 'No project', rows: [] })
      map.get(key).rows.push(r)
    }
    return [...map.values()]
  }, [matches])
  const filteredProject = projectFilter && betaProjects.find(p => p.id === projectFilter)
  const inProject = filteredProject ? '?project=' + encodeURIComponent(filteredProject.id) : ''
  const create = { label: 'New deck', onClick: () => navigate('/beta/deck/new' + inProject) }

  return (
    <Collection title={<Text tone="heading" weight="medium" truncate>Decks</Text>}
      create={decks.length ? create : undefined}
      search={decks.length > 0 && <PrefixInput bare icon="search" clearable aria-label="Filter decks" placeholder="Filter by title, project or task…"
        value={text} onChange={setText} />}
      tools={decks.length > 0 && <SegmentedControl label="View" options={VIEWS} value={view} onChange={setView} />}
      filters={filteredProject && (
        <div className="dk-filters">
          <Chip icon="projects">{filteredProject.name}</Chip>
          <IconButton icon="close" size="sm" label="Show all projects" onClick={() => navigate('/beta/decks')} />
        </div>
      )}>
      {!decks.length ? (
        <DecksEmpty project={filteredProject?.id} onCreate={create.onClick} onBuild={() => navigate('/beta/deck/new?build=1' + inProject.replace('?', '&'))} />
      ) : !matches.length ? (
        <EmptyState variant="compact" title={needle ? `No decks match "${text.trim()}"` : `No decks in ${filteredProject?.name || 'this project'} yet`}>
          {needle && <Button onClick={() => setText('')}>Clear filter</Button>}
          {!needle && <Button kind="primary" onClick={create.onClick}>New deck</Button>}
          {!needle && <Button onClick={() => navigate('/beta/decks')}>Show all decks</Button>}
        </EmptyState>
      ) : view === 'gallery' ? (
        <div className="dk-gallery">
          {matches.map(r => <DeckCard key={r.deck.id} {...r} />)}
        </div>
      ) : groups.map(g => (
        <section key={g.key} aria-label={g.label}>
          <GroupHead label={g.label} count={g.rows.length} glyph={<Icon name="projects" />} />
          {g.rows.map(r => <DeckRow key={r.deck.id} {...r} />)}
        </section>
      ))}
    </Collection>
  )
}

function deckActions(deck) {
  const ready = deck.status === 'ready'
  return [
    { id: 'open', label: 'Open', icon: 'dkDeck', onSelect: () => navigate('/beta/deck/' + deck.id) },
    { id: 'present', label: 'Present', icon: 'dkPresent', disabled: !ready, onSelect: () => navigate('/beta/deck/' + deck.id + '?present=1') },
    { id: 'dup', label: 'Duplicate', icon: 'copy', disabled: !ready, onSelect: () => duplicateDeck(deck) },
    { separator: true },
    { id: 'del', label: 'Delete deck', icon: 'trash', danger: true, onSelect: () => deleteDeck(deck) },
  ]
}

function DeckStatus({ deck }) {
  if (deck.status === 'building') return <span className="dk-status building"><Spinner size="sm" label="Building" />Building</span>
  if (deck.status === 'failed') return <span className="dk-status failed"><Icon name="alertCircle" />Failed</span>
  const n = deck.slides.length
  return <Text tone="muted" size="xs" className="dk-count">{n} {n === 1 ? 'slide' : 'slides'}</Text>
}

function DeckRow({ deck, task }) {
  return (
    <ContextMenu items={deckActions(deck)}>
      <Row title={deck.title} href={'#/beta/deck/' + deck.id} className="dk-row"
        leading={<span className="dk-row-icon"><Icon name="dkDeck" /></span>}
        trailing={
          <span className="dk-row-meta">
            {task && <a className="dk-task" href={'#/beta/task/' + task.id} title={task.title}><Icon name="issue" />{task.id}</a>}
            <DeckStatus deck={deck} />
            <span className="dk-row-who"><Avatar id={deck.updatedBy} size={18} /></span>
            <Text tone="muted" size="xs" className="dk-row-date">{formatWhen(deck.updatedAt)}</Text>
          </span>
        } />
    </ContextMenu>
  )
}

function DeckCard({ deck, project }) {
  const cover = deck.slides[0]
  return (
    <ContextMenu items={deckActions(deck)} className="dk-card-wrap">
      <a className="dk-card" href={'#/beta/deck/' + deck.id}>
        <span className="dk-card-cover">
          {cover ? <SlideView slide={cover} number={1} label="" /> : (
            <span className="dk-card-empty">{deck.status === 'building' ? <Spinner size="sm" label="Building" /> : <Icon name="alertCircle" />}</span>
          )}
        </span>
        <span className="dk-card-title">{deck.title}</span>
        <span className="dk-card-meta">
          <Text tone="muted" size="xs" truncate>{project?.name || 'No project'}</Text>
          <DeckStatus deck={deck} />
        </span>
      </a>
    </ContextMenu>
  )
}

// First run: what a deck is, the two ways to start, and every template one click away.
function DecksEmpty({ project, onCreate, onBuild }) {
  const templates = useStore(s => s.deckTemplates)
  const start = template => navigate('/beta/deck/' + createDeck({ title: '', template, project }))
  return (
    <EmptyState illustration={<DeckIllustration />} title="No decks yet"
      text="A deck is a slide presentation that lives with your work. Edit it here or ask Legan to change it, then present it full screen or export a PDF."
      after={(
        <section className="dk-empty-templates" aria-labelledby="dk-empty-templates-h">
          <Text as="h3" id="dk-empty-templates-h" size="xs" weight="medium" tone="muted">Or start from a template</Text>
          <div className="dk-empty-grid">
            {templates.map(t => (
              <button key={t.id} type="button" className="dk-empty-card" onClick={() => start(t.id)}
                aria-label={`${t.name}, ${t.slides.length} ${t.slides.length === 1 ? 'slide' : 'slides'}`}>
                <span className="dk-empty-cover"><SlideView slide={{ notes: '', source: '', body: '', ...(t.slides[1] || t.slides[0]) }} number={2} label="" /></span>
                <span className="dk-empty-name">{t.name}</span>
                <span className="dk-empty-count">{t.slides.length} {t.slides.length === 1 ? 'slide' : 'slides'}</span>
              </button>
            ))}
          </div>
        </section>
      )}>
      <Button kind="primary" onClick={onCreate}>New deck</Button>
      <Button kind="secondary" icon="sparkle" onClick={onBuild}>Ask Legan to build</Button>
    </EmptyState>
  )
}

// A slide on an easel, drawn in the empty-state illustration style and tones so it sits with the other areas' drawings.
function DeckIllustration() {
  const line = { strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', vectorEffect: 'non-scaling-stroke' }
  return (
    <svg className="empty-illus" width="92" height="80" viewBox="0 0 92 80" fill="none" role="img" aria-label="A slide on an easel">
      <path className="empty-illus-s3" {...line} d="M46 58v18M30 76l16-18 16 18" />
      <path className="empty-illus-f empty-illus-s3" {...line} d="M10 12h76v46H10Z" transform="translate(-2 2)" />
      <path className="empty-illus-f empty-illus-s2" {...line} d="M12 8h72v46H12Z" />
      <path className="empty-illus-s1" {...line} d="M20 18h26" />
      <path className="empty-illus-s4" {...line} d="M20 24h44" />
      <path className="empty-illus-k2" d="M24 46h6V36h-6ZM34 46h6V31h-6ZM44 46h6V27h-6Z" />
      <path className="empty-illus-s3" {...line} d="M58 32h18M58 38h14M58 44h16" />
      <path className="empty-illus-s2" {...line} d="M42 4h12" />
    </svg>
  )
}
