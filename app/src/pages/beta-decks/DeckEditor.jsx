import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Banner, Button, copyWithToast, Crumbs, EmptyState, Field, FormDialog, Icon, IconButton, Input, LeganLogo, Menu, Panel,
  Skeleton, Spinner, Tabs, Text, Textarea, toast, useHotkey, usePopover,
} from '../../design-system'
import { navigate } from '../../lib/router.js'
import { getState, update, useStore } from '../../lib/store.js'
import {
  BUILD_STEPS, DRAFT_SUGGESTION, changeLayout, cloneSlides, deckProject, deckTask, formatWhen, getDeck, isDirty, makeSlide, proposeEdit,
  restoreVersion, retryBuild, saveVersion, setSlides, stopBuild, writeDeck,
} from './deckModel.js'
import { ExportDialog } from './ExportDialog.jsx'
import { HistoryPanel, LeganPanel, SlidePanel } from './Inspector.jsx'
import { Presenter } from './Presenter.jsx'
import { AddSlideButton, SlideRail } from './SlideRail.jsx'
import { SlideView, sectionNumber } from './SlideView.jsx'

const PANELS = [{ id: 'slide', label: 'Slide' }, { id: 'legan', label: 'Ask Legan' }, { id: 'history', label: 'History' }]

export function DeckEditor({ params, query }) {
  const deck = useStore(s => s.decks.find(d => d.id === params.id))
  if (!deck) return <DeckMissing />
  if (deck.status === 'building') return <DeckBuilding deck={deck} />
  if (deck.status === 'failed') return <DeckFailed deck={deck} />
  if (!deck.slides.length) return <DeckEmpty deck={deck} />
  return <Editor key={deck.id} deck={deck} query={query} />
}

function useDeckContext(deck) {
  const betaProjects = useStore(s => s.betaProjects)
  const tasks = useStore(s => s.tasks)
  const templates = useStore(s => s.deckTemplates)
  return useMemo(() => {
    const state = { betaProjects, tasks }
    return { project: deckProject(deck, state), task: deckTask(deck, state), template: templates.find(t => t.id === deck.template) }
  }, [deck, betaProjects, tasks, templates])
}

// With `onRename` the deck name is a button that opens the rename dialog, as in Linear's document header.
function crumbsFor(deck, project, onRename) {
  const name = onRename
    ? <button type="button" className="dk-crumb-title dk-crumb-rename" title={deck.title} aria-label={`Rename ${deck.title}`} onClick={onRename}>{deck.title}</button>
    : <span className="dk-crumb-title" title={deck.title}>{deck.title}</span>
  return (
    <Crumbs items={[
      { label: 'Decks', to: '/beta/decks' },
      ...(project ? [{ label: project.name, to: '/beta/decks?project=' + encodeURIComponent(project.id) }] : []),
      { label: <span className="dk-crumb"><Icon name="dkDeck" />{name}</span> },
    ]} />
  )
}

/* ---------- editor ---------- */

