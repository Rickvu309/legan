import { navigate } from '../../../lib/router.ts'
import type { RepositoryChoice } from './repositories.ts'

export function repositoryItems(choices: readonly RepositoryChoice[], chosen: string | null, pick: (key: string) => void) {
  return [
    ...(choices.length ? [] : [{ header: 'Add one on your computer with legan repo add .' }]),
    ...choices.map(({ key, name, computers }) => ({
      id: key, label: name, icon: 'folder', trail: computers.length > 1 ? `${computers.length} computers` : computers[0] ?? 'Not on a computer', radio: true, checked: key === chosen, onSelect: () => pick(key),
    })),
    { separator: true },
    { id: 'computers', label: 'Open Computers', icon: 'computer', onSelect: () => navigate('/settings/agents/computer') },
  ]
}
