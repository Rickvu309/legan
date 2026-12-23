import { copyWithToast } from '../../../design-system/index.ts'
import { leganCommand } from '../../../lib/agent/fixes.ts'
import { navigate } from '../../../lib/router.ts'
import { computersPath } from '../frame/paths.ts'
import type { RepositoryChoice } from './repositories.ts'

const ADD = leganCommand('repo add .')

export function repositoryItems(choices: readonly RepositoryChoice[], chosen: string | null, pick: (key: string) => void, project: string | null) {
  return [
    ...(choices.length ? [] : [
      { header: 'Add one on your computer. Run this in the repository’s folder.' },
      { id: 'copy', label: ADD, ariaLabel: `Copy ${ADD}`, icon: 'copy', onSelect: () => copyWithToast(ADD, 'Command copied') },
    ]),
    ...choices.map(({ key, name, computers }) => ({
      id: key, label: name, icon: 'folder', trail: computers.length > 1 ? `${computers.length} computers` : computers[0] ?? 'Not on a computer', radio: true, checked: key === chosen, onSelect: () => pick(key),
    })),
    ...(project ? [{ separator: true }, { id: 'computers', label: 'Open Computers', icon: 'computer', onSelect: () => navigate(computersPath(project, '', 'computer')) }] : []),
  ]
}