function Editor({ deck, query }) {
  const { project, task, template } = useDeckContext(deck)
  const start = Math.min(deck.slides.length - 1, Math.max(0, (Number(query.slide) || 1) - 1))
  const [selected, setSelected] = useState(deck.slides[start]?.id)
  const [panel, setPanel] = useState(PANELS.some(p => p.id === query.panel) ? query.panel : 'slide')
  const [preview, setPreview] = useState(query.version ? Number(query.version) : null)
  const [scope, setScope] = useState(query.scope === 'deck' ? 'deck' : 'slide')
  const [pending, setPending] = useState(false)
  // ?ask= opens Ask Legan with a request already answered, so a task can link straight to a proposal.
  const [proposal, setProposal] = useState(() => query.ask
    ? proposeEdit(deck.slides, { scope: query.scope === 'deck' ? 'deck' : 'slide', slideId: deck.slides[start]?.id, prompt: query.ask })
    : null)
  const [presenting, setPresenting] = useState(query.present === '1')
  const [exporting, setExporting] = useState(query.export === '1')
  const [saving, setSaving] = useState(query.save === '1' && isDirty(deck))
  const [renaming, setRenaming] = useState(false)
  const more = usePopover()
  const timer = useRef(0)
  useEffect(() => () => clearTimeout(timer.current), [])

  const dirty = isDirty(deck)
  const version = preview != null ? deck.versions.find(v => v.n === preview) : null
  // A proposal stays on the canvas as a before and after. The rail keeps the slides you have until you accept.
  const shown = version ? version.slides : deck.slides
  const readOnly = !!version || !!proposal || pending
  const index = Math.max(0, shown.findIndex(s => s.id === selected))
  const slide = shown[index] || shown[0]

  const write = slides => setSlides(deck.id, slides)
  const editSlide = (id, changes) => write(deck.slides.map(s => s.id === id ? { ...s, ...changes } : s))
  const move = (from, to) => {
    const next = [...deck.slides]
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item)
    write(next)
  }
  const add = layout => {
    const created = makeSlide({ layout })
    const next = [...deck.slides]
    next.splice(index + 1, 0, created)
    write(next)
    setSelected(created.id)
  }
  const duplicate = id => {
    const i = deck.slides.findIndex(s => s.id === id)
    const [copy] = cloneSlides([deck.slides[i]])
    write([...deck.slides.slice(0, i + 1), copy, ...deck.slides.slice(i + 1)])
    setSelected(copy.id)
    toast(`Duplicated slide ${i + 1}`)
  }
  const remove = id => {
    if (deck.slides.length === 1) return
    const before = deck.slides
    const i = before.findIndex(s => s.id === id)
    write(before.filter(s => s.id !== id))
    setSelected(before[i + 1]?.id || before[i - 1]?.id)
    toast(`Deleted slide ${i + 1}`, { replaceKey: 'dk-delete', action: 'Undo', onAction: () => { write(before); setSelected(id) } })
  }
  const setLayout = (id, layout) => write(deck.slides.map(s => s.id === id ? changeLayout(s, layout) : s))

  const ask = (prompt, as = scope) => {
    setPending(true)
    const request = { scope: as, slideId: slide.id, prompt }
    timer.current = setTimeout(() => {
      setPending(false)
      setProposal(proposeEdit(getDeck(deck.id).slides, request))
    }, 700)
  }
  const accept = () => {
    const before = deck.slides
    write(proposal.slides)
    const n = saveVersion(deck.id, proposal.prompt, 'legan')
    setProposal(null)
    toast(`Applied Legan's edit as version ${n}`, { action: 'Undo', onAction: () => write(before) })
  }
  const reject = () => {
    const proposed = proposal.changes.length > 0
    setProposal(null)
    if (proposed) toast('Kept your slides')
  }
  const draftRest = () => { setScope('deck'); openPanel('legan'); ask(DRAFT_SUGGESTION, 'deck') }

  const restore = () => {
    const result = restoreVersion(deck.id, version.n)
    setPreview(null)
    if (!getDeck(deck.id).slides.some(s => s.id === selected)) setSelected(getDeck(deck.id).slides[0].id)
    toast(`Restored version ${version.n} as version ${result.next}`, { action: 'Undo', onAction: () => write(result.previous) })
  }
  const openPanel = id => { setPanel(id); if (id !== 'history') setPreview(null) }

  useHotkey('mod+s', () => { if (dirty && !readOnly) setSaving(true) }, { allowInInput: true })
  useHotkey('mod+enter', () => { if (proposal?.changes.length) accept() }, { allowInInput: true })

  const moreItems = [
    { id: 'rename', label: 'Rename deck', icon: 'pencil', onSelect: () => setRenaming(true) },
    { id: 'history', label: 'Version history', icon: 'clock', onSelect: () => openPanel('history') },
    { id: 'export', label: 'Export', icon: 'dkExport', disabled: readOnly, onSelect: () => setExporting(true) },
    { id: 'dup', label: 'Duplicate deck', icon: 'copy', onSelect: () => duplicateDeck(deck) },
    { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(location.href.split('#')[0] + '#/beta/deck/' + deck.id, 'Link copied') },
    ...(task ? [{ id: 'task', label: 'Open task', icon: 'issue', onSelect: () => navigate('/beta/task/' + task.id) }] : []),
    { separator: true },
    { id: 'del', label: 'Delete deck', icon: 'trash', danger: true, onSelect: () => { deleteDeck(deck); navigate('/beta/decks') } },
  ]

  const actions = (
    <>
      <span className="dk-save-state" aria-live="polite">
        {dirty
          ? <Text tone="muted" size="xs">Edited since version {deck.versions[0].n}</Text>
          : <><Icon name="check" /><Text tone="muted" size="xs">Version {deck.versions[0]?.n || 1} saved</Text></>}
      </span>
      <Button kind="ghost" size="sm" disabled={!dirty || readOnly} onClick={() => setSaving(true)} kbd="⌘S">Save version</Button>
      <IconButton icon="clock" label="Version history" className="dk-head-extra" pressed={panel === 'history'} onClick={() => openPanel(panel === 'history' ? 'slide' : 'history')} />
      <IconButton icon="dkExport" label="Export" className="dk-head-extra" onClick={() => setExporting(true)} disabled={readOnly} />
      <IconButton ref={more.ref} icon="more" label="More" aria-expanded={more.open} onClick={more.toggle} />
      {more.open && <Menu anchor={more.anchor} onClose={more.close} items={moreItems} width={216} align="end" />}
      <Button kind="primary" size="sm" icon="dkPresent" aria-label="Present" onClick={() => setPresenting(true)} disabled={readOnly}><span className="dk-present-label">Present</span></Button>
    </>
  )

  return (
    <Panel className="dk-editor" title={crumbsFor(deck, project, () => setRenaming(true))} actions={actions} bodyClassName="dk-editor-body">
      <SlideRail slides={shown} selected={slide.id} onSelect={setSelected} readOnly={readOnly}
        onMove={move} onAdd={add} onDuplicate={duplicate} onDelete={remove} onLayout={setLayout} />
      <div className="dk-stage">
        {version && (
          <Banner tone="pending" icon="clock" className="dk-stage-banner">
            Viewing version {version.n}, saved {formatWhen(version.at)}. Restore it to edit.
          </Banner>
        )}
        {proposal && proposal.changes.length > 0 ? (
          <Compare proposal={proposal} slides={deck.slides} focus={slide.id} onFocus={setSelected} />
        ) : (
          <div className="dk-canvas-wrap">
            <div className="dk-canvas">
              <SlideView slide={slide} number={index + 1} section={sectionNumber(shown, index)}
                label={`Slide ${index + 1} editor`} onChange={readOnly ? undefined : changes => editSlide(slide.id, changes)} />
            </div>
          </div>
        )}
        {deck.slides.length === 1 && !readOnly && (
          <div className="dk-start" role="group" aria-label="Next steps">
            <Text as="p" size="sm" tone="muted" className="dk-start-text">One slide so far. Add the next, or let Legan draft an outline after your cover.</Text>
            <div className="dk-start-actions">
              <AddSlideButton onAdd={add} kind="secondary" size="sm" label="Add a slide" />
              <Button kind="secondary" size="sm" icon="sparkle" onClick={draftRest}>Draft the rest with Legan</Button>
            </div>
          </div>
        )}
        {version ? (
          <div className="dk-stage-foot">
            <Button kind="secondary" onClick={() => setPreview(null)}>Back to current</Button>
            <Button kind="primary" onClick={restore}>Restore version {version.n}</Button>
          </div>
        ) : !proposal?.changes.length && (
          <div className="dk-notes">
            <label className="dk-notes-label" htmlFor="dk-notes"><Icon name="dkNotes" />Speaker notes</label>
            <Textarea id="dk-notes" bare autoSize rows={2} className="dk-notes-input" value={slide.notes || ''} readOnly={readOnly}
              placeholder="Add notes for the presenter" onChange={e => editSlide(slide.id, { notes: e.target.value })} />
          </div>
        )}
      </div>
      <aside className="dk-inspector" aria-label="Deck tools">
        <div className="dk-inspector-tabs">
          <Tabs tabs={PANELS} value={panel} onChange={openPanel} label="Deck tools" variant="compact" panelId="dk-inspector-panel" />
        </div>
        <div className="dk-inspector-body" id="dk-inspector-panel" role="tabpanel" aria-labelledby={'dk-inspector-panel-' + panel}>
          {panel === 'slide' && (
            <SlidePanel deck={deck} slide={slide} index={index} project={project} task={task} template={template}
              onLayout={readOnly ? () => {} : setLayout} onChange={changes => !readOnly && editSlide(slide.id, changes)} />
          )}
          {panel === 'legan' && (
            <LeganPanel index={index} slide={slide} count={deck.slides.length} scope={scope} onScope={setScope} pending={pending} proposal={proposal}
              onAsk={ask} onAccept={accept} onReject={reject} />
          )}
          {panel === 'history' && (
            <HistoryPanel deck={deck} dirty={dirty} preview={preview} onSave={() => setSaving(true)}
              onPreview={n => { setPreview(n); setProposal(null) }} />
          )}
        </div>
      </aside>
      {presenting && <Presenter slides={deck.slides} start={index} showNotes={query.notes === '1'} onClose={() => setPresenting(false)} />}
      {exporting && <ExportDialog deck={deck} current={index} onClose={() => setExporting(false)} />}
      {saving && <SaveVersionDialog deck={deck} onClose={() => setSaving(false)} />}
      {renaming && <RenameDialog deck={deck} onClose={() => setRenaming(false)} />}
    </Panel>
  )
}

