import { useState } from 'react'
import { Avatar, Button, DiffView, EmptyState, SegmentedControl, Text } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore } from '../../lib/store.js'
import { restoreVersion } from './docActions.js'
import { ago, diffHunks, sameBlocks } from './docModel.js'

// Compare one version with the current document or with the version before it, then restore it.
export function Compare({ doc, n }) {
  const me = useStore(s => s.session.me)
  const [base, setBase] = useState('current')
  const version = doc.versions.find(v => v.n === n)
  const close = () => navigate(`/beta/doc/${doc.id}?panel=history`, { replace: true })
  if (!version) {
    return <EmptyState variant="compact" title="This version no longer exists"><Button onClick={close}>Back to history</Button></EmptyState>
  }
  const previous = doc.versions.find(v => v.n < n)
  const against = base === 'previous' ? previous?.blocks || [] : doc.blocks
  const hunks = base === 'previous' ? diffHunks(against, version.blocks) : diffHunks(version.blocks, against)
  const isCurrent = sameBlocks(version.blocks, doc.blocks)
  const restore = () => {
    const created = restoreVersion(doc.id, n)
    if (created) navigate(`/beta/doc/${doc.id}?panel=history&v=${created.n}`, { replace: true })
  }
  return (
    <div className="bd-compare">
      <div className="bd-compare-head">
        <div className="bd-compare-title">
          <Text as="h2" variant="section" tone="heading">Version {n}</Text>
          <Text as="p" tone="muted" className="bd-compare-meta">
            <Avatar id={version.by === 'legan' ? 'legan' : me} size={16} />
            {version.by === 'legan' ? 'Legan' : 'You'}, {ago(version.at)}. {version.note}
          </Text>
        </div>
        <div className="bd-compare-actions">
          <Button kind="ghost" onClick={close}>Close</Button>
          <Button kind="primary" disabled={isCurrent} onClick={restore}>Restore version {n}</Button>
        </div>
      </div>
      <SegmentedControl label="Compare with" value={base} onChange={setBase}
        options={[{ id: 'current', label: 'Current document' }, { id: 'previous', label: previous ? `Version ${previous.n}` : 'Previous version', disabled: !previous }]} />
      <Text as="p" variant="caption" tone="muted" className="bd-compare-legend">
        {base === 'current'
          ? isCurrent ? 'This version matches the current document.' : `Red lines are only in version ${n}. Green lines were added since.`
          : `Changes made in version ${n}.`}
      </Text>
      {hunks.length
        ? <DiffView filename={base === 'current' ? `Version ${n} to current` : `Version ${previous.n} to version ${n}`} hunks={hunks} collapsible={false} />
        : <div className="bd-compare-same"><EmptyState variant="compact" illustration="documents" title="No differences" /></div>}
    </div>
  )
}
