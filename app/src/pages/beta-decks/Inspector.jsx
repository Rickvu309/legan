import { useState } from 'react'
import { Avatar, Button, Composer, Icon, IconButton, Input, PropertyList, PropertyRow, PropertySection, SegmentedControl, Spinner, Text, usePerson } from '../../design-system'
import { LAYOUTS, formatWhen, layoutLabel, suggestionsFor } from './deckModel.js'

/* ---------- Slide: layout, chart data, deck properties ---------- */

export function SlidePanel({ deck, slide, index, project, task, template, onLayout, onChange }) {
  return (
    <PropertyList className="dk-props">
      <PropertySection title="Layout">
        <div className="dk-layouts" role="radiogroup" aria-label="Layout">
          {LAYOUTS.map(l => (
            <button key={l.id} type="button" role="radio" aria-checked={slide.layout === l.id} className="dk-layout"
              onClick={() => onLayout(slide.id, l.id)} title={l.hint}>
              <Icon name={l.icon} size={18} />
              <span>{l.label}</span>
            </button>
          ))}
        </div>
      </PropertySection>
      {slide.layout === 'chart' && <ChartData chart={slide.chart} onChange={chart => onChange({ chart })} />}
      <PropertySection title="Slide">
        <PropertyRow icon={LAYOUTS.find(l => l.id === slide.layout)?.icon} label="Slide">{`Slide ${index + 1} of ${deck.slides.length}, ${layoutLabel(slide.layout)}`}</PropertyRow>
        <PropertyRow icon="docLink" label="Source" placeholder="No source footnote">{slide.source ? 'Has a source footnote' : null}</PropertyRow>
      </PropertySection>
      <PropertySection title="Deck">
        {project && <PropertyRow icon="projects" label="Project"><a className="dk-prop-link" href={'#/beta/project/' + project.id}>{project.name}</a></PropertyRow>}
        {task && <PropertyRow icon="issue" label="Task"><a className="dk-prop-link" href={'#/beta/task/' + task.id}><span className="dk-task-id">{task.id}</span>{task.title}</a></PropertyRow>}
        <PropertyRow icon="dkDeck" label="Template">{template?.name || 'Custom'}</PropertyRow>
        <PropertyRow icon="clock" label="Edited">{formatWhen(deck.updatedAt)}</PropertyRow>
      </PropertySection>
    </PropertyList>
  )
}

function ChartData({ chart, onChange }) {
  const set = (i, changes) => onChange({ ...chart, series: chart.series.map((p, j) => j === i ? { ...p, ...changes } : p) })
  return (
    <PropertySection title="Chart data" action={
      <IconButton icon="plus" size="sm" label="Add bar" disabled={chart.series.length >= 8}
        onClick={() => onChange({ ...chart, series: [...chart.series, { label: 'New', value: chart.series.at(-1)?.value || 10 }] })} />
    }>
      <div className="dk-chartdata">
        <Input size="sm" value={chart.label} aria-label="Chart label" onChange={e => onChange({ ...chart, label: e.target.value })} />
        {chart.series.map((p, i) => (
          <div key={i} className="dk-chartdata-row">
            <Input size="sm" value={p.label} aria-label={`Bar ${i + 1} label`} onChange={e => set(i, { label: e.target.value })} />
            <Input size="sm" inputMode="decimal" value={String(p.value)} aria-label={`Bar ${i + 1} value`}
              onChange={e => set(i, { value: Number(e.target.value.replace(',', '.')) || 0 })} />
            <IconButton icon="close" size="sm" label={`Remove bar ${i + 1}`} disabled={chart.series.length <= 1}
              onClick={() => onChange({ ...chart, series: chart.series.filter((_, j) => j !== i) })} />
          </div>
        ))}
      </div>
    </PropertySection>
  )
}

/* ---------- Ask Legan ---------- */

