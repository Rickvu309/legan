import type { Computer, MachineRepository } from '../../../../../shared/index.ts'
import { byText } from '../kit/byText.ts'
import { useFleet } from '../kit/fleet.ts'
import { repositoryName } from '../kit/repository.ts'
import { useRecords } from '../kit/useEdits.ts'

type WithRepositories = Pick<Computer, 'name'> & { repos?: MachineRepository[] | null }

export type RepositoryChoice = { key: string; name: string; computers: string[] }

export function repositoriesOn(computers: readonly WithRepositories[]): RepositoryChoice[] {
  const found = new Map<string, RepositoryChoice>()
  for (const { name, repos } of computers) {
    for (const repo of repos ?? []) {
      const choice = found.get(repo.key) ?? { key: repo.key, name: repositoryName(repo.key), computers: [] }
      found.set(repo.key, { ...choice, computers: [...choice.computers, name] })
    }
  }
  return [...found.values()].toSorted((a, b) => byText(a.name, b.name))
}

export function useRepositories(chosen: string | null): RepositoryChoice[] {
  const listed = repositoriesOn(useFleet().computers)
  return !chosen || listed.some(one => one.key === chosen) ? listed : [...listed, { key: chosen, name: repositoryName(chosen), computers: [] }]
}

export function useUsualRepository(project: string | null): string | null {
  const repositories = useRepositories(null)
  const orders = useRecords('workOrders', project ?? '')
  return orders.findLast(one => one.repository)?.repository ?? (repositories.length === 1 ? repositories[0]!.key : null)
}
