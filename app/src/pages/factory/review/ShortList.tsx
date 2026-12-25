import { useState, type ReactNode } from 'react'
import { Button } from '../../../design-system/index.ts'

const MOST = 8

export function ShortList({ rows }: { rows: readonly ReactNode[] }) {
  const [all, setAll] = useState(false)
  return (
    <>
      <ul>{all ? rows : rows.slice(0, MOST)}</ul>
      {rows.length > MOST && <Button kind="ghost" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</Button>}
    </>
  )
}
