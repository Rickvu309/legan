import { useMemo } from 'react'
import { isHubSource } from '../../../lib/hubs/hubs.ts'
import { getRoute, navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { addComputer, useTargetFacts } from '../target/useTarget.ts'
import { computersPath } from '../frame/paths.ts'
import { useFleet } from '../kit/fleet.ts'
import type { BuildAccess } from '../target/mayBuild.ts'
import type { OnFix } from '../target/ReadyList.tsx'
import { readinessOf } from '../target/readiness.ts'
import { accountOptions, readTarget, usualChoice, waitsForChoice } from '../target/target.ts'
import { ownAccount } from './ownAccount.ts'
import { repositoryLines } from './places.ts'
import { pointAt } from '../../../lib/pointAt.ts'

const NONE: never[] = []

export const NO_PICKER = ['choose_computer', 'choose_account'] as const

export function useReadiness(project: string, computer: string | null, access: BuildAccess) {
  const orders = useStore(s => s.workOrders) ?? NONE
  const { computers } = useFleet()
  const people = useStore(s => s.people)
  const repository = useMemo(() => {
    const lines = repositoryLines(computers, orders, project)
    return (lines.find(one => one.orders) ?? lines.find(one => one.places.some(place => !computer || place.id === computer)))?.key ?? null
  }, [computers, orders, project, computer])
  const { checking, retry, ...facts } = useTargetFacts(repository)
  const usual = facts.answer?.usual ?? usualChoice(facts, repository, null)
  const ruled = isHubSource(usual.account) && usual.machine === computer
  const choice = computer && !ruled ? { machine: computer, account: ownAccount(facts, computer), model: null } : { ...usual, account: usual.account ?? ownAccount(facts, usual.machine) }
  const known = choice.account || !facts.accounts.length || waitsForChoice(accountOptions(facts, choice.machine)) ? facts : { ...facts, accounts: NONE }
  const nameOf = (person: string) => people.find(one => one.id === person)?.name
  const ready = readinessOf({ facts: known, repository, choice, state: readTarget(known, repository, choice), nameOf }, access.mayBuild)
  const onFix: OnFix = (does, at, part) => {
    if (does === 'add_computer') {
      document.activeElement?.closest<HTMLElement>('[data-ready]')?.focus({ preventScroll: true })
      return addComputer()
    }
    if (does === 'retry') return retry()
    const to = computersPath(project, at ?? '', part ?? 'title')
    if (getRoute().path === to.split('?')[0]) return pointAt(part ?? 'title')
    navigate(to)
  }
  const answered = !facts.computers.length || (!!facts.answer && !facts.failed)
  return { ready, answered, failed: facts.failed, checking, retry, onFix }
}
