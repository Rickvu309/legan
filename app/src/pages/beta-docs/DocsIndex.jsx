import { useMemo, useState } from 'react'
import {
  Avatar, Badge, Button, Collection, DocumentCard, DocumentCardGrid, EmptyState, Icon, PrefixInput, Row, Text,
} from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { ago } from './docModel.js'
import { typeSummary } from './Inspector.jsx'
import { projectName, useProjects } from './lookups.js'

function Templates() {
  const templates = useStore(s => s.docTemplates)
  const guidelines = useStore(s => s.docGuidelines)
  return (
    <div className="bd-templates">
      <section aria-label="Templates">
        <Text as="h2" variant="section" tone="heading" className="bd-section-title">Templates</Text>
        <Text as="p" tone="muted" className="bd-section-text">Each template sets the structure, page format and Word export. Legan follows it when drafting.</Text>
        <DocumentCardGrid plain label="Templates">
          {templates.map(t => (
            <DocumentCard key={t.id} title={t.name} icon="file" href={'#/beta/doc/new?template=' + t.id}
              subtitle={typeSummary(t.format)}
              preview={t.summary} badge={{ label: t.standard.replace(/\/NĐ-CP$/, ''), icon: t.id === 'cong-van' ? 'shield' : 'file' }} />
          ))}
        </DocumentCardGrid>
      </section>
      <section aria-label="Content guidelines">
        <Text as="h2" variant="section" tone="heading" className="bd-section-title">Content guidelines</Text>
        <Text as="p" tone="muted" className="bd-section-text">Rules Legan applies when it drafts, edits or checks a document. Turn them on per document in Details.</Text>
        <div className="bd-guides">
          {guidelines.map(g => (
            <div key={g.id} className="bd-guide-card">
              <Text weight="medium" tone="heading">{g.name}</Text>
              <Text as="p" tone="muted">{g.text}</Text>
              <Text variant="caption" tone="muted">Default for {templates.filter(t => t.guidelines.includes(g.id)).map(t => t.name).join(', ') || 'no template'}</Text>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

// The first-run list of templates, each a one-click start.
function StartFromTemplate({ templates }) {
  return (
    <nav className="bd-start" aria-label="Start from a template">
      <Text as="h3" variant="caption" tone="muted" className="bd-start-head">Start from a template</Text>
      {templates.map(t => (
        <a key={t.id} className="bd-start-row" href={'#/beta/doc/new?template=' + t.id}>
          <Icon name="file" />
          <span className="bd-start-text">
            <Text weight="medium" tone="heading">{t.name}</Text>
            <Text variant="caption" tone="muted" truncate title={t.summary}>{t.summary}</Text>
          </span>
          <Icon name="chevronRight" className="bd-start-go" />
        </a>
      ))}
    </nav>
  )
}

export function DocsIndex({ query }) {
  const docs = useStore(s => s.betaDocs)
  const templates = useStore(s => s.docTemplates)
  const me = useStore(s => s.session.me)
  const projects = useProjects()
  const [filter, setFilter] = useState('')
  const tab = ['review', 'templates'].includes(query.tab) ? query.tab : 'all'
  const review = docs.filter(d => d.review?.status === 'ready')
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return (tab === 'review' ? review : docs).filter(d => !q || d.title.toLowerCase().includes(q) || projectName(projects, d.project).toLowerCase().includes(q))
  }, [docs, review, tab, filter, projects])
  const create = { label: 'New document', onClick: () => navigate('/beta/doc/new') }
  // A zero count adds nothing the empty list does not already say.
  const tabs = [
    { id: 'all', label: 'All', count: docs.length || undefined },
    { id: 'review', label: 'Needs review', count: review.length || undefined },
    { id: 'templates', label: 'Templates' },
  ]
  const setTab = t => navigate('/beta/docs' + (t === 'all' ? '' : '?tab=' + t), { replace: true })
  return (
    <Collection className="bd-panel" title="Documents" create={create} tabs={tabs} value={tab} onChange={setTab} label="Document views"
      search={tab !== 'templates' && docs.length > 0 && <PrefixInput bare icon="search" clearable aria-label="Filter documents" placeholder="Filter by title or project…" value={filter} onChange={setFilter} />}>
      {tab === 'templates' ? <Templates /> : tab === 'all' && !docs.length ? (
        <EmptyState illustration="documents" title="No documents yet"
          text="Write letters, memos and notes here. Start from a template, or describe what you need and Legan writes the first draft."
          secondaryText="Every document exports to Word in its template’s page format, ready to send."
          after={<StartFromTemplate templates={templates} />}>
          <Button kind="primary" onClick={create.onClick}>New document</Button>
          <Button icon="vessel" onClick={() => navigate('/beta/doc/new?draft')}>Ask Legan to draft</Button>
        </EmptyState>
      ) : !shown.length ? (
        filter ? (
          <EmptyState variant="compact" illustration="documents" title={`No documents match “${filter.trim()}”`}>
            <Button onClick={() => setFilter('')}>Clear filter</Button>
          </EmptyState>
        ) : (
          <EmptyState variant="compact" illustration="documents" title="Nothing to review"
            text="When Legan suggests changes to a document, it waits here until you accept or reject them." />
        )
      ) : shown.map(d => {
        const template = templates.find(t => t.id === d.template)
        return (
          <Row key={d.id} title={d.title || 'Untitled'} href={'#/beta/doc/' + d.id} leading={<Icon name="docRow" />}
            trailing={
              <span className="bd-row-meta">
                {d.review?.status === 'ready' && <Badge tone="accent" size="sm">Review {d.review.changes.length}</Badge>}
                {d.drafting && <Badge size="sm">Drafting</Badge>}
                <Text variant="caption" tone="muted" className="bd-row-template">{template?.name}</Text>
                <Text variant="caption" tone="muted" truncate className="bd-row-project">{d.project ? projectName(projects, d.project) : 'No project'}</Text>
                {d.task ? <a className="bd-row-task type-caption" href={'#/beta/task/' + d.task}>{d.task}</a> : <span className="bd-row-task" />}
                <Text variant="caption" tone="muted" className="bd-row-time">{ago(d.updatedAt)}</Text>
                <Avatar id={d.updatedBy === 'legan' ? 'legan' : me} size={18} />
              </span>
            } />
        )
      })}
    </Collection>
  )
}
