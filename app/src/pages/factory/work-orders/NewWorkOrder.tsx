import { useEffect } from 'react'
import type { Criterion, WorkOrder } from '../../../../../shared/index.ts'
import { toast } from '../../../design-system/index.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { getState, useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { factoryApi } from '../api.ts'
import { projectHere, type ComposeLinks } from '../kit/compose.ts'
import { Criteria } from '../kit/Criteria.tsx'
import { ComposerChip, NewRecord, openComposer, useNewRecord } from '../kit/NewRecord.tsx'
import { repositoryName } from '../kit/repository.ts'
import { specState } from '../kit/spec.ts'
import { useRecords } from '../kit/useEdits.ts'
import { onlyTarget } from '../target/target.ts'
import { useTargetFacts } from '../target/useTarget.ts'
import { offersOf, withOffers } from './offers.ts'
import { useRepositories } from './repositories.ts'
import { repositoryItems } from './repositoryMenu.ts'
import './work-orders.css'

type Extra = { blueprint: string | null; criteria: Criterion[]; repository: string | null; target: WorkOrder['target'] }

export function openNewWorkOrder({ project, blueprint }: ComposeLinks = {}): void {
  if (!getState().projects.length) {
    toast('A work order belongs to a project. Create a project first.', { action: 'New project', onAction: () => actions.newProject?.() })
    return
  }
  const from = blueprint && getState().blueprints?.find(one => one.id === blueprint)
  const where = project ?? (from ? from.project : projectHere())
  openComposer(close => <NewWorkOrder project={where} blueprint={blueprint ?? null} close={close} />)
}

const NONE: never[] = []

function NewWorkOrder({ project, blueprint: linked, close }: { project: string | null; blueprint: string | null; close: () => void }) {
  const form = useNewRecord<Extra>({
    kind: 'workOrder', project, extra: { blueprint: null, criteria: [], repository: null, target: null }, close,
    send: (input, { blueprint, criteria, repository }) => {
      if (!blueprint) throw new ApiError({ code: 'blueprint_required', message: 'Choose an approved blueprint first.', status: 422 })
      return factoryApi().createWorkOrder({ ...input, blueprint, criteria, repository })
    },
  })
  const { draft: { project: here, extra }, setExtra } = form
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const approved = useRecords('blueprints', here ?? '').filter(one => one.approved)
  const blueprint = approved.find(one => one.id === extra.blueprint)
  const offers = offersOf(blueprint, revisions)
  const repositories = useRepositories(extra.repository)
  const pick = (id: string | null) => {
    const next = approved.find(one => one.id === id)
    setExtra({ blueprint: next?.id ?? null, criteria: withOffers(extra.criteria, offers, offersOf(next, revisions)) })
  }
  useEffect(() => {
    if (linked && linked !== extra.blueprint) pick(linked)
  }, [])
  const lone = repositories.length === 1 ? repositories[0]!.key : null
  useEffect(() => {
    if (lone && !extra.repository) setExtra({ repository: lone })
  }, [lone])
  const { checking, ...facts } = useTargetFacts(extra.repository)
  const only = checking ? null : onlyTarget(facts, extra.repository)
  const ready = only && `${only.machine} ${only.account}`
  useEffect(() => { setExtra({ target: only }) }, [ready])
  const gone = !!extra.blueprint && !blueprint
  useEffect(() => {
    if (gone) setExtra({ blueprint: null })
  }, [gone])

  return (
    <NewRecord form={form} placeholder="What should the agent build?" chips={<>
      <ComposerChip icon="docRow" label={blueprint ? `${blueprint.key} ${blueprint.title}` : 'Blueprint'} on={!!blueprint} menuLabel="Blueprint" search={approved.length > 8} width={340}
        items={approved.length ? approved.map(one => ({
          id: one.id, label: `${one.key} ${one.title}`, icon: 'docRow', radio: true, checked: one.id === blueprint?.id, onSelect: () => pick(one.id),
          ...(specState(one, revisions).state === 'edited' && { trail: `Revision ${one.approved?.revision}` }),
        })) : [{ id: 'none', label: 'No approved blueprint in this project', disabled: true }]} />
      <ComposerChip icon="folder" label={extra.repository ? repositoryName(extra.repository) : 'Repository'} on={!!extra.repository} menuLabel="Repository" search={repositories.length > 8} width={320}
        items={repositoryItems(repositories, extra.repository, repository => setExtra({ repository }))} />
    </>}>
      <Criteria value={extra.criteria} onChange={criteria => setExtra({ criteria })} end={criterion => {
        const from = offers.find(offer => offer.id === criterion.id)?.from
        return from && <span className="wo-from type-id">{from}</span>
      }} />
    </NewRecord>
  )
}
