import { useEffect, useId, useRef, useState } from 'react'
import type { Computer, ComputerAudienceKind, ComputerSharing, SharingText } from '../../../../shared/index.ts'
import { useStore } from '../../lib/store.ts'
import { api, remote } from '../../lib/remote/index.ts'
import { Button, Callout, CodeBlock, Dialog, Inline, Input, Select, SettingsCard, SettingsRow, SettingsSection, Stack, Text, confirmDialog, openDialog, toast } from '../../design-system/index.ts'
import { failureOf } from './remoteChannels.ts'
import { BUILDS_ONLY, RISKS, TRUST, WAITS_YES, allowRisk, askedLine, buildsOnlyNews, choicesFor, detailsMine, openLabel, requestLine, sendLabel, shareFix, showsWhoFor, teamChoices, whoFor } from './sharingFacts.ts'
import './sharing.css'

const CHANGED = 'sharing_request_changed'

const useWorkspaceName = () => useStore(s => s.workspace.name)
const usePersonName = (id: string | null | undefined) => useStore(s => id ? s.people.find(person => person.id === id)?.name ?? null : null)

const refused = (error: unknown) => failureOf(error)?.message ?? 'Legan couldn’t do that. Try again.'

function FixFirst({ block, mine }: { block: SharingText; mine: boolean }) {
  const { text, command } = shareFix(block, mine)
  return (
    <Callout tone="pending" size="sm" className="share-fix" data-part={`share-block:${block.code}`}>
      <p>{text}</p>
      {command && <CodeBlock code={command} filename="Terminal" showCopy />}
    </Callout>
  )
}

function Consequences({ lines }: { lines: string[] }) {
  return <Stack as="ul" gap={1} className="share-effects">
    {lines.map(line => <Text key={line} as="li" weight="normal">{line}</Text>)}
  </Stack>
}

function Risks({ title, buildsOnly }: { title: string; buildsOnly: boolean }) {
  return <Stack>
    <Text tone="heading" weight="medium">{title}</Text>
    <Consequences lines={RISKS} />
    <Text as="p" weight="medium">{TRUST}</Text>
    {buildsOnly && <Text as="p" weight="normal" tone="muted">{BUILDS_ONLY}</Text>}
  </Stack>
}

const endsWork = <Consequences lines={[
  'Other people’s waiting and running work stops immediately.',
  'Their finished work stays.',
  'Only you can use this computer from now on.',
]} />

function endsOthers(computer: Computer) {
  return confirmDialog({
    title: `Use “${computer.name}” only for you?`, tone: 'danger', confirm: 'Use it only for me',
    body: endsWork, className: 'share-window',
    onConfirm: async () => {
      try {
        await api().machines.setAudience(computer.id, { kind: 'person' })
      } catch (error) {
        throw new Error(refused(error), { cause: error })
      }
      toast(`“${computer.name}” is only for you`)
    },
  })
}

const ICONS: Record<ComputerAudienceKind, string> = { person: 'shield', team: 'people', workspace: 'members' }
const label = (kind: ComputerAudienceKind, workspace: string) => kind === 'person' ? 'Only you' : kind === 'team' ? 'A team' : `Everyone in ${workspace}`

const MEANING: Record<ComputerAudienceKind, string> = {
  person: 'Keep it for your own work.',
  team: 'People on the team can build here.',
  workspace: 'Anyone in the workspace can build here.',
}

