import { copyWithToast } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { computersPath } from '../frame/paths.ts'
import { addRepository, findsCommands, leganCommand } from '../../../lib/agent/fixes.ts'
import { fleet } from '../kit/fleet.ts'
import type { RepositoryChoice } from './repositories.ts'

export function repositoryItems(choices: readonly RepositoryChoice[], chosen: string | null, pick: (key: string) => void, project: string | null) {
  const { computers } = fleet()
  const older = computers.find(one => !findsCommands(one.runnerVersion))
  const add = older ? addRepository(older) : leganCommand('repo add .')
  return [
    ...(choices.length ? [] : [
      { header: `Add one on your computer. Run this in the repository’s folder${older ? ', with your own commands.' : '. Legan finds the commands itself.'}` },
      { id: 'copy', label: 'Copy the command', ariaLabel: `Copy the command, ${add}`, icon: 'copy', onSelect: () => copyWithToast(add, 'Command copied') },
    ]),
    ...choices.map(({ key, name, computers }) => ({
      id: key, label: name, icon: 'folder', trail: computers.length > 1 ? `${computers.length} computers` : computers[0] ?? 'Not on a computer', radio: true, checked: key === chosen, onSelect: () => pick(key),
    })),
    ...(project ? [{ separator: true }, { id: 'computers', label: 'Open Computers', icon: 'computer', onSelect: () => navigate(computersPath(project, '', 'computer')) }] : []),
  ]
}
