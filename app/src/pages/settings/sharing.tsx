import { useEffect, useState } from 'react'
import type { Computer, ComputerAudienceKind, ComputerSharing, SharingText } from '../../../../shared/index.ts'
import { useStore } from '../../lib/store.ts'
import { api, remote } from '../../lib/remote/index.ts'
import { Button, Callout, CodeBlock, Dialog, Icon, Select, SettingsCard, SettingsRow, SettingsSection, confirmDialog, openDialog, toast } from '../../design-system/index.ts'
import { failureOf } from './remoteChannels.ts'
import { BUILDS_ONLY, TRUST, allowRisk, askedLine, buildsOnlyNews, choicesFor, commandIn, detailsMine, openLabel, requestLine, sendLabel, showsWhoFor, teamChoices, whoFor } from './sharingFacts.ts'
import './sharing.css'

const CHANGED = 'sharing_request_changed'

const useWorkspaceName = () => useStore(s => s.workspace.name)
const usePersonName = (id: string | null | undefined) => useStore(s => id ? s.people.find(person => person.id === id)?.name ?? null : null)

const refused = (error: unknown) => failureOf(error)?.message ?? 'Legan couldn’t do that. Try again.'

export function FixFirst({ block }: { block: SharingText }) {
  const command = commandIn(block.text)
  return (
    <Callout tone="pending" size="sm" className="share-fix" data-part={`share-block:${block.code}`}>
      <p>{block.text}</p>
      {command && <CodeBlock code={command} filename="Terminal" showCopy />}
    </Callout>
  )
}

function endsOthers(computer: Computer) {
  return confirmDialog({
    title: `Use “${computer.name}” only for you?`, tone: 'danger', confirm: 'Use it only for me',
    body: 'Work that other people started here ends now, waiting or running. Their finished work stays. Then nobody else can use it.',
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

function ShareDialog({ computer, close }: { computer: Computer; close: () => void }) {
  const workspace = useWorkspaceName()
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
    if (reason) return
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
    <Dialog title={`Who is “${computer.name}” for?`} onClose={close} width={560}
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind={kind === 'person' && now !== 'person' ? 'danger' : 'primary'} loading={busy} disabledReason={reason} onClick={() => { void send() }}>{submit}</Button></>}>
      <div className="dialog-body share-dialog">
        <div className="share-choices" role="radiogroup" aria-label="Who can use it">
          {choices.map(one => <div key={one}>
            <Button kind="ghost" role="radio" aria-checked={kind === one} className="share-choice" onClick={() => setKind(one)}>
              <Icon name={ICONS[one]} /><span>{label(one, workspace)}</span>
              {kind === one && <Icon name="checkSel" className="share-check" />}
            </Button>
            {one === 'team' && kind === 'team' && <div className="share-team">{teams.length
              ? <Select variant="field" value={team} search={teams.length > 8} width={320} ariaLabel="Team" placeholder="Choose a team" options={teams.map(item => ({ value: item.id, label: item.name }))} onChange={setTeam} />
              : <p className="share-note">{role === 'Member' ? 'You’re not on a team yet. Ask to share it with everyone, or join a team first.' : 'There are no teams yet.'}</p>}</div>}
          </div>)}
        </div>
        {sharing ? <>
          <p>{TRUST}</p>
          {buildsOnlyNews(computer.audience) && <p>{BUILDS_ONLY}</p>}
          {computer.shareMode === 'request' && <p className="share-note">It stays only yours until the Owner or an Admin says yes.</p>}
          {block && <FixFirst block={block} />}
        </> : now !== 'person' && <p>Work that other people started here ends now, waiting or running. Their finished work stays.</p>}
        {failed && <p className="share-failed" role="alert">{failed}</p>}
      </div>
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
    title: `Share “${computer.name}”?`, confirm: 'Allow', body: allowRisk(request, workspace),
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

export function AnswerButtons({ computer, name }: { computer: Computer; name: string }) {
  const workspace = useWorkspaceName()
  const [busy, setBusy] = useState(false)
  return <>
    <Button size="sm" kind="ghost" disabled={busy} aria-label={`Not now: ${name}`} onClick={() => { setBusy(true); void notNow(computer).finally(() => setBusy(false)) }}>Not now</Button>
    <Button size="sm" kind="primary" disabled={busy} disabledReason={computer.shareBlock ? 'Fix this first.' : undefined} aria-label={`Allow: ${name}`} onClick={() => { void allow(computer, workspace) }}>Allow</Button>
  </>
}

function MainButton({ computer }: { computer: Computer }) {
  if (computer.may?.share && computer.shareMode) return <Button onClick={() => openShare(computer)}>{openLabel(computer)}</Button>
  if (computer.mayMakePersonal) return <Button kind="danger" onClick={() => endsOthers(computer)}>Use it only for me</Button>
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
  const asked = request && computer.may?.answer && !mine
  return (
    <SettingsSection className="s-section" title="Who is it for?">
      <SettingsCard flush>
        <SettingsRow data-part="who" label={whoFor(audience, workspace, audience.kind === 'person' ? other : null)}
          description={audience.kind === 'person' ? undefined : 'They can run builds here.'}>
          {!computer.keepsSharing && !(request && mine) && <MainButton computer={computer} />}
        </SettingsRow>
        {computer.keepsSharing && <SettingsRow data-part="keeps-sharing" label={computer.keepsSharing.text} />}
        {request && mine && (
          <SettingsRow data-part="share-request" label={askedLine(request, workspace)}>
            <Button onClick={() => { void takeBack(computer) }}>Take back</Button>
          </SettingsRow>
        )}
        {asked && (
          <SettingsRow data-part="share-request" label={`${requestLine(other ?? '', 'this computer', request, workspace)}.`}>
            <AnswerButtons computer={computer} name={computer.name} />
          </SettingsRow>
        )}
        {asked && computer.shareBlock && <div className="share-row-fix"><FixFirst block={computer.shareBlock} /></div>}
      </SettingsCard>
    </SettingsSection>
  )
}