function Compare({ proposal, slides, focus, onFocus }) {
  const list = proposal.scope === 'deck' ? proposal.changes : proposal.changes.filter(c => c.after.id === focus).concat(proposal.changes).slice(0, 1)
  return (
    <div className={'dk-compare' + (list.length === 1 ? ' single' : '')} aria-label="Before and after">
      {list.map(c => (
        <section key={c.after.id} className="dk-compare-pair" aria-label={`Slide ${c.index + 1}`} onClick={() => onFocus(c.after.id)}>
          <div className="dk-compare-side">
            <Text size="xs" tone="muted" weight="medium" className="dk-compare-h">Before</Text>
            {c.before
              ? <SlideView slide={c.before} number={c.index + 1} section={sectionNumber(slides, c.index)} label={`Slide ${c.index + 1} before`} />
              : <div className="dk-compare-new" role="img" aria-label={`Slide ${c.index + 1} before: no slide yet`}><Text size="xs" tone="muted">New slide</Text></div>}
          </div>
          <div className="dk-compare-side after">
            <Text size="xs" weight="medium" className="dk-compare-h"><LeganLogo size={12} color="var(--accent)" />After</Text>
            <SlideView slide={c.after} number={c.index + 1} section={sectionNumber(proposal.slides, c.index)} label={`Slide ${c.index + 1} after`} />
          </div>
        </section>
      ))}
    </div>
  )
}

