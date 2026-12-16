import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Banner, Button, copyWithToast, Crumbs, EmptyState, Field, FormDialog, Icon, IconButton, Input, LeganLogo, Menu, Panel,
  Skeleton, Spinner, Tabs, Text, Textarea, toast, useHotkey, usePopover,
} from '../../design-system'
import { navigate } from '../../lib/router.js'
import { getState, update, useStore } from '../../lib/store.js'
import {
  BUILD_STEPS, changeLayout, cloneSlides, deckProject, deckTask, formatWhen, getDeck, isDirty, makeSlide, proposeEdit,
  restoreVersion, retryBuild, saveVersion, setSlides, stopBuild, writeDeck,
} from './deckModel.js'
import { ExportDialog } from './ExportDialog.jsx'
import { HistoryPanel, LeganPanel, SlidePanel } from './Inspector.jsx'
import { Presenter } from './Presenter.jsx'
import { SlideRail } from './SlideRail.jsx'
import { SlideView, sectionNumber } from './SlideView.jsx'

const PANELS = [{ id: 'slide', label: 'Slide' }, { id: 'legan', label: 'Ask Legan' }, { id: 'history', label: 'History' }]

export function DeckEditor({ params, query }) {
  const deck = useStore(s => s.decks.find(d => d.id === params.id))
  if (!deck) return <DeckMissing />
  if (deck.status === 'building') return <DeckBuilding deck={deck} />
  if (deck.status === 'failed') return <DeckFailed deck={deck} />
  return <Editor key={deck.id} deck={deck} query={query} />
}

function useDeckContext(deck) {
  const betaProjects = useStore(s => s.betaProjects)
  const betaTasks = useStore(s => s.betaTasks)
  const templates = useStore(s => s.deckTemplates)
  return useMemo(() => {
    const state = { betaProjects, betaTasks }
    return { project: deckProject(deck, state), task: deckTask(deck, state), template: templates.find(t => t.id === deck.template) }
  }, [deck, betaProjects, betaTasks, templates])
}

