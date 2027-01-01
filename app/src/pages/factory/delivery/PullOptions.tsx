import { useId, useState } from 'react'
import type { PullOptions, WorkAttempt, WorkDelivery } from '../../../../../shared/index.ts'
import { Button, Checkbox, Field, Input } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'

import { issueTargetWarning } from './words.ts'

type Choices = { attempt: string; draft: boolean; target: string; reviewers: string }

export function usePullOptions(attempt: WorkAttempt | undefined, delivery: WorkDelivery | null | undefined, busy: boolean, issue: number | undefined) {
  const id = useId()
  const computer = useStore(s => s.computers?.find(one => one.id === attempt?.target.machine))
  const [edited, setEdited] = useState<Choices | null>(null)
  const [expanded, expand] = useState('')
  if (!attempt || attempt.onto || delivery?.pullRequest) return { options: null, panel: null, invalid: false }
  const open = expanded === attempt.id
  const saved = delivery?.options
  const value = edited?.attempt === attempt.id ? edited : { attempt: attempt.id, draft: !!saved?.draft, target: saved?.target ?? '', reviewers: saved?.reviewers?.join(', ') ?? '' }
  const target = value.target.trim()
  const reviewers = [...new Set(value.reviewers.toLowerCase().split(/[\s,]+/).filter(Boolean))]
  const options: PullOptions | null = value.draft || target || reviewers.length ? { ...(value.draft && { draft: true }), ...(target && { target }), ...(reviewers.length && { reviewers }) } : null
  const badTarget = !!target && (!/^[a-z0-9_][a-z0-9._/-]*$/i.test(target) || target.endsWith('.') || target.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.lock') || part.includes('..')))
  const badNames = reviewers.length > 10 || reviewers.some(name => !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/.test(name) || name.includes('--'))
  const invalid = badTarget || badNames
  const branch = computer?.repos?.find(repo => repo.key === attempt.repository)?.defaultBranch
  const warning = !badTarget && issueTargetWarning(target, branch, issue)
  const panel = (
    <div className="dlv-options">
      <Button kind="ghost" size="sm" icon={open ? 'chevronDown' : 'chevronRight'} aria-expanded={open} aria-controls={id} onClick={() => expand(open ? '' : attempt.id)}>Pull request options</Button>
      {!open && options && <p>{invalid ? 'Check your pull request options.' : [value.draft && 'Draft', target && `Into ${target}`, reviewers.length > 0 && `Review by ${reviewers.join(', ')}`].filter(Boolean).join('. ')}</p>}
      {!open && warning && <p>{warning}</p>}
      <div id={id}>
        {open && <>
          {!computer?.pullOptions && <p>Update Legan on {attempt.target.machineName} to use these options.</p>}
          {(computer?.pullOptions || options) && <div className="dlv-fields">
            <label><Checkbox label="Open as a draft" disabled={busy} checked={value.draft} onChange={draft => setEdited({ ...value, draft })} />Open as a draft</label>
            <Field label="Target branch" {...(badTarget && { error: 'Enter a branch name like release/next.' })}>
              <Input size="sm" disabled={busy} placeholder={branch || 'Default branch'} maxLength={200} value={value.target} onChange={event => setEdited({ ...value, target: event.target.value })} />
            </Field>
            {warning && <p role="status">{warning}</p>}
            <Field label="Reviewers" {...(badNames && { error: 'Enter up to 10 GitHub usernames without @.' })}>
              <Input size="sm" disabled={busy} placeholder="GitHub names, e.g. maya, sam" maxLength={410} value={value.reviewers} onChange={event => setEdited({ ...value, reviewers: event.target.value })} />
            </Field>
          </div>}
        </>}
      </div>
    </div>
  )
  return { options, panel, invalid }
}
