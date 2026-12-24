import { Fragment, useMemo } from 'react'
import { Icon, SettingsCard, SettingsRow, SettingsSection } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { computersPath } from '../frame/paths.ts'
import { useFleet } from '../kit/fleet.ts'
import { TryRow } from '../target/Tries.tsx'
import { repositoryLines, type RepositoryLine } from './places.ts'

const NONE: never[] = []

export function Repositories({ project }: { project: string }) {
  const { computers: list, demo } = useFleet()
  const orders = useStore(s => s.workOrders) ?? NONE
  const lines = useMemo(() => repositoryLines(list, orders, project), [list, orders, project])
  const pageOf = (id: string, at: string) => hrefTo(demo ? computersPath(project) : computersPath(project, id, at))
  return (
    <SettingsSection title="Repositories" description="Where work orders build, and the checks that run with each attempt.">
      <SettingsCard flush>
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
        {!lines.length && <SettingsRow compact className="fac-set-none" label="No repositories yet" description={list.length ? 'Add one from its folder on a computer. The computer’s page has the command.' : 'Add a computer first, then a repository on it.'} />}
      </SettingsCard>
    </SettingsSection>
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