function crumbsFor(deck, project) {
  return (
    <Crumbs items={[
      { label: 'Decks', to: '/beta/decks' },
      ...(project ? [{ label: project.name, to: '/beta/decks?project=' + encodeURIComponent(project.id) }] : []),
      { label: <span className="bd-crumb"><Icon name="bdDeck" /><span className="bd-crumb-title" title={deck.title}>{deck.title}</span></span> },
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
    toast(`Deleted slide ${i + 1}`, { replaceKey: 'bd-delete', action: 'Undo', onAction: () => { write(before); setSelected(id) } })
  }
  const setLayout = (id, layout) => write(deck.slides.map(s => s.id === id ? changeLayout(s, layout) : s))

  const ask = prompt => {
    setPending(true)
    const request = { scope, slideId: slide.id, prompt }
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
  const reject = () => { setProposal(null); toast('Kept your slides') }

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
    { id: 'dup', label: 'Duplicate deck', icon: 'copy', onSelect: () => duplicateDeck(deck) },
    { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(location.href.split('#')[0] + '#/beta/deck/' + deck.id, 'Link copied') },
    ...(task ? [{ id: 'task', label: 'Open task', icon: 'issue', onSelect: () => navigate('/beta/task/' + task.id) }] : []),
    { separator: true },
    { id: 'del', label: 'Delete deck', icon: 'trash', danger: true, onSelect: () => { deleteDeck(deck); navigate('/beta/decks') } },
  ]

  const actions = (
    <>
      <span className="bd-save-state" aria-live="polite">
        {dirty
          ? <Text tone="muted" size="xs">Edited since version {deck.versions[0].n}</Text>
          : <><Icon name="check" /><Text tone="muted" size="xs">Version {deck.versions[0]?.n || 1} saved</Text></>}
      </span>
      <Button kind="ghost" size="sm" disabled={!dirty || readOnly} onClick={() => setSaving(true)} kbd="⌘S">Save version</Button>
      <IconButton icon="clock" label="Version history" pressed={panel === 'history'} onClick={() => openPanel(panel === 'history' ? 'slide' : 'history')} />
      <IconButton icon="bdExport" label="Export" onClick={() => setExporting(true)} disabled={readOnly} />
      <IconButton ref={more.ref} icon="more" label="More" aria-expanded={more.open} onClick={more.toggle} />
      {more.open && <Menu anchor={more.anchor} onClose={more.close} items={moreItems} width={216} align="end" />}
      <Button kind="primary" size="sm" icon="bdPresent" onClick={() => setPresenting(true)} disabled={readOnly}>Present</Button>
    </>
  )

  return (
    <Panel className="bd-editor" title={crumbsFor(deck, project)} actions={actions} bodyClassName="bd-editor-body">
      <SlideRail slides={shown} selected={slide.id} onSelect={setSelected} readOnly={readOnly}
        onMove={move} onAdd={add} onDuplicate={duplicate} onDelete={remove} onLayout={setLayout} />
      <div className="bd-stage">
        {version && (
          <Banner tone="pending" icon="clock" className="bd-stage-banner">
            Viewing version {version.n}, saved {formatWhen(version.at)}. Restore it to edit.
          </Banner>
        )}
        {proposal && proposal.changes.length > 0 ? (
          <Compare proposal={proposal} slides={deck.slides} focus={slide.id} onFocus={setSelected} />
        ) : (
          <div className="bd-canvas-wrap">
            <div className="bd-canvas">
              <SlideView slide={slide} number={index + 1} section={sectionNumber(shown, index)}
                label={`Slide ${index + 1} editor`} onChange={readOnly ? undefined : changes => editSlide(slide.id, changes)} />
            </div>
          </div>
        )}
        {version ? (
          <div className="bd-stage-foot">
            <Button kind="secondary" onClick={() => setPreview(null)}>Back to current</Button>
            <Button kind="primary" onClick={restore}>Restore version {version.n}</Button>
          </div>
        ) : !proposal && (
          <div className="bd-notes">
            <label className="bd-notes-label" htmlFor="bd-notes"><Icon name="bdNotes" />Speaker notes</label>
            <Textarea id="bd-notes" bare autoSize rows={2} className="bd-notes-input" value={slide.notes || ''} readOnly={readOnly}
              placeholder="Add notes for the presenter" onChange={e => editSlide(slide.id, { notes: e.target.value })} />
          </div>
        )}
      </div>
      <aside className="bd-inspector" aria-label="Deck tools">
        <div className="bd-inspector-tabs">
          <Tabs tabs={PANELS} value={panel} onChange={openPanel} label="Deck tools" variant="compact" panelId="bd-inspector-panel" />
        </div>
        <div className="bd-inspector-body" id="bd-inspector-panel" role="tabpanel" aria-labelledby={'bd-inspector-panel-' + panel}>
          {panel === 'slide' && (
            <SlidePanel deck={deck} slide={slide} index={index} project={project} task={task} template={template}
              onLayout={readOnly ? () => {} : setLayout} onChange={changes => !readOnly && editSlide(slide.id, changes)} />
          )}
          {panel === 'legan' && (
            <LeganPanel index={index} scope={scope} onScope={setScope} pending={pending} proposal={proposal}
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
    <div className={'bd-compare' + (list.length === 1 ? ' single' : '')} aria-label="Before and after">
      {list.map(c => (
        <section key={c.after.id} className="bd-compare-pair" aria-label={`Slide ${c.index + 1}`} onClick={() => onFocus(c.after.id)}>
          <div className="bd-compare-side">
            <Text size="xs" tone="muted" weight="medium" className="bd-compare-h">Before</Text>
            <SlideView slide={c.before} number={c.index + 1} section={sectionNumber(slides, c.index)} label={`Slide ${c.index + 1} before`} />
          </div>
          <div className="bd-compare-side after">
            <Text size="xs" weight="medium" className="bd-compare-h"><LeganLogo size={12} color="var(--accent)" />After</Text>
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
      onSubmit={() => { writeDeck(deck.id, { title: title.trim() }); onClose() }}>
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
    ...deck, id, title: deck.title + ' (copy)', slides, updatedAt: deck.updatedAt, updatedBy: me,
    versions: [{ n: 1, at: deck.updatedAt, by: me, note: 'Duplicated from ' + deck.title, slides }],
  }
  update(s => ({ decks: [copy, ...s.decks] }))
  toast('Deck duplicated', { action: 'Open', onAction: () => navigate('/beta/deck/' + id) })
}

export function deleteDeck(deck) {
  const at = getState().decks.findIndex(d => d.id === deck.id)
  update(s => ({ decks: s.decks.filter(d => d.id !== deck.id) }))
  toast(`Deleted ${deck.title}`, {
    replaceKey: 'bd-deck-delete', action: 'Undo',
    onAction: () => update(s => ({ decks: [...s.decks.slice(0, at), deck, ...s.decks.slice(at)] })),
  })
}

/* ---------- loading, error and missing ---------- */

function StatePanel({ deck, loading, children }) {
  const { project } = useDeckContext(deck)
  return (
    <Panel className="bd-editor" title={crumbsFor(deck, project)} bodyClassName="bd-editor-body">
      {loading && <nav className="bd-rail" aria-label="Slides">
        <div className="bd-rail-list" aria-hidden="true">
          {[0, 1, 2, 3, 4].map(i => <div key={i} className="bd-thumb"><span className="bd-thumb-no">{i + 1}</span><Skeleton shape="rect" className="bd-thumb-skeleton" /></div>)}
        </div>
      </nav>}
      <div className="bd-stage bd-stage-state">{children}</div>
    </Panel>
  )
}

function DeckBuilding({ deck }) {
  const step = deck.build?.step || 0
  return (
    <StatePanel deck={deck} loading>
      <div className="bd-build" role="status" aria-label="Building deck">
        <div className="bd-build-head">
          <LeganLogo size={20} color="var(--accent)" />
          <div>
            <Text as="h2" tone="heading" weight="semibold" size="md">Legan is building this deck</Text>
            <Text as="p" tone="muted" size="xs">Running on your local worker. You can leave this page.</Text>
          </div>
        </div>
        <blockquote className="bd-build-prompt">{deck.build?.prompt}</blockquote>
        <ol className="bd-build-steps">
          {BUILD_STEPS.map((label, i) => (
            <li key={label} data-state={i < step ? 'done' : i === step ? 'active' : 'pending'}>
              {i < step ? <Icon name="checkCircle" /> : i === step ? <Spinner size="sm" label="In progress" /> : <span className="bd-build-dot" />}
              <Text tone={i <= step ? 'heading' : 'muted'}>{label}</Text>
            </li>
          ))}
        </ol>
        <div className="bd-build-actions">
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

function DeckMissing() {
  return (
    <Panel title={<Crumbs items={[{ label: 'Decks', to: '/beta/decks' }, { label: 'Not found' }]} />}>
      <EmptyState icon="bdDeck" title="Deck not found" text="It may have been deleted, or the link is wrong.">
        <Button kind="primary" onClick={() => navigate('/beta/decks')}>Back to decks</Button>
      </EmptyState>
    </Panel>
  )
}
