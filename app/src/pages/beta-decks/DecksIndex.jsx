import { useMemo, useState } from 'react'
import {
  Avatar, Button, Chip, Collection, ContextMenu, EmptyState, GroupHead, Icon, IconButton, PrefixInput, Row, SegmentedControl, Spinner, Text,
} from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { deckProject, deckTask, formatWhen } from './deckModel.js'
import { deleteDeck, duplicateDeck } from './DeckEditor.jsx'
import { SlideView } from './SlideView.jsx'

const VIEWS = [{ id: 'list', label: 'List' }, { id: 'gallery', label: 'Gallery' }]

export function DecksIndex({ query }) {
  const decks = useStore(s => s.decks)
  const betaProjects = useStore(s => s.betaProjects)
  const betaTasks = useStore(s => s.betaTasks)
  const [text, setText] = useState('')
  const [view, setView] = useState(query.view === 'gallery' ? 'gallery' : 'list')
  const projectFilter = query.project
  const rows = useMemo(() => {
    const state = { betaProjects, betaTasks }
    return decks.map(deck => ({ deck, project: deckProject(deck, state), task: deckTask(deck, state) }))
  }, [decks, betaProjects, betaTasks])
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
  const filteredProject = projectFilter && rows.find(r => r.project?.id === projectFilter)?.project
  const create = { label: 'New deck', onClick: () => navigate('/beta/deck/new' + (projectFilter ? '?project=' + encodeURIComponent(projectFilter) : '')) }

  return (
    <Collection title={<Text tone="heading" weight="medium" truncate>Decks</Text>}
      create={decks.length ? create : undefined}
      search={decks.length > 0 && <PrefixInput bare icon="search" clearable aria-label="Filter decks" placeholder="Filter by title, project or task…"
        value={text} onChange={setText} />}
      tools={decks.length > 0 && <SegmentedControl label="View" options={VIEWS} value={view} onChange={setView} />}
      filters={filteredProject && (
        <div className="bd-filters">
          <Chip icon="projects">{filteredProject.name}</Chip>
          <IconButton icon="close" size="sm" label="Show all projects" onClick={() => navigate('/beta/decks')} />
        </div>
      )}>
      {!decks.length ? (
        <EmptyState illustration="documents" title="No decks yet"
          text="Decks open from a task or project. Start from a template or ask Legan to build the first draft.">
          <Button kind="secondary" onClick={() => navigate('/beta/deck/new?build=1')}>Ask Legan to build</Button>
          <Button kind="primary" onClick={create.onClick}>New deck</Button>
        </EmptyState>
      ) : !matches.length ? (
        <EmptyState variant="compact" title="No decks match">
          <Button onClick={() => { setText(''); if (projectFilter) navigate('/beta/decks') }}>Clear filter</Button>
        </EmptyState>
      ) : view === 'gallery' ? (
        <div className="bd-gallery">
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
    { id: 'open', label: 'Open', icon: 'bdDeck', onSelect: () => navigate('/beta/deck/' + deck.id) },
    { id: 'present', label: 'Present', icon: 'bdPresent', disabled: !ready, onSelect: () => navigate('/beta/deck/' + deck.id + '?present=1') },
    { id: 'dup', label: 'Duplicate', icon: 'copy', disabled: !ready, onSelect: () => duplicateDeck(deck) },
    { separator: true },
    { id: 'del', label: 'Delete deck', icon: 'trash', danger: true, onSelect: () => deleteDeck(deck) },
  ]
}

function DeckStatus({ deck }) {
  if (deck.status === 'building') return <span className="bd-status building"><Spinner size="sm" label="Building" />Building</span>
  if (deck.status === 'failed') return <span className="bd-status failed"><Icon name="alertCircle" />Failed</span>
  return <Text tone="muted" size="xs" className="bd-count">{deck.slides.length} slides</Text>
}

function DeckRow({ deck, task }) {
  return (
    <ContextMenu items={deckActions(deck)}>
      <Row title={deck.title} href={'#/beta/deck/' + deck.id} className="bd-row"
        leading={<span className="bd-row-icon"><Icon name="bdDeck" /></span>}
        trailing={
          <span className="bd-row-meta">
            {task && <a className="bd-task" href={'#/beta/task/' + task.id} title={task.title}><Icon name="issue" />{task.id}</a>}
            <DeckStatus deck={deck} />
            <Avatar id={deck.updatedBy} size={18} />
            <Text tone="muted" size="xs" className="bd-row-date">{formatWhen(deck.updatedAt)}</Text>
          </span>
        } />
    </ContextMenu>
  )
}

function DeckCard({ deck, project }) {
  const cover = deck.slides[0]
  return (
    <ContextMenu items={deckActions(deck)} className="bd-card-wrap">
      <a className="bd-card" href={'#/beta/deck/' + deck.id}>
        <span className="bd-card-cover">
          {cover ? <SlideView slide={cover} number={1} label="" /> : (
            <span className="bd-card-empty">{deck.status === 'building' ? <Spinner size="sm" label="Building" /> : <Icon name="alertCircle" />}</span>
          )}
        </span>
        <span className="bd-card-title">{deck.title}</span>
        <span className="bd-card-meta">
          <Text tone="muted" size="xs" truncate>{project?.name || 'No project'}</Text>
          <DeckStatus deck={deck} />
        </span>
      </a>
    </ContextMenu>
  )
}
