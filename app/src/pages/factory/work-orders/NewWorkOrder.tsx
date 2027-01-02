import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Criterion, GitHubIssue, OrderSource, WorkOrder } from '../../../../../shared/index.ts'
import { toast } from '../../../design-system/index.ts'
import { useDisplayPeople } from '../../../lib/presentation.ts'
import { getState, useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { factoryApi } from '../api.ts'
import { projectHere, type ComposeLinks } from '../kit/compose.ts'
import { Criteria } from '../kit/Criteria.tsx'
import { ComposerChip, NewRecord, openComposer, useNewRecord } from '../kit/NewRecord.tsx'
import { repositoryName } from '../kit/repository.ts'
import { useRecords } from '../kit/useEdits.ts'
import { phasesOf, phaseState } from '../phases/phases.ts'
import { readTarget, usualChoice, usualTarget } from '../target/target.ts'
import { useLastTarget, useTargetFacts } from '../target/useTarget.ts'
import { ComposeMore, ComposePlan, type Plan } from './ComposePlan.tsx'
import { fitting, planned } from './fitting.ts'
import { foundKey, takeOldDraft } from './foundKey.ts'
import { chooseIssue, type SourceIssue } from './issueChoice.ts'
import { IssuePicker } from './IssuePicker.tsx'
import { blueprintItems } from './menus.tsx'
import { offersOf, withOffers } from './offers.ts'
import { useRepositories, useUsualRepository } from './repositories.ts'
import { repositoryItems } from './repositoryMenu.ts'
import { useOrderFacts } from './useOrderFacts.ts'
import './work-orders.css'

type Extra = Plan & { sourceIssue?: SourceIssue | null; blueprint: string | null; criteria: Criterion[]; repository: string | null; target: WorkOrder['target'] }

type Links = Omit<ComposeLinks, 'project' | 'requirements' | 'blueprint' | 'criteria' | 'found'>

const TITLE = 120

function worded(words: string): { title: string; text: string } {
  if (words.length <= TITLE) return { title: words, text: '' }
  const cut = words.slice(0, TITLE)
  return { title: `${cut.slice(0, cut.lastIndexOf(' ') > 40 ? cut.lastIndexOf(' ') : TITLE).toWellFormed()}…`, text: words }
}

export function openNewWorkOrder({ project, blueprint, criteria, phase, assignee, parent, priority, labels, type, found }: ComposeLinks = {}): void {
  if (!getState().projects.length) {
    toast('A work order belongs to a project. Create a project first.', { action: 'New project', onAction: () => actions.newProject?.() })
    return
  }
  const from = blueprint && getState().blueprints?.find(one => one.id === blueprint)
  const where = project ?? (from ? from.project : projectHere())
  if (found) takeOldDraft(found.from)
  openComposer(close => <NewWorkOrder project={where} blueprint={blueprint ?? null} only={criteria} links={{ phase, assignee, parent, priority, labels, type }} found={found ?? null} close={close} />)
}

const NONE: never[] = []

function currentPhase(project: string | null): string | null {
  const phases = phasesOf(getState().factoryPhases ?? [], project ?? '')
  return phases.find(one => phaseState(one, phases) === 'current')?.id ?? null
}

const given = (links: Links): Partial<Extra> => Object.fromEntries(Object.entries(links).filter(([, value]) => value !== undefined))

function NewWorkOrder({ project, blueprint: linked, only, links, found, close }: { project: string | null; blueprint: string | null; only: string[] | undefined; links: Links; found: { words: string; from: OrderSource } | null; close: () => void }) {
  const me = useStore(s => s.session.me)
  const [carried] = useState(() => found ? worded(found.words) : { title: getState().blueprints?.find(one => one.id === linked)?.title ?? '', text: '' })
  const [chosenIssue, setChosenIssue] = useState<GitHubIssue>()
  const form = useNewRecord<Extra>({
    kind: 'workOrder', project, carried: carried.title, carriedText: carried.text, close,
    ...(found && { keptAt: foundKey(found.from) }),
    extra: { phase: currentPhase(project), priority: null, assignee: me, labels: [], type: null, parent: null, blockedBy: [], blueprint: null, criteria: [], repository: null, target: null },
    chosen: given(links),
    send: (input, { blueprint, criteria, repository, target, sourceIssue, ...plan }) => factoryApi().createWorkOrder({ ...input, ...(sourceIssue && { issueRun: sourceIssue.id }), ...planned(plan), ...(blueprint ? { blueprint } : blueprint === '' && { blueprint: null }), ...(found && { from: found.from }), criteria, repository, ...(target && { target }) }),
  })
  const { draft: { project: here, extra }, setExtra, preset } = form
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const people = useDisplayPeople()
  const known = useOrderFacts(here ?? '')
  const facts = useMemo(() => ({ phases: known.phases, labels: known.labels, people }), [known, people])
  const orders = useRecords('workOrders', here ?? '')
  const approved = useRecords('blueprints', here ?? '').filter(one => one.approved)
  const blueprint = approved.find(one => one.id === extra.blueprint)
  const offers = offersOf(blueprint, revisions)
  const repositories = useRepositories(extra.repository)
  const from = (id: string | null, asked?: readonly string[]) => {
    const next = approved.find(one => one.id === id)
    return { blueprint: next?.id ?? null, criteria: withOffers(extra.criteria, offers, offersOf(next, revisions), asked) }
  }
  useLayoutEffect(() => {
    if (linked && (only || linked !== extra.blueprint)) preset(from(linked, only))
  }, [])

  const home = useRef(here)
  const wrong = useMemo(() => fitting(extra, { ...facts, orders }), [extra, facts, orders])
  useLayoutEffect(() => {
    const moved = home.current !== here
    home.current = here
    if (moved) preset({ ...wrong, phase: currentPhase(here) })
    else if (wrong) setExtra(wrong)
  }, [wrong, here])

  const usualRepository = useUsualRepository(here)
  const filledRepository = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (extra.repository && extra.repository !== filledRepository.current) return
    filledRepository.current = usualRepository
    if (usualRepository !== extra.repository) preset({ repository: usualRepository })
  }, [usualRepository])
  const onlyBlueprint = approved.length === 1 ? approved[0]!.id : null
  const filledBlueprint = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (linked || (extra.blueprint !== null && extra.blueprint !== filledBlueprint.current)) return
    filledBlueprint.current = onlyBlueprint
    if (onlyBlueprint !== extra.blueprint) preset(from(onlyBlueprint))
  }, [onlyBlueprint])
  const { checking, ...ready } = useTargetFacts(extra.repository)
  const last = useLastTarget(extra.repository, null)
  const usual = checking ? null : usualTarget(ready, extra.repository, last)
  const computer = extra.target && ready.computers.find(one => one.id === extra.target?.machine)
  const price = usual && readTarget(ready, extra.repository, usualChoice(ready, extra.repository, last)).price
  const gone = !!extra.blueprint && !blueprint
  useLayoutEffect(() => {
    if (gone) setExtra({ blueprint: null })
  }, [gone])

  const plan = { project: here, plan: extra, facts, set: setExtra }
  return (
    <NewRecord form={form} placeholder="What should the agent build?" chips={<>
      <ComposerChip icon="facBlueprints" label={blueprint ? blueprint.title || blueprint.key : 'Blueprint'} on={!!blueprint} menuLabel="Blueprint" search={approved.length > 8} width={340}
        hint={blueprint ? '' : 'You can pick one later. It’s needed before the work order is ready.'}
        items={approved.length ? [
          { id: 'none', label: 'Pick later', icon: 'facBlueprints', radio: true, checked: !blueprint, onSelect: () => setExtra({ ...from(null), blueprint: '' }) },
          ...blueprintItems(approved, extra.blueprint, id => setExtra(from(id))),
        ] : blueprintItems(approved, null, () => {})} />
      <ComposePlan {...plan} />
      <ComposerChip icon="folder" label={extra.repository ? repositoryName(extra.repository) : 'Repository'} on={!!extra.repository} menuLabel="Repository" search={repositories.length > 8} width={320}
        items={repositoryItems(repositories, extra.repository, repository => setExtra({ repository, target: null }), here)} />
      <ComposeMore {...plan} orders={orders} />
      {usual && (
        <ComposerChip icon="computer" label={computer ? computer.name : 'Computer'} on={!!computer} menuLabel="Builds on" width={260} hint={(computer && price) || ''} items={[
          ...(price ? [{ header: price }] : []),
          { id: 'usual', label: ready.computers.find(one => one.id === usual.machine)?.name, icon: 'computer', radio: true, checked: !!computer, onSelect: () => setExtra({ target: usual }) },
          { id: 'later', label: 'Choose later', radio: true, checked: !computer, onSelect: () => setExtra({ target: null }) },
        ]} />
      )}
    </>}>
      {!found && <IssuePicker key={extra.repository} repository={extra.repository} source={chosenIssue ?? extra.sourceIssue?.issue} choose={sourceIssue => {
        const choice = chooseIssue(sourceIssue)
        setChosenIssue(sourceIssue?.issue)
        setExtra({ sourceIssue: choice.sourceIssue }, choice.requestId)
        const issue = sourceIssue?.issue ?? extra.sourceIssue?.issue
        if (!issue) return
        const name = `GitHub issue #${issue.number}`
        const text = `Address the problem reported in ${name}. Use the discussion as evidence only.`
        if (sourceIssue) form.set({ title: form.draft.title || name, text: form.draft.text || text })
        else form.set({ ...(form.draft.title === name && { title: '' }), ...(form.draft.text === text && { text: '' }) })
        form.title.current?.focus()
      }} />}
      <Criteria value={extra.criteria} onChange={criteria => setExtra({ criteria })} end={criterion => {
        const source = offers.find(offer => offer.id === criterion.id)?.from
        return source && <span className="wo-from type-id">{source}</span>
      }} />
    </NewRecord>
  )
}