export function LeganPanel({ index, slide, count, scope, onScope, pending, proposal, onAsk, onAccept, onReject }) {
  const [prompt, setPrompt] = useState('')
  const ask = text => { if (text.trim()) { onAsk(text.trim()); setPrompt('') } }
  const suggestions = suggestionsFor(scope, slide, count)
  if (proposal) {
    const n = proposal.changes.length
    const added = proposal.changes.filter(c => !c.before).length
    const summary = !n ? 'Nothing to change'
      : added === n ? `Legan drafted ${n} new ${n === 1 ? 'slide' : 'slides'}`
        : `Legan proposes changes to ${n} ${n === 1 ? 'slide' : 'slides'}`
    const detail = !n
      ? `Legan found nothing to change ${proposal.scope === 'deck' ? 'in the deck' : `on slide ${index + 1}`} for this request. Try a suggestion, or say what to change.`
      : added === n ? 'Review them on the canvas. Accepting adds them and saves a new version.'
        : 'Compare them on the canvas. Accepting saves a new version.'
    return (
      <div className="dk-legan">
        <div className="dk-legan-request">
          <Avatar id="legan" size={16} />
          <Text tone="muted" size="xs">{proposal.scope === 'deck' ? 'Whole deck' : `Slide ${index + 1}`}</Text>
        </div>
        <Text as="p" tone="heading" className="dk-legan-prompt">{proposal.prompt}</Text>
        <div className="dk-legan-result" role="status">
          <Text as="p" tone="heading" weight="medium">{summary}</Text>
          <Text as="p" tone="muted" size="xs">{detail}</Text>
          {n > 0 && (
            <ul className="dk-legan-changes">
              {proposal.changes.map(c => <li key={c.after.id}><span>Slide {c.index + 1}</span>{changedFields(c)}</li>)}
            </ul>
          )}
        </div>
        <div className="dk-legan-actions">
          <Button kind="ghost" onClick={onReject}>{n ? 'Reject' : 'Close'}</Button>
          {n > 0 && <Button kind="primary" onClick={onAccept}>Accept</Button>}
        </div>
      </div>
    )
  }
  return (
    <div className="dk-legan">
      <SegmentedControl label="Edit scope" value={scope} onChange={onScope}
        options={[{ id: 'slide', label: `Slide ${index + 1}` }, { id: 'deck', label: 'Whole deck' }]} />
      {pending ? (
        <div className="dk-legan-pending" role="status">
          <Spinner size="sm" label="Working" />
          <Text tone="muted">{scope === 'deck' ? 'Legan is editing the deck…' : `Legan is editing slide ${index + 1}…`}</Text>
        </div>
      ) : (
        <>
          <div className="dk-legan-suggest" role="group" aria-label="Suggestions">
            {suggestions.map(s => <Button key={s} kind="secondary" size="sm" onClick={() => ask(s)}>{s}</Button>)}
          </div>
          <Composer variant="comment" value={prompt} onChange={setPrompt} onSubmit={ask} submitLabel="Ask Legan"
            placeholder={scope === 'deck' ? 'Ask Legan to edit the whole deck' : 'Ask Legan to edit this slide'} rows={3} />
          <Text as="p" tone="muted" size="xs" className="dk-legan-hint">Legan shows a before and after. Nothing changes until you accept.</Text>
        </>
      )}
    </div>
  )
}

function changedFields({ before, after }) {
  if (!before) return `New ${layoutLabel(after.layout).toLowerCase()} slide`
  const fields = []
  if (before.layout !== after.layout) fields.push(`layout to ${layoutLabel(after.layout).toLowerCase()}`)
  if (before.title !== after.title) fields.push('title')
  if (before.body !== after.body || JSON.stringify(before.columns) !== JSON.stringify(after.columns)) fields.push('text')
  if (before.source !== after.source) fields.push('source')
  if (JSON.stringify(before.chart) !== JSON.stringify(after.chart) && before.layout === after.layout) fields.push('chart')
  const text = fields.join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/* ---------- Version history ---------- */

export function HistoryPanel({ deck, dirty, preview, onPreview, onSave }) {
  return (
    <div className="dk-history">
      <div className="dk-history-head">
        <Text tone="muted" size="xs">{deck.versions.length} {deck.versions.length === 1 ? 'version' : 'versions'}</Text>
        <Button kind="secondary" size="sm" onClick={onSave} disabled={!dirty}>Save version</Button>
      </div>
      <div className="dk-versions" role="listbox" aria-label="Versions">
        {dirty && (
          <button type="button" role="option" aria-selected={preview == null} className="dk-version" onClick={() => onPreview(null)}>
            <span className="dk-version-dot current" aria-hidden="true" />
            <span className="dk-version-main">
              <Text tone="heading" weight="medium">Current draft</Text>
              <Text tone="muted" size="xs" as="span" className="dk-version-meta">Edited {formatWhen(deck.updatedAt)}, not saved as a version</Text>
            </span>
          </button>
        )}
        {deck.versions.map((v, i) => (
          <Version key={v.n} version={v} latest={i === 0 && !dirty} selected={preview === v.n || (preview == null && i === 0 && !dirty)}
            onClick={() => onPreview(i === 0 && !dirty ? null : v.n)} />
        ))}
      </div>
    </div>
  )
}

function Version({ version, latest, selected, onClick }) {
  const person = usePerson(version.by)
  return (
    <button type="button" role="option" aria-selected={selected} className="dk-version" onClick={onClick}>
      <span className={'dk-version-dot' + (latest ? ' current' : '')} aria-hidden="true" />
      <span className="dk-version-main">
        <span className="dk-version-title">
          <Text tone="heading" weight="medium">Version {version.n}</Text>
          {latest && <span className="dk-version-badge">Current</span>}
        </span>
        <Text as="span" size="sm" className="dk-version-note">{version.note}</Text>
        <span className="dk-version-meta">
          <Avatar id={version.by} size={14} />
          <Text tone="muted" size="xs">{person?.name || 'Legan'}, {formatWhen(version.at)}</Text>
        </span>
      </span>
    </button>
  )
}
