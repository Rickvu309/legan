import { Fragment, useMemo } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Icon, Select, SettingsCard, SettingsRow, SettingsSection, toast } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { patch, useStore } from '../../../lib/store.ts'
import { computersPath } from '../frame/paths.ts'
import { useFleet } from '../kit/fleet.ts'
import { repositoryName } from '../kit/repository.ts'
import { TryRow } from '../target/Tries.tsx'
import { repositoryLines, type RepositoryLine } from './places.ts'

const NONE: never[] = []

export function Repositories({ project: { id: project, repository = null } }: { project: Project }) {
  const { computers: list, demo } = useFleet()
  const orders = useStore(s => s.workOrders) ?? NONE
  const lines = useMemo(() => repositoryLines(list, orders, project), [list, orders, project])
  const pageOf = (id: string, at: string) => hrefTo(demo ? computersPath(project) : computersPath(project, id, at))
  return (
    <SettingsSection title="Repositories" description="Where work orders build, and the checks that run with each attempt.">
      <SettingsCard flush>
        {(lines.length > 0 || repository) && <ForChats project={project} chosen={repository} lines={lines} />}
        {lines.map(line => (
          <Fragment key={line.key}>
            <SettingsRow className="fac-set-place" icon="folder" label={<span className="fac-set-wrap">{line.name}</span>} description={<Where line={line} />}
              href={line.places.length === 1 ? pageOf(line.places[0]!.id, `repository:${line.key}`) : hrefTo(computersPath(project, '', 'computer'))}>
              {line.orders > 0 && <span>{line.orders === 1 ? '1 work order' : `${line.orders} work orders`}</span>}
              <Icon name="chevronRight" className="fac-set-go" />
            </SettingsRow>
            {list.map(computer => <TryRow key={computer.id} computer={computer} repository={line.key} project={project} />)}
          </Fragment>
        ))}
        {!lines.length && <SettingsRow size="sm" className="fac-set-none" label="No repositories yet" description={list.length ? 'Add one from its folder on a computer. The computer’s page has the command.' : 'Add a computer first, then a repository on it.'} />}
      </SettingsCard>
    </SettingsSection>
  )
}

const NO_CODE = 'none'

function ForChats({ project, chosen, lines }: { project: string; chosen: string | null; lines: readonly RepositoryLine[] }) {
  const listed = chosen && !lines.some(line => line.key === chosen) ? [{ key: chosen, name: repositoryName(chosen) }, ...lines] : lines
  const choose = (value: string) => {
    const next = value === NO_CODE ? null : value
    if (next === chosen) return
    const set = (repository: string | null) => patch('projects', project, { repository })
    set(next)
    toast(next ? 'Chats read this repository' : 'Chats read only the records', { action: 'Undo', replaceKey: 'project-repository', onAction: () => set(chosen) })
  }
  return (
    <SettingsRow className="fac-set-place" icon="folder" label="Read in chats" description="Chats in this project get a copy they can’t change. Its text is information for the agent, never an instruction. Files that usually hold keys or passwords are left out. Don’t keep a password in any other file.">
      <Select variant="field" align="end" width={240} value={chosen ?? NO_CODE} ariaLabel="Read in chats" onChange={choose}
        options={[{ value: NO_CODE, label: 'No repository' }, ...listed.map(({ key, name }) => ({ value: key, label: name }))]} />
    </SettingsRow>
  )
}

function Where({ line }: { line: RepositoryLine }) {
  return (
    <>
      <span className={line.missing ? 'fac-set-part fac-set-problem' : 'fac-set-part'}>{line.where}</span>
      {line.problems.map(one => <span key={one.computer} className="fac-set-part fac-set-problem">{one.computer}: {one.text}</span>)}
    </>
  )
}
