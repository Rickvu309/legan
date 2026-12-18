import { useLayoutEffect, useRef, useState } from 'react'
import { Button, Callout, Spinner, toast } from '../../../design-system'
import { available } from '../../../lib/available.js'
import { flushDocument } from '../../../lib/remote/index.js'
import { useStore } from '../../../lib/store.js'
import { ChangeSteps, HistoryView, restoreLocalBody, scrollToChange } from './DocHistory.jsx'
import { DeckReading } from './DeckReading.jsx'
import { restoreVersion } from './deckModel.js'
import { changeCount } from './runChanges.js'
import { markReviewed, useRunChanges } from './runReview.js'
import { restoreServerVersion } from './serverVersions.js'
import { refusalText } from './versionHistory.js'
import './RunReview.css'

const LABEL = 'Review changes'
const NONE = []

async function restoreBefore(doc, changes, me) {
  const n = changes.span.before.n
  if (!available('localDocuments')) {
    await flushDocument(doc.id)
    await restoreServerVersion(doc.id, n)
    return
  }
  if (changes.kind === 'deck') {
    if (!restoreVersion(doc.id, n)) throw new Error(`Version ${n} isn’t saved on this device.`)
    return
  }
  restoreLocalBody(doc, changes.beforeContent, me)
}

function DeckChanges({ doc, entries, lead, state, actions }) {
  const pane = useRef(null)
  const [at, setAt] = useState(0)
  const total = entries ? changeCount(entries) : 0
  useLayoutEffect(() => {
    setAt(0)
    if (entries) scrollToChange(pane.current, 0, true)
  }, [entries])
  const go = i => {
    setAt(i)
    scrollToChange(pane.current, i)
  }
  return (
    <div className="ws-vh-main">
      <div className="ws-vh-doc" ref={pane} tabIndex={-1}>
        <h1 className="ws-vh-title type-title">{doc.title}</h1>
        {lead}
        {state ?? <DeckReading slides={[]} review={entries} active={at} />}
      </div>
      <div className="ws-vh-bar" role="toolbar" aria-label={LABEL}>
        <ChangeSteps total={total} at={at} onGo={go} />
        {actions}
      </div>
    </div>
  )
}

export function RunReview({ doc, n = null, readOnly, onClose }) {
  const changes = useRunChanges(doc, n)
  const me = useStore(s => s.session.me)
  const pane = useRef(null)
  const root = useRef(null)
  const [restoring, setRestoring] = useState(false)
  const { span, entries, failed } = changes
  useLayoutEffect(() => { root.current?.querySelector('.ws-vh-doc')?.focus({ preventScroll: true }) }, [])

  const done = () => {
    if (span) markReviewed(doc.id, span.after.n)
    onClose()
  }
  const restore = async () => {
    setRestoring(true)
    try {
      await restoreBefore(doc, changes, me)
      markReviewed(doc.id, span.after.n)
      toast(`Restored version ${span.before.n}`)
      onClose()
    } catch (error) {
      toast(refusalText(error, 'restore'), { tone: 'error' })
      setRestoring(false)
    }
  }
  const canRestore = !readOnly && !!span?.current && !!span.before
  const lead = span?.before && <p className="ws-review-lead">What Legan changed since version {span.before.n}</p>
  const state = !span || changes.created ? <p className="ws-review-empty">There are no changes to review.</p>
    : failed ? <Callout tone="error" title="Couldn’t load the changes">{refusalText(failed.error, 'load them')} <Button kind="secondary" size="sm" onClick={failed.retry}>Try again</Button></Callout>
      : !entries ? <Spinner size="sm" delayed label="Loading the changes" /> : null
  const actions = (
    <>
      <i />
      {canRestore && <Button size="sm" disabled={restoring || !entries} onClick={restore}>Restore previous version</Button>}
      <Button kind="primary" size="sm" onClick={done}>Done</Button>
    </>
  )
  return (
    <div className="ws-review" ref={root}>
      {changes.kind === 'deck'
        ? <DeckChanges doc={doc} entries={entries} lead={lead} state={state} actions={actions} />
        : <HistoryView doc={doc} entries={entries ?? NONE} highlight pane={pane} label={LABEL} lead={lead} focusFirst bar={{ state, restore: actions }} />}
    </div>
  )
}