function ShareDialog({ computer, close }: { computer: Computer; close: () => void }) {
  const workspace = useWorkspaceName()
  const group = useId()
  const selected = useRef<HTMLInputElement>(null)
  const me = useStore(s => s.session.me)
  const role = useStore(s => s.workspace.role)
  const teams = teamChoices(useStore(s => s.teams), me, role)
  const choices = choicesFor(computer)
  const now = computer.audience?.kind
  const [kind, setKind] = useState<ComputerAudienceKind>(now && now !== 'person' ? now : teams.length ? 'team' : 'workspace')
  const [team, setTeam] = useState(computer.audience?.team ?? computer.shareRequest?.team ?? teams[0]?.id ?? '')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const sharing = kind !== 'person'
  const block = sharing ? computer.shareBlock ?? null : null
  const noTeam = kind === 'team' && !teams.some(one => one.id === team)
  const unchanged = kind === now && (kind !== 'team' || team === computer.audience?.team)
  const reason = block ? 'Fix this first.' : noTeam ? 'Choose a team.' : unchanged ? 'It’s already for them.' : undefined
  const send = async () => {
    if (busy || reason) return
    setBusy(true)
    setFailed(null)
    try {
      await api().machines.setAudience(computer.id, kind === 'team' ? { kind, team } : { kind })
      close()
      toast(kind === 'person' ? `“${computer.name}” is only for you` : computer.shareMode === 'request' ? 'You asked to share it' : `“${computer.name}” is shared`)
    } catch (error) {
      setBusy(false)
      setFailed(refused(error))
    }
  }
  const submit = sendLabel(computer, kind)
  return (
    <Dialog className="share-window" title={`Who is “${computer.name}” for?`} initialFocus={selected} onClose={close} width={560}
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind={kind === 'person' && now !== 'person' ? 'danger' : 'primary'} loading={busy} disabledReason={reason} onClick={() => { void send() }}>{submit}</Button></>}>
      <Stack className="dialog-body" gap={4}>
        <Stack gap={1} role="radiogroup" aria-label="Who can use it">
          {choices.map(one => {
            const checked = kind === one
            const description = `${group}-${one}`
            return <div key={one} className="share-choice">
              <Inline as="label" align="start" gap={2.5} padding={2.5}>
                <Input bare type="radio" name={group} checked={checked} disabled={busy} ref={checked ? selected : undefined}
                  aria-label={label(one, workspace)} aria-describedby={description} onChange={() => { setKind(one); setFailed(null) }} />
                <Stack as="span" gap={0.5}>
                  <Text weight="medium" tone="heading">{label(one, workspace)}</Text>
                  <Text id={description} variant="caption" tone="muted">{MEANING[one]}</Text>
                </Stack>
              </Inline>
              {one === 'team' && checked && <div className="share-team">{teams.length
                ? <Select variant="field" value={team} disabled={busy} search={teams.length > 8} width={320} ariaLabel="Team" placeholder="Choose a team" options={teams.map(item => ({ value: item.id, label: item.name }))} onChange={value => { setTeam(value); setFailed(null) }} />
                : <Text as="p" tone="muted" weight="normal">{role === 'Member' ? 'You’re not on a team yet. Ask to share it with everyone, or join a team first.' : 'There are no teams yet.'}</Text>}</div>}
            </div>
          })}
        </Stack>
        {sharing ? <>
          {block && <FixFirst block={block} mine={detailsMine(computer)} />}
          <Risks title="People you share with can run builds here." buildsOnly={buildsOnlyNews(computer.audience)} />
          {computer.shareMode === 'request' && <Text as="p" weight="normal">It stays only yours until the Owner or an Admin says yes.</Text>}
        </> : now !== 'person' && endsWork}
        {failed && <Text as="p" role="alert" tone="error" ref={node => { node?.scrollIntoView({ block: 'nearest' }) }}>{failed}</Text>}
      </Stack>
    </Dialog>
  )
}

export const openShare = (computer: Computer): void => openDialog(close => <ShareDialog computer={computer} close={close} />)

async function act(run: () => Promise<void>, done: string) {
  try {
    await run()
    toast(done)
  } catch (error) {
    const failure = failureOf(error)
    toast(failure?.code === CHANGED ? failure.message : refused(error), { tone: 'error' })
  }
}

export const takeBack = (computer: Computer) => act(() => api().machines.setAudience(computer.id, { kind: 'person' }), 'You took the request back')

function allow(computer: Computer, workspace: string) {
  const request = computer.shareRequest
  if (!request) return
  return confirmDialog({
    title: `Share “${computer.name}”?`, className: 'share-window', confirm: 'Allow', width: 520, body: <Risks title={allowRisk(request, workspace)} buildsOnly />,
    onConfirm: async () => {
      try {
        await api().machines.answerAudience(computer.id, true, request.requestedAt)
      } catch (error) {
        throw new Error(refused(error), { cause: error })
      }
      toast(`“${computer.name}” is shared`)
    },
  })
}

const notNow = (computer: Computer) => {
  const request = computer.shareRequest
  return request ? act(() => api().machines.answerAudience(computer.id, false, request.requestedAt), 'It stays with the person who connected it') : Promise.resolve()
}

