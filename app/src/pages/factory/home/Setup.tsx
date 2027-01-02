import { useId, useState } from 'react'
import { useBuildAccess } from '../target/mayBuild.ts'
import { ReadyList } from '../target/ReadyList.tsx'
import type { ReadyRow, RowId } from '../target/readiness.ts'
import { NO_PICKER, useReadiness } from '../settings/useReadiness.ts'

const NEEDED: ReadonlySet<RowId> = new Set(['computer', 'account', 'repository', 'sandbox'])
const needed = ({ id, state }: ReadyRow) => NEEDED.has(id) && (id !== 'sandbox' || state === 'fix')

export function Setup({ project }: { project: string }) {
  const access = useBuildAccess()
  const { ready, answered, checking, retry, onFix } = useReadiness(project, null, access)
  const rows = ready.rows.filter(needed)
  const blocked = access.mayBuild === false || rows.some(one => one.state === 'fix')
  const now = JSON.stringify(blocked ? { says: ready.says, rows } : null)
  const [known, setKnown] = useState(answered ? now : 'null')
  const [was, setWas] = useState(false)
  if (answered && now !== known) setKnown(now)
  const open = JSON.parse(answered ? now : known) as { says: string; rows: ReadyRow[] } | null
  if (open && !was) setWas(true)
  const title = useId()
  return (
    <section className={open ? 'fac-home-setup' : 'sr-only'} {...(open && { 'aria-labelledby': title })}>
      {open && <h2 id={title}>Before Legan can build</h2>}
      <p role="status">{open?.says ?? (was ? 'Everything a build needs is set up.' : '')}</p>
      {open && <ReadyList rows={open.rows} says={open.says} note={null} access={access} checking={checking} onRetry={retry} onFix={onFix} idle={NO_PICKER} />}
    </section>
  )
}
