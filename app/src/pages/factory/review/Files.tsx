import { useMemo, useState } from 'react'
import type { WorkAttempt, WorkEvidence } from '../../../../../shared/index.ts'
import { Callout, EmptyState, SegmentedControl } from '../../../design-system/index.ts'
import { ChangesPane, type Seek } from './changes/ChangesPane.tsx'
import { usePatch } from './changes/useChanges.ts'
import { unexplained } from './said.ts'
import { useStoredText } from './storedText.ts'

const PATCH_BYTES = 24_000_000

const NO_FILES: WorkEvidence['files'] = []

type View = 'all' | 'since'

function useSince({ evidence, builtOn }: Pick<WorkAttempt, 'evidence' | 'builtOn'>) {
  const found = builtOn && evidence?.since
  const text = useStoredText(found?.patch ?? null, PATCH_BYTES)
  const truncated = !!found?.cut || (text.state === 'ready' && text.cut)
  const patch = usePatch(text, truncated)
  const renewed = useMemo(() => new Set(patch && !patch.cut ? patch.files.map(({ path }) => path) : []), [patch])
  return found ? { attempt: builtOn.attempt, files: found.files, text, truncated, renewed } : null
}

export function Files({ attempt, seek, onShown }: { attempt: WorkAttempt; seek: Seek | null; onShown: (whole: boolean | null) => void }) {
  const { evidence } = attempt
  const patch = useStoredText(evidence?.patch ?? null, PATCH_BYTES)
  const since = useSince(attempt)
  const [view, setView] = useState<View>('all')
  const [sought, setSought] = useState(seek)
  if (sought !== seek) {
    setSought(seek)
    setView('all')
  }
  const files = useMemo(() => evidence?.files ?? [], [evidence])
  const unnamed = useMemo(() => unexplained(attempt.said, files), [attempt.said, files])
  if (!evidence) return <EmptyState variant="compact" title="No files to show" text="Legan didn’t get the result of this build." />
  const place = { machine: attempt.target.machineName, branch: evidence.branch }
  const shown = since ? view : 'all'
  return (
    <>
      {evidence.redacted && (
        <Callout tone="error" className="fac-rv-key" title="These changes contain what looks like a key"><p>Legan hides it here, but the pull request would publish it. Ask for it to be removed.</p></Callout>
      )}
      {since && <div className="fac-rv-since">
        <SegmentedControl variant="inset" label="Changes shown" value={view} onChange={picked => setView(picked as View)} options={[{ id: 'all', label: 'All changes' }, { id: 'since', label: `New since attempt ${since.attempt}` }]} />
        {shown === 'since' && <p>Accepting takes all changes, not only these.</p>}
      </div>}
      <div hidden={shown !== 'all'}>
        <ChangesPane files={files} patch={patch} left={evidence.left?.files ?? 0} truncated={(evidence.patchTruncated && !evidence.patchWhole) || (patch.state === 'ready' && patch.cut)} {...place} onShown={onShown} unnamed={unnamed} {...(since && { renewed: since.renewed })} seek={seek} />
      </div>
      {since && shown === 'since' && <ChangesPane files={NO_FILES} patch={since.text} left={since.files} truncated={since.truncated} {...place} />}
    </>
  )
}