export function RequestRow({ computer, inList = false }: { computer: Computer; inList?: boolean }) {
  const workspace = useWorkspaceName()
  const name = usePersonName(computer.connectedBy) ?? 'The person who connected it'
  const [busy, setBusy] = useState(false)
  const mine = !inList && detailsMine(computer)
  const request = computer.shareRequest!
  const answer = async () => {
    setBusy(true)
    await (mine ? takeBack(computer) : notNow(computer))
    setBusy(false)
  }
  const description = mine ? askedLine(request, workspace) : `${requestLine(name, inList ? computer.name : 'this computer', request, workspace)}.`
  return <>
    <SettingsRow className="pc-detail" data-part={inList ? `share-request:${computer.id}` : 'share-request'} icon="clock"
      label={<Text tone="heading">{mine ? WAITS_YES : 'Waiting for you'}</Text>}
      description={<Text weight="normal" tone="muted">{description}</Text>}>
      {mine ? <Button loading={busy} onClick={answer}>Take back</Button> : <Inline as="span">
        <Button size="sm" loading={busy} aria-label={`Not now: ${computer.name}`} onClick={answer}>Not now</Button>
        <Button size="sm" kind="primary" disabled={busy} disabledReason={computer.shareBlock ? 'Fix this first.' : undefined} aria-label={`Allow: ${computer.name}`} onClick={() => { void allow(computer, workspace) }}>Allow</Button>
      </Inline>}
    </SettingsRow>
    {!mine && computer.shareBlock && <div className="share-row-fix"><FixFirst block={computer.shareBlock} mine={false} /></div>}
  </>
}

function mainButton(computer: Computer) {
  if (computer.keepsSharing || (computer.shareRequest && detailsMine(computer))) return null
  if (computer.may?.share && computer.shareMode) return <Button onClick={() => openShare(computer)}>{openLabel(computer)}</Button>
  if (computer.mayMakePersonal) return <Button onClick={() => endsOthers(computer)}>Use it only for me</Button>
  return null
}

const SHARING = ['audience', 'connectedBy', 'may', 'shareMode', 'mayMakePersonal', 'shareRequest', 'shareBlock', 'shareSources', 'keepsSharing'] as const
const sharingOf = (found: Record<string, unknown>): ComputerSharing => Object.fromEntries(SHARING.flatMap(key => key in found ? [[key, found[key]]] : []))

function useWithSharing(computer: Computer): Computer {
  const together = useStore(s => !!s.workspace.isShared || s.people.length > 1)
  const [read, setRead] = useState<{ of: Computer; sharing: ComputerSharing } | null>(null)
  useEffect(() => {
    if (computer.may || !together || !remote()) return
    let here = true
    api().machines.list().then(list => {
      const found = list.find(one => one['id'] === computer.id)
      if (here && found) setRead({ of: computer, sharing: sharingOf(found) })
    }, () => undefined)
    return () => { here = false }
  }, [computer, together])
  return computer.may || read?.of !== computer ? computer : { ...computer, ...read.sharing }
}

export function WhoItsFor({ computer: synced }: { computer: Computer }) {
  const computer = useWithSharing(synced)
  const workspace = useWorkspaceName()
  const mine = detailsMine(computer)
  const other = usePersonName(mine ? null : computer.connectedBy) ?? (mine ? null : 'the person who connected it')
  if (!showsWhoFor(computer)) return null
  const audience = computer.audience!
  const request = computer.shareRequest
  return (
    <SettingsSection className="s-section" title="Who is it for?">
      <SettingsCard flush>
        <SettingsRow data-part="who" className={audience.kind === 'person' ? undefined : 'pc-detail'} icon={ICONS[audience.kind]}
          label={<Text tone="heading">{whoFor(audience, workspace, audience.kind === 'person' ? other : null)}</Text>}
          description={audience.kind !== 'person' && <Stack as="span" gap={1}>
            <Text variant="caption" tone="muted">They can run builds here.</Text>
            {computer.keepsSharing && <Text variant="caption" tone="muted" data-part="keeps-sharing">{computer.keepsSharing.text}</Text>}
          </Stack>}>
          {mainButton(computer)}
        </SettingsRow>
        {request && (mine || computer.may?.answer) && <RequestRow computer={computer} />}
      </SettingsCard>
    </SettingsSection>
  )
}
