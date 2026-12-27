import { useId, useState, type FormEvent, type KeyboardEvent } from 'react'
import type { HubLimit } from '../../../../shared/index.ts'
import { Button, Input, Select, SettingsRow } from '../../design-system/index.ts'
import { failedText, hubCalls } from './hubCalls.ts'
import { draftOf, readDraft, sameLimit, type DraftErrors } from './hubLimits.ts'

const PER = [{ value: 'day', label: 'a day' }, { value: 'week', label: 'a week' }]

type Props = { hub: string; guest: string; name: string; limit: HubLimit | null; close: () => void }

export function LimitForm({ hub, guest, name, limit, close }: Props) {
  const id = useId()
  const [draft, setDraft] = useState(() => draftOf(limit))
  const [errors, setErrors] = useState<DraftErrors>({})
  const [saving, setSaving] = useState<'save' | 'end' | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const change = (next: Partial<typeof draft>) => {
    setDraft({ ...draft, ...next })
    setErrors({})
  }
  const send = async (next: HubLimit | null, how: 'save' | 'end') => {
    if (saving) return
    if (sameLimit(next, limit)) return close()
    setFailed(null)
    setSaving(how)
    try {
      await hubCalls.limit(hub, guest, next)
      close()
    } catch (error) {
      setSaving(null)
      setFailed(failedText(error, 'Legan couldn’t save this limit, so nothing changed. Try again.'))
    }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const read = readDraft(draft)
    if (read.errors) return setErrors(read.errors)
    void send(read.limit, 'save')
  }
  const keys = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    event.stopPropagation()
    close()
  }
  const field = (part: 'tokens' | 'requests') => ({
    id: `${id}-${part}`, value: draft[part], inputMode: 'numeric' as const, autoComplete: 'off', invalid: !!errors[part], 'aria-describedby': `${id}-${part}-note`,
    onChange: (event: { target: { value: string } }) => change({ [part]: event.target.value }),
  })
  const note = (part: 'tokens' | 'requests', text: string) =>
    <span id={`${id}-${part}-note`}>{errors[part] ? <span role="alert" className="pc-problem">{errors[part]}</span> : text}</span>
  return (
    <form className="hub-limit" aria-label={`Limit for ${name}`} noValidate onSubmit={submit} onKeyDown={keys}>
      <SettingsRow className="pc-row" htmlFor={`${id}-tokens`} label="Tokens" description={note('tokens', 'New input, cached input, input saved to cache and output all count. Leave this empty for no limit.')}>
        <Input {...field('tokens')} autoFocus placeholder="2,000,000" className="hub-limit-tokens" />
        <Select variant="field" align="end" value={draft.per} options={PER} ariaLabel="Tokens are counted for" width={140} onChange={per => change({ per: per as 'day' | 'week' })} />
      </SettingsRow>
      <SettingsRow className="pc-row" htmlFor={`${id}-requests`} label="Requests at once" description={note('requests', 'More than this are refused until one is finished. Empty means no limit, or 8 with a token limit.')}>
        <Input {...field('requests')} placeholder="2" className="hub-limit-requests" />
      </SettingsRow>
      <SettingsRow className="pc-row hub-save" label="The limit stops new requests" description={failed
        ? <span role="alert" className="pc-problem">{failed}</span>
        : 'A request that is already running is finished, so they can go a little over it.'}>
        <Button size="sm" kind="ghost" onClick={close}>Cancel</Button>
        {limit && <Button size="sm" loading={saving === 'end'} onClick={() => { void send(null, 'end') }}>End limit</Button>}
        <Button size="sm" kind="primary" type="submit" loading={saving === 'save'}>Save limit</Button>
      </SettingsRow>
    </form>
  )
}
