import { useState } from 'react'
import type { TestCase } from '../../../../../shared/index.ts'
import { Checkbox, Icon, Input } from '../../../design-system/index.ts'
import { useRecords } from '../kit/useEdits.ts'
import { Standing } from './marks.tsx'
import { useLast } from './store.ts'
import { matches } from './view.ts'
import './tests.css'

type PickCasesProps = { project: string; value: readonly string[]; locked?: readonly string[]; onChange: (ids: string[]) => void }

const NONE: readonly string[] = []

export function PickCases({ project, value, locked = NONE, onChange }: PickCasesProps) {
  const cases = useRecords('testCases', project).filter(one => !locked.includes(one.id))
  const requirements = useRecords('requirements', project)
  const lastOf = useLast(project)
  const [search, setSearch] = useState('')
  const titleOf = (id: string | null) => requirements.find(one => one.id === id)?.title
  const found = search.trim() ? cases.filter(one => matches(search, one.title, one.key, titleOf(one.requirement))) : cases
  const on = found.filter(one => value.includes(one.id)).length
  const groups = [...requirements.map(one => ({ id: one.id, label: one.title })), { id: null, label: 'No requirement' }]
    .map(group => ({ ...group, rows: found.filter(one => (titleOf(one.requirement) ? one.requirement : null) === group.id) })).filter(group => group.rows.length)
  const toggle = (rows: readonly TestCase[], add: boolean) => {
    const ids = new Set(rows.map(one => one.id))
    onChange(add ? [...value, ...rows.filter(one => !value.includes(one.id)).map(one => one.id)] : value.filter(id => !ids.has(id)))
  }
  if (!cases.length) return <p className="tst-none">{locked.length ? 'Every test case is already in this run.' : 'This project has no test cases yet.'}</p>
  return (
    <div className="tst-pick">
      <div className="tst-pick-head">
        <Checkbox label={`Select all ${found.length}`} checked={on > 0 && on === found.length} indeterminate={on > 0 && on < found.length} onChange={() => toggle(found, on < found.length)} />
        <span className="tst-pick-count">{value.length} of {cases.length} selected</span>
        <label className="tst-search"><Icon name="search" /><Input size="sm" type="search" aria-label="Find a test case" placeholder="Find a test case" value={search} onChange={e => setSearch(e.target.value)} /></label>
      </div>
      <div className="tst-pick-list">
        {!found.length && <p className="tst-none">No test case matches “{search.trim()}”.</p>}
        {groups.map(group => (
          <div key={group.id ?? 'none'} role="group" aria-label={group.label}>
            <div className="tst-pick-group">{group.label}</div>
            {group.rows.map(one => {
              const picked = value.includes(one.id)
              const last = lastOf(one)
              return (
                <label key={one.id} className="tst-pick-row">
                  <Checkbox label={`${one.key} ${one.title}`} checked={picked} onChange={() => toggle([one], !picked)} />
                  <span className="tst-pick-title">{one.title}</span>
                  {!one.steps.length ? <span className="tst-other-note">No steps</span> : (last.result || last.toConfirm) && <Standing last={last} again={false} waiting={null} brief />}
                  <span className="type-id tst-key">{one.key}</span>
                </label>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
