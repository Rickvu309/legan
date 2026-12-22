import type { Computer, MachineRepository } from '../../../../../shared/index.ts'
import { useStore } from '../../../lib/store.ts'

type WithRepositories = Pick<Computer, 'name'> & { repos?: MachineRepository[] | null }

export type RepositoryChoice = { key: string; name: string; computers: string[] }

export const repositoryName = (key: string): string => key.split('/').slice(1).join('/') || key

export function repositoriesOn(computers: readonly WithRepositories[]): RepositoryChoice[] {
  const found = new Map<string, RepositoryChoice>()
  for (const { name, repos } of computers) {
    for (const repo of repos ?? []) {
      const choice = found.get(repo.key) ?? { key: repo.key, name: repositoryName(repo.key), computers: [] }
      found.set(repo.key, { ...choice, computers: [...choice.computers, name] })
    }
  }
  return [...found.values()].toSorted((a, b) => a.name.localeCompare(b.name))
}

const NONE: never[] = []

export function useRepositories(chosen: string | null): RepositoryChoice[] {
  const listed = repositoriesOn(useStore(s => s.computers) ?? NONE)
  return !chosen || listed.some(one => one.key === chosen) ? listed : [...listed, { key: chosen, name: repositoryName(chosen), computers: [] }]
}
