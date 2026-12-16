import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Banner, Button, Chip, copyWithToast, Crumbs, EmptyState, Icon, IconButton, Menu, Panel, SegmentedControl,
  Skeleton, Spinner, Text, Textarea, usePopover,
} from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { AskLegan } from './AskLegan.jsx'
import { BlockEditor } from './BlockEditor.jsx'
import { Compare } from './Compare.jsx'
import { askLegan, deleteDoc, draft, duplicateDoc, exportDoc, findDoc, saveBlocks, saveTitle, setDocProps, stopDraft, templateOf } from './docActions.js'
import { ago, isEmptyDoc, missingFields } from './docModel.js'
import { downloadDocx } from './docx.js'
import { CongVanBottom, CongVanTop, MemoFields } from './FieldsHeader.jsx'
import { formatSummary, Inspector } from './Inspector.jsx'
import { projectName, projectPath, taskHref, taskTitle, useProjects, useTasks } from './lookups.js'
import { PageView } from './PageView.jsx'
import { ReviewBar, ReviewBlocks } from './Review.jsx'

function SaveStatus({ doc }) {
  if (doc.drafting || doc.review?.status === 'working') return null
  if (doc.saveState === 'saving') {
    return <span className="bd-save" role="status"><Spinner size="sm" label="Saving" /><Text variant="caption" tone="muted">Saving…</Text></span>
  }
  return (
    <span className="bd-save" role="status" title={doc.savedAt ? 'Saved ' + new Date(doc.savedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : undefined}>
      <Icon name="check" /><Text variant="caption" tone="muted">Saved</Text>
    </span>
  )
}

// Missing fields show where they print instead (see ExportReadiness). This banner is for a file that failed to build.
function ExportError({ doc, onRetry }) {
  if (!doc.exportError?.failed) return null
  const dismiss = () => setDocProps(doc.id, { exportError: null })
  return (
    <Banner tone="error" className="bd-banner" actionLabel="Try again" onAction={onRetry} onDismiss={dismiss}>
      The Word file could not be created. Your document is saved. Try again.
    </Banner>
  )
}

// Word export needs the template's required fields. Say so before the first export, not only after it fails.
function ExportReadiness({ template, unfilled, failed, onFill }) {
  if (!unfilled.length) return null
  const n = unfilled.length
  const label = n === 1 ? `Fill in ${unfilled[0].label} to export` : `Fill in ${n} fields to export`
  return (
    <Chip as="button" icon={failed ? 'alertCircle' : 'file'} className={'bd-chip bd-ready' + (failed ? ' is-error' : '')} onClick={onFill}
      title={`${template.name} needs ${unfilled.map(f => f.label).join(', ')} before Word export`}>{label}</Chip>
  )
}

function DraftingBar({ doc }) {
  return (
    <div className="bd-bar" role="status">
        <Spinner size="sm" label="Legan is drafting" />
        <span className="bd-bar-text">
          <Text weight="medium" tone="heading">Legan is drafting this document</Text>
          <Text variant="caption" tone="muted" className="bd-clamp">“{doc.drafting.prompt}”</Text>
        </span>
        <Button kind="ghost" size="sm" onClick={() => stopDraft(doc.id)}>{doc.versions.length ? 'Stop' : 'Stop and start from template'}</Button>
    </div>
  )
}

function DraftingBody() {
  return (
      <div className="bd-skeleton" aria-hidden="true">
        <Skeleton width="34%" height={12} />
        <Skeleton width="96%" /><Skeleton width="91%" /><Skeleton width="62%" />
        <Skeleton width="28%" height={12} />
        <Skeleton width="94%" /><Skeleton width="88%" /><Skeleton width="70%" />
      </div>
  )
}

export function DocEditor({ params, query }) {
  const doc = useStore(s => s.betaDocs.find(d => d.id === params.id))
  const templates = useStore(s => s.docTemplates)
  const projects = useProjects()
  const tasks = useTasks()
  const [showAuthors, setShowAuthors] = useState(true)
  const [selection, setSelection] = useState(null)
  const [ask, setAsk] = useState(null)
  const askButton = useRef(null)
  const bubble = useRef(null)
  const column = useRef(null)
  const more = usePopover()
  const exporter = usePopover()
  const view = query.view === 'page' ? 'page' : 'edit'
  const panel = query.panel === 'history' ? 'history' : query.panel === 'none' ? null : 'details'
  const compare = panel === 'history' && query.v ? Number(query.v) : null

  useEffect(() => {
    if (query.ask && doc && askButton.current) setAsk({ anchor: askButton.current, scope: 'document' })
  }, [query.ask, !!doc]) // eslint-disable-line react-hooks/exhaustive-deps
  // A draft that was interrupted by a reload picks up again.
  useEffect(() => { if (doc?.drafting && Date.now() - doc.drafting.at > 10e3) draft(doc.id) }, [doc?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const onSelection = useCallback(sel => setSelection(sel), [])
  // A new untitled document asks for its name first.
  useEffect(() => {
    if (doc && !doc.title && !doc.drafting && view === 'edit') column.current?.querySelector('.bd-title')?.focus()
  }, [doc?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!doc) {
    return (
      <Panel title={<Crumbs items={[{ label: 'Documents', to: '/beta/docs' }, { label: 'Not found' }]} />}>
        <EmptyState illustration="documents" title="Document not found" text="It may have been deleted or the link is wrong.">
          <Button kind="primary" onClick={() => navigate('/beta/docs')}>Back to documents</Button>
        </EmptyState>
      </Panel>
    )
  }

  const template = templateOf(doc, templates)
  const busy = !!doc.drafting || !!doc.review
  const empty = !doc.drafting && isEmptyDoc(doc, template)
  const blank = !doc.blocks.some(b => b.text || b.rows)
  const unfilled = missingFields(doc, template)
  // After an export attempt, every field still empty stays marked until it is filled.
  const missing = doc.exportError?.missing ? unfilled.map(f => f.id) : []
  const setQuery = changes => {
    const next = new URLSearchParams({ ...query, ...changes })
    for (const [k, v] of [...next]) if (v === '' || v === 'null' || v === 'undefined') next.delete(k)
    next.delete('ask')
    const qs = next.toString()
    navigate(`/beta/doc/${doc.id}${qs ? '?' + qs : ''}`, { replace: true })
  }
  const focusField = () => requestAnimationFrame(() => {
    const first = missingFields(findDoc(doc.id), template)[0]
    const el = first && column.current?.querySelector(`[aria-label="${first.label}"]`)
    if (el) { el.scrollIntoView({ block: 'center' }); el.focus() }
  })
  const fillFields = () => { if (view === 'page') setQuery({ view: '' }); focusField() }
  const runExport = async () => {
    const ok = await exportDoc(doc.id, downloadDocx)
    if (!ok && findDoc(doc.id)?.exportError?.missing) fillFields()
  }
  const submit = request => {
    setSelection(null)
    getSelection().removeAllRanges()
    if (request.scope === 'draft') {
      setDocProps(doc.id, { drafting: { prompt: request.prompt, at: Date.now() } })
      draft(doc.id)
    } else askLegan(doc.id, request)
  }
  const openAsk = (anchor, scope, align = 'end') => setAsk({ anchor, scope, selection, align })
  const project = doc.project && projectName(projects, doc.project)

  const title = (
    <Crumbs items={[
      { label: 'Documents', to: '/beta/docs' },
      ...(doc.project ? [{ label: <span className="bd-crumb"><Icon name="projects" />{project}</span>, to: projectPath(doc.project) }] : []),
      { label: <span className="bd-crumb"><Icon name="docRow" /><span className="bd-crumb-title">{doc.title || 'Untitled'}</span></span> },
    ]} after={
      <span className="bd-crumb-acts">
        <IconButton ref={more.ref} icon="more" size="sm" label="More" pressed={more.open} onClick={more.toggle} />
        {more.open && <Menu anchor={more.anchor} onClose={more.close} width={220} items={[
          { id: 'copy', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(location.origin + location.pathname + '#/beta/doc/' + doc.id, 'Link copied') },
          { id: 'dup', label: 'Duplicate', icon: 'copy', onSelect: () => duplicateDoc(doc.id) },
          { separator: true },
          { id: 'del', label: 'Delete document', icon: 'trash', danger: true, onSelect: () => deleteDoc(doc.id) },
        ]} />}
      </span>
    } />
  )

  const actions = (
    <>
      <SaveStatus doc={doc} />
      <Button ref={askButton} kind="secondary" icon="vessel" className="bd-ask-btn" aria-label="Ask Legan" aria-expanded={!!ask} disabled={busy}
        onClick={e => ask ? setAsk(null) : openAsk(e.currentTarget, selection ? 'selection' : 'document')}><span className="bd-ask-label">Ask Legan</span></Button>
      <IconButton ref={exporter.ref} icon="wsDownload" kind="secondary" label="Export" aria-expanded={exporter.open} disabled={!!doc.drafting} onClick={exporter.toggle} />
      {exporter.open && <Menu anchor={exporter.anchor} onClose={exporter.close} align="end" width={280} items={[
        { header: `${template.name}: ${formatSummary(template.format)}` },
        { id: 'docx', label: 'Download Word (.docx)', icon: 'docRow', onSelect: runExport },
        { id: 'preview', label: 'Preview pages', icon: 'file', onSelect: () => setQuery({ view: 'page' }) },
      ]} />}
      <IconButton icon="sidebar" label={panel ? 'Hide details' : 'Show details'} pressed={!!panel} onClick={() => setQuery({ panel: panel ? 'none' : 'details', v: '' })} />
    </>
  )

  const toolbar = (
    <>
      <SegmentedControl label="View" value={view} onChange={v => setQuery({ view: v === 'page' ? 'page' : '' })}
        options={[{ id: 'edit', label: 'Edit' }, { id: 'page', label: 'Page' }]} />
      <div className="spacer" />
      <Text variant="caption" tone="muted" className="bd-tool-meta">
        {doc.versions.length ? `Version ${doc.versions[0].n}, edited ${ago(doc.updatedAt).replace(/^(Just|Yesterday)/, w => w.toLowerCase())} by ${doc.updatedBy === 'legan' ? 'Legan' : 'you'}` : 'No versions yet'}
      </Text>
    </>
  )

  const fields = template.fields.length > 0 && (template.id === 'cong-van'
    ? <CongVanTop doc={doc} template={template} missing={missing} readOnly={busy} />
    : <MemoFields doc={doc} template={template} missing={missing} readOnly={busy} />)

  const editView = (
    <div className="bd-doc">
      <div className="bd-col" ref={column}>
        <ExportError doc={doc} onRetry={runExport} />
        {doc.review && <ReviewBar doc={doc} />}
        {doc.drafting && <DraftingBar doc={doc} />}
        <Textarea bare autoSize rows={1} className="bd-title type-title" value={doc.title} placeholder="Untitled" aria-label="Title" readOnly={busy}
          onChange={e => saveTitle(doc.id, e.target.value.replace(/\n/g, ' '))} />
        <div className="bd-meta">
          <Chip as="button" icon="file" className="bd-chip" onClick={() => setQuery({ panel: 'details', v: '' })}>{template.name}</Chip>
          {doc.project && <Chip as="a" href={'#' + projectPath(doc.project)} icon="projects" className="bd-chip">{project}</Chip>}
          {doc.task && <Chip as="a" href={taskHref(doc.task)} icon="issue" className="bd-chip"><span className="bd-chip-id">{doc.task}</span>{taskTitle(tasks, doc.task)}</Chip>}
          {!!doc.guidelines?.length && <Text variant="caption" tone="muted">{doc.guidelines.length} {doc.guidelines.length === 1 ? 'guideline' : 'guidelines'}</Text>}
          {!doc.drafting && <ExportReadiness template={template} unfilled={unfilled} failed={missing.length > 0} onFill={focusField} />}
        </div>
        {doc.drafting ? <DraftingBody /> : fields}
        {!doc.drafting && (
          <div className="bd-body">
            {doc.review?.status === 'ready'
              ? <ReviewBlocks doc={doc} showAuthors={showAuthors} />
              : <BlockEditor key={doc.id + ':' + (doc.epoch || 0)} initial={doc.blocks} readOnly={busy} showAuthors={showAuthors}
                  onChange={blocks => saveBlocks(doc.id, blocks)} onSelection={busy || ask ? undefined : onSelection}
                  onAskLegan={() => openAsk(askButton.current, 'document')} />}
            {selection && !busy && !ask && (
              <div className="bd-bubble" style={{ top: selection.top, left: selection.left }}>
                <Button ref={bubble} size="sm" icon="vessel" onMouseDown={e => e.preventDefault()} onClick={() => openAsk(bubble.current, 'selection')}>Ask Legan</Button>
              </div>
            )}
            {empty && !doc.review && (
              <section className="bd-empty" aria-label="Get started">
                <Text weight="medium" tone="heading">{template.id === 'blank' || blank ? 'Start writing, or let Legan draft it' : 'Fill in the outline, or let Legan draft it'}</Text>
                <Text as="p" tone="muted">
                  {doc.guidelines?.length
                    ? 'Describe what you need. Legan writes a first draft in this template and follows the checked guidelines. You can edit every line.'
                    : 'Describe what you need. Legan writes a first draft in this template. You can edit every line.'}
                </Text>
                <div className="bd-empty-actions">
                  <Button kind="primary" size="sm" icon="vessel" onClick={e => openAsk(e.currentTarget, 'draft', 'start')}>Ask Legan to draft</Button>
                  {template.id !== 'blank' && blank && <Button size="sm" onClick={() => setDocProps(doc.id, { blocks: template.skeleton(), epoch: (doc.epoch || 0) + 1 })}>Insert {template.name} outline</Button>}
                </div>
                <Text as="p" variant="caption" tone="muted" className="bd-empty-foot">
                  <Icon name="wsDownload" />Export downloads a Word file in the {template.name} format: {formatSummary(template.format)}.
                </Text>
              </section>
            )}
          </div>
        )}
        {!doc.drafting && template.id === 'cong-van' && <CongVanBottom doc={doc} template={template} missing={missing} readOnly={busy} />}
      </div>
    </div>
  )

  return (
    <Panel className="bd-panel" title={title} actions={actions} toolbar={toolbar} bodyClassName="bd-panel-body">
      <div className="bd-main">
        <div className={'bd-scroll' + (view === 'page' && !compare ? ' is-page' : '')} {...(view === 'page' && !compare && { tabIndex: 0, role: 'region', 'aria-label': 'Pages' })}>
          {compare ? <Compare key={compare} doc={doc} n={compare} /> : view === 'page' ? <PageView doc={doc} template={template} /> : editView}
        </div>
        {panel && <Inspector doc={doc} template={template} tab={panel} selected={compare} showAuthors={showAuthors} onShowAuthors={setShowAuthors} />}
      </div>
      {ask && (
        <AskLegan anchor={ask.anchor} align={ask.align} initialScope={ask.scope} selection={ask.selection} empty={empty || ask.scope === 'draft'}
          onClose={() => { setAsk(null); setSelection(null) }} onSubmit={submit} />
      )}
    </Panel>
  )
}
