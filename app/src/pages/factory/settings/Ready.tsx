import { useMemo } from 'react'
import { Button, SettingsSection } from '../../../design-system/index.ts'
import { chosenComputer } from '../../../lib/agent/computer.ts'
import { getRoute, navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { computersPath, settingsPath } from '../frame/paths.ts'
import { useMayBuild } from '../target/mayBuild.ts'
import { ReadyList, type OnFix } from '../target/ReadyList.tsx'
import { readinessOf } from '../target/readiness.ts'
import { accountOptions, readTarget, type Choice, type Facts } from '../target/target.ts'
import { useTargetFacts } from '../target/useTarget.ts'
import { repositoryLines } from './places.ts'
import { pointAt } from './pointAt.ts'

const NONE: never[] = []
const NO_PICKER = ['choose_computer', 'choose_account'] as const

function ownAccount(facts: Facts, machine: string | null, agent: string): string | null {
  const options = accountOptions(facts, machine)
  const here = options.filter(one => one.account.machine === machine)
  return (here.find(one => one.account.agent === agent) ?? here[0] ?? options.find(one => !one.blocked))?.account.id ?? null
}

export function Ready({ project, computer }: { project: string; computer: string | null }) {
  const usual = useStore(s => s.computer)
  const orders = useStore(s => s.workOrders) ?? NONE
  const computers = useStore(s => s.computers) ?? NONE
  const machine = computer ?? chosenComputer(usual, computers)?.id ?? null
  const repository = useMemo(() => {
    const lines = repositoryLines(computers, orders, project)
    return (lines.find(one => one.orders) ?? lines.find(one => one.places.some(place => place.id === machine)))?.key ?? null
  }, [computers, orders, project, machine])
  const { checking, retry, ...facts } = useTargetFacts(repository)
  const mayBuild = useMayBuild()
  const choice: Choice = { machine, account: ownAccount(facts, machine, usual.agent), model: null }
  const known = choice.account || !facts.accounts.length ? facts : { ...facts, accounts: NONE }
  const ready = readinessOf({ facts: known, repository, choice, state: readTarget(known, repository, choice) }, mayBuild)
  const onFix: OnFix = (does, at, part) => {
    if (does === 'add_computer') return actions.addComputer?.()
    if (does === 'retry') return retry()
    const to = computersPath(project, at ?? '', part ?? 'title')
    if (getRoute().path === to.split('?')[0]) return pointAt(part ?? 'title')
    navigate(to)
  }
  return (
    <SettingsSection title={mayBuild ? 'Ready to build' : 'Build setup'} description={ready.says} {...(facts.failed && { actions: <Button size="sm" onClick={retry}>Try again</Button> })}>
      <ReadyList {...ready} mayBuild={mayBuild} checking={checking} onRetry={retry} onFix={onFix} repositories={settingsPath(project)} idle={NO_PICKER} />
    </SettingsSection>
  )
}