function SaveVersionDialog({ deck, onClose }) {
  const [note, setNote] = useState('')
  return (
    <FormDialog title="Save version" submitLabel="Save version" onClose={onClose} width={440}
      onSubmit={() => { const n = saveVersion(deck.id, note.trim() || 'Saved by you'); toast(`Saved version ${n}`); onClose() }}>
      <Field label="What changed" description="Shown in version history.">
        <Input autoFocus value={note} placeholder="For example, tightened the executive summary" onChange={e => setNote(e.target.value)} />
      </Field>
    </FormDialog>
  )
}

function RenameDialog({ deck, onClose }) {
  const [title, setTitle] = useState(deck.title)
  return (
    <FormDialog title="Rename deck" submitLabel="Save" onClose={onClose} width={440} disabled={!title.trim() || title.trim() === deck.title}
      onSubmit={() => { writeDeck(deck.id, { title: title.trim(), autoTitle: false }); onClose() }}>
      <Field label="Deck name">
        <Input autoFocus value={title} onChange={e => setTitle(e.target.value)} />
      </Field>
    </FormDialog>
  )
}

export function duplicateDeck(deck) {
  const id = deck.id + '-copy-' + Date.now().toString(36)
  const slides = cloneSlides(deck.slides)
  const me = getState().session.me
  const copy = {
    ...deck, id, title: deck.title + ' (copy)', autoTitle: false, slides, updatedAt: deck.updatedAt, updatedBy: me,
    versions: [{ n: 1, at: deck.updatedAt, by: me, note: 'Duplicated from ' + deck.title, slides }],
  }
  update(s => ({ decks: [copy, ...s.decks] }))
  toast('Deck duplicated', { action: 'Open', onAction: () => navigate('/beta/deck/' + id) })
}

