import { useEffect, useRef, useState } from 'react'
import type { SpecKind, WorkAttempt } from '../../../../../shared/index.ts'
import { Button, Field, SegmentedControl, Spinner, Textarea } from '../../../design-system/index.ts'
import { Criteria } from '../kit/Criteria.tsx'
import { RecordBody } from '../kit/RecordPage.tsx'
import { markOf } from '../kit/spec.ts'
import type { SpecChange } from './draft.ts'
import { reviewApi } from './reviewApi.ts'
import { useSpecs } from './useReview.ts'

type Choice = { kind: SpecKind; id: string; revision: number; key: string }

export function useChoices(attempt: WorkAttempt): Choice[] {
  const { requirements, blueprints } = useSpecs()
  const { blueprint, requirements: pins } = attempt.pins
  return [
    ...pins.map(pin => ({ kind: 'requirement' as const, id: pin.id, revision: pin.revision, key: requirements.find(item => item.id === pin.id)?.key ?? 'Requirement' })),
    { kind: 'blueprint', id: blueprint.id, revision: blueprint.revision, key: blueprints.find(item => item.id === blueprint.id)?.key ?? 'Blueprint' },
  ]
}

type Loaded = { id: string; mark: string; start: SpecChange } | { id: string; failed: true }

export function SpecChangeEditor({ attempt, change, onKeep, onClose }: { attempt: WorkAttempt; change: SpecChange | null; onKeep: (change: SpecChange) => void; onClose: () => void }) {
  const choices = useChoices(attempt)
  const [picked, setPicked] = useState(change?.of ?? choices[0]?.id ?? '')
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [tries, setTries] = useState(0)
  const [edits, setEdits] = useState<Record<string, SpecChange>>(change ? { [change.of]: change } : {})
  const [asked, setAsked] = useState(false)
  const why = useRef<HTMLTextAreaElement>(null)
  const choice = choices.find(item => item.id === picked) ?? choices[0]
  const { kind, id, revision } = choice ?? { kind: 'requirement' as const, id: '', revision: 0 }

  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    reviewApi().revision(id, revision, { signal: controller.signal }).then(
      ({ title, body, criteria }) => setLoaded({ id, mark: markOf({ title, body, criteria }), start: { kind, of: id, title, body, criteria, why: '' } }),
      () => { if (!controller.signal.aborted) setLoaded({ id, failed: true }) },
    )
    return () => controller.abort()
  }, [kind, id, revision, tries])

  const ready = loaded?.id === id && !('failed' in loaded) ? loaded : null
  const draft = edits[id] ?? ready?.start
  const same = !!draft && !!ready && markOf({ title: draft.title, body: draft.body, criteria: draft.criteria }) === ready.mark
  const edit = (next: Partial<SpecChange>) => draft && setEdits(known => ({ ...known, [id]: { ...draft, ...next } }))
  const keep = () => {
    if (!draft) return
    setAsked(true)
    if (!draft.why.trim()) return why.current?.focus()
    if (draft.title.trim() && !same) onKeep(draft)
  }
  return (
    <section className="fac-rv-spec" aria-label={`Change ${choice?.key ?? ''}`} onKeyDown={event => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
      if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
      event.preventDefault()
      event.stopPropagation()
      keep()
    }}>
      <header className="fac-rv-spec-head"><h2 className="type-section">Change {choice?.key}</h2><div className="fac-rv-acts"><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!draft} onClick={keep}>Add to the review</Button></div></header>
      <p className="fac-rv-spec-note">{choice?.key} revision {revision} stays as it is until you accept this change.</p>
      {choices.length > 1 && (
        <SegmentedControl variant="inset" label="What to change" value={id} onChange={setPicked} options={choices.map(item => ({ id: item.id, label: `${item.key}, ${item.kind === 'requirement' ? 'what it does' : 'how it’s built'}` }))} />
      )}
      {loaded?.id === id && 'failed' in loaded && !draft && <p className="fac-rv-none" role="alert">{choice?.key} revision {revision} didn’t load. <Button size="sm" onClick={() => setTries(n => n + 1)}>Try again</Button></p>}
      {!draft && loaded?.id !== id && <Spinner delayed label={`Loading ${choice?.key ?? 'the text'}`} />}
      {draft && (
        <div key={id} className="fac-rv-spec-fields">
          <Field label="Why" required error={asked && !draft.why.trim() ? 'Say why, so you can judge it later.' : asked && same ? `Change the text of ${choice?.key} below first.` : undefined}>
            <Textarea ref={why} bordered autoSize rows={1} maxLength={5000} value={draft.why} onChange={event => edit({ why: event.target.value })} />
          </Field>
          <div className="fac-rv-spec-text">
            <Textarea bare autoSize rows={1} maxLength={300} className="fac-rv-spec-title type-title" aria-label="Title" value={draft.title} onChange={event => edit({ title: event.target.value.replaceAll('\n', ' ') })} />
            <RecordBody id={id} value={draft.body} placeholder="What should it say?" onChange={body => edit({ body })} />
            {kind === 'requirement' && <Criteria value={draft.criteria} onChange={criteria => edit({ criteria })} />}
          </div>
        </div>
      )}
    </section>
  )
}
