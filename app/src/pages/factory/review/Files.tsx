import { useEffect, useMemo, useRef, useState } from 'react'
import type { WorkAttempt, WorkEvidence } from '../../../../../shared/index.ts'
import { Button, Callout, EmptyState, SegmentedControl } from '../../../design-system/index.ts'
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

type Version = { pull: string; target: string; result: string }
type Resolution = NonNullable<WorkEvidence['resolution']>

function versionsOf(text: string): Version[] {
  try {
    const files: unknown = JSON.parse(text)
    if (Array.isArray(files) && files.every(file => typeof file?.pull === 'string' && typeof file.target === 'string' && typeof file.result === 'string')) return files
  } catch {
    return []
  }
  return []
}

export function useVersions(evidence: WorkAttempt['evidence']) {
  const status = useStoredText(evidence?.resolution?.versions ?? null, PATCH_BYTES)
  const files = useMemo(() => status.state === 'ready' && !status.cut ? versionsOf(status.text) : [], [status])
  const complete = !evidence?.conflicts || files.length === evidence.conflicts.length
  return { status, files: complete ? files : [], complete, unavailable: !complete && status.state !== 'loading' }
}

export function ResolutionNotice({ evidence, show, unavailable }: { evidence: WorkAttempt['evidence']; show: (path: string) => void; unavailable: boolean }) {
  const resolution = evidence?.resolution
  if (!resolution || !evidence.conflicts) return null
  const dropped = evidence.conflicts.filter((_, i) => resolution.sides[i] === 'target')
  return <Callout tone={unavailable || dropped.length ? 'error' : 'pending'} title={resolution.empty ? 'The pull request would change nothing' : 'Review the conflict resolution'}>
    {unavailable && <p>The review is incomplete. The conflict versions couldn’t be loaded.</p>}
    {dropped.map(path => <p key={path}>{path} keeps {resolution.target}’s version. The pull request’s changes to this file are gone.</p>)}
    <Button size="sm" onClick={() => show(dropped[0] ?? evidence.conflicts![0]!)}>Compare the versions</Button>
  </Callout>
}

function Versions({ paths, resolution, base, selected, select, files, status }: { paths: string[]; resolution: Resolution; base: string; selected: Seek | null; select: (path: string) => void; files: Version[]; status: ReturnType<typeof useStoredText> }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (selected && paths.includes(selected.path)) root.current?.scrollIntoView({ block: 'start' })
  }, [selected, paths])
  const index = Math.max(0, paths.findIndex(path => path === selected?.path))
  const file = files[index]
  const side = resolution.sides[index]
  return <div ref={root}><Callout className="fac-rv-versions" title="Files that had conflicts">
    {paths.map((path, i) => <Button key={path} size="sm" kind={i === index ? 'secondary' : 'ghost'} aria-pressed={i === index} onClick={() => select(path)}>{path}</Button>)}
    {side === 'target' && <p>The result keeps {resolution.target}’s version. The pull request’s changes to this file are gone.</p>}
    {side === 'pull' && <p>The result keeps the pull request’s version. Changes from {resolution.target} to this file are gone.</p>}
    {file ? <>
      <strong>Pull request</strong><pre>{file.pull || 'Empty file'}</pre>
      <strong>{resolution.target} at {base.slice(0, 7)}</strong><pre>{file.target || 'Empty file'}</pre>
      <strong>Result</strong><pre>{file.result || 'Empty file'}</pre>
    </> : status.state === 'loading' ? <p>Loading versions…</p> : <p>Couldn’t read the versions. {status.state === 'failed' && <Button onClick={status.retry}>Try again</Button>}</p>}
  </Callout></div>
}

export function Files({ attempt, seek, onShown, versions }: { attempt: WorkAttempt; versions: ReturnType<typeof useVersions>; seek: Seek | null; onShown: (whole: boolean | null) => void }) {
  const { evidence } = attempt
  const patch = useStoredText(evidence?.patch ?? null, PATCH_BYTES)
  const since = useSince(attempt)
  const [view, setView] = useState<View>('all')
  const [conflict, setConflict] = useState<Seek | null>(null)
  const [sought, setSought] = useState(seek)
  if (sought !== seek) {
    setSought(seek)
    setConflict(null)
    setView('all')
  }
  const files = useMemo(() => evidence?.files ?? [], [evidence])
  const unnamed = useMemo(() => unexplained(attempt.said, files), [attempt.said, files])
  if (!evidence) return <EmptyState variant="compact" title="No files to show" text="Legan didn’t get the result of this build." />
  const place = { machine: attempt.target.machineName, branch: evidence.branch }
  const shown = since ? view : 'all'
  return (
    <>
      {evidence.conflicts && evidence.resolution && <Versions paths={evidence.conflicts} resolution={evidence.resolution} base={evidence.base} selected={conflict ?? seek} files={versions.files} status={versions.status} select={path => { setView('all'); setConflict({ path }) }} />}
      {evidence.redacted && (
        <Callout tone="error" className="fac-rv-key" title="These changes contain what looks like a key"><p>Legan hides it here, but the pull request would publish it. Ask for it to be removed.</p></Callout>
      )}
      {since && <div className="fac-rv-since">
        <SegmentedControl variant="inset" label="Changes shown" value={view} onChange={picked => setView(picked as View)} options={[{ id: 'all', label: 'All changes' }, { id: 'since', label: `New since attempt ${since.attempt}` }]} />
        {shown === 'since' && <p>Accepting takes all changes, not only these.</p>}
      </div>}
      <div hidden={shown !== 'all'}>
        <ChangesPane files={files} patch={patch} left={evidence.left?.files ?? 0} truncated={(evidence.patchTruncated && !evidence.patchWhole) || (patch.state === 'ready' && patch.cut)} {...place} onShown={onShown} unnamed={unnamed} {...(since && { renewed: since.renewed })} seek={seek && evidence.conflicts?.includes(seek.path) ? null : seek} />
      </div>
      {since && shown === 'since' && <ChangesPane files={NO_FILES} patch={since.text} left={since.files} truncated={since.truncated} {...place} />}
    </>
  )
}