export function deleteDeck(deck) {
  const at = getState().decks.findIndex(d => d.id === deck.id)
  update(s => ({ decks: s.decks.filter(d => d.id !== deck.id) }))
  toast(`Deleted ${deck.title}`, {
    replaceKey: 'dk-deck-delete', action: 'Undo',
    onAction: () => update(s => ({ decks: [...s.decks.slice(0, at), deck, ...s.decks.slice(at)] })),
  })
}

/* ---------- loading, error and missing ---------- */

function StatePanel({ deck, loading, children }) {
  const { project } = useDeckContext(deck)
  return (
    <Panel className="dk-editor" title={crumbsFor(deck, project)} bodyClassName="dk-editor-body">
      {loading && <nav className="dk-rail" aria-label="Slides">
        <div className="dk-rail-list" aria-hidden="true">
          {[0, 1, 2, 3, 4].map(i => <div key={i} className="dk-thumb"><span className="dk-thumb-no">{i + 1}</span><Skeleton shape="rect" className="dk-thumb-skeleton" /></div>)}
        </div>
      </nav>}
      <div className="dk-stage dk-stage-state">{children}</div>
    </Panel>
  )
}

function DeckBuilding({ deck }) {
  const step = deck.build?.step || 0
  return (
    <StatePanel deck={deck} loading>
      <div className="dk-build" role="status" aria-label="Building deck">
        <div className="dk-build-head">
          <LeganLogo size={20} color="var(--accent)" />
          <div>
            <Text as="h2" tone="heading" weight="semibold" size="md">Legan is building this deck</Text>
            <Text as="p" tone="muted" size="xs">Running on your local worker. You can leave this page.</Text>
          </div>
        </div>
        <blockquote className="dk-build-prompt">{deck.build?.prompt}</blockquote>
        <ol className="dk-build-steps">
          {BUILD_STEPS.map((label, i) => (
            <li key={label} data-state={i < step ? 'done' : i === step ? 'active' : 'pending'}>
              {i < step ? <Icon name="checkCircle" /> : i === step ? <Spinner size="sm" label="In progress" /> : <span className="dk-build-dot" />}
              <Text tone={i <= step ? 'heading' : 'muted'}>{label}</Text>
            </li>
          ))}
        </ol>
        <div className="dk-build-actions">
          <Button kind="secondary" onClick={() => stopBuild(deck.id)}>Stop</Button>
        </div>
      </div>
    </StatePanel>
  )
}

function DeckFailed({ deck }) {
  const templates = useStore(s => s.deckTemplates)
  const startBlank = () => {
    const tpl = templates.find(t => t.id === deck.template) || templates[0]
    const slides = tpl.slides.map((s, i) => makeSlide(i === 0 ? { ...s, title: deck.title } : s))
    writeDeck(deck.id, {
      status: 'ready', slides, build: undefined,
      versions: [{ n: 1, at: deck.updatedAt, by: getState().session.me, note: `Started from ${tpl.name}`, slides }],
    })
  }
  return (
    <StatePanel deck={deck}>
      <EmptyState icon="alertCircle" title="Legan could not build this deck" text={deck.build?.error}>
        <Button kind="secondary" onClick={startBlank}>Start from the template</Button>
        <Button kind="primary" onClick={() => retryBuild(deck.id)}>Try again</Button>
      </EmptyState>
    </StatePanel>
  )
}

// A ready deck with no slides, such as one whose last slide was removed outside the editor.
function DeckEmpty({ deck }) {
  const start = () => setSlides(deck.id, [makeSlide({ layout: 'title', title: deck.autoTitle ? '' : deck.title })])
  return (
    <StatePanel deck={deck}>
      <EmptyState icon="dkDeck" title="This deck has no slides" text="Start with a cover slide, then add the rest or ask Legan to draft them.">
        <Button kind="primary" onClick={start}>Add a cover slide</Button>
      </EmptyState>
    </StatePanel>
  )
}

function DeckMissing() {
  return (
    <Panel title={<Crumbs items={[{ label: 'Decks', to: '/beta/decks' }, { label: 'Not found' }]} />}>
      <EmptyState icon="dkDeck" title="Deck not found" text="It may have been deleted, or the link is wrong.">
        <Button kind="primary" onClick={() => navigate('/beta/decks')}>Back to decks</Button>
      </EmptyState>
    </Panel>
  )
}
