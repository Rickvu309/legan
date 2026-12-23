import { useMemo } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Badge, Button, Icon, SettingsCard, SettingsPage, SettingsRow, SettingsSection } from '../../../design-system/index.ts'
import { computersOf } from '../../../lib/agent/computer.ts'
import { hrefTo } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { ModulePanel } from '../frame/ModulePanel.tsx'
import { Phases } from './Phases.tsx'
import { computerState, labelUses, repositoryLines, type RepositoryLine } from './places.ts'
import './icons.ts'
import './settings.css'

const NONE: never[] = []
const COMPUTERS = '/settings/agents/computer'
const LABELS = '/settings/labels'
const computerPath = (id: string) => `/settings/computer/${encodeURIComponent(id)}`

export function Settings({ project }: { project: Project }) {
  return (
    <ModulePanel project={project} module="settings">
      <SettingsPage className="fac-set" title="Project settings" description={`What ${project.name} is planned with and built on.`}>
        <Phases key={project.id} project={project} />
        <Labels project={project.id} />
        <Places project={project.id} />
      </SettingsPage>
    </ModulePanel>
  )
}

function Labels({ project }: { project: string }) {
  const labels = useStore(s => s.labels)
  const orders = useStore(s => s.workOrders) ?? NONE
  const tests = useStore(s => s.testCases) ?? NONE
  const feedback = useStore(s => s.feedback) ?? NONE
  const themes = useStore(s => s.feedbackThemes) ?? NONE
  const uses = useMemo(() => labelUses(labels, { orders, tests, feedback, themes }, project), [labels, orders, tests, feedback, themes, project])
  return (
    <SettingsSection title="Labels" description="The ones this project uses. Labels are shared by the whole workspace." actions={<Button href={hrefTo(LABELS)}>Manage labels</Button>}>
      <SettingsCard flush>
        {uses.map(({ label, words }) => (
          <SettingsRow key={label.id} compact label={<><span className="fac-set-dot" style={{ background: label.color }} /><span className="fac-set-wrap">{label.name}</span></>}>{words}</SettingsRow>
        ))}
        {!uses.length && <SettingsRow compact className="fac-set-none" label="No labels used here yet" description="Add one to a work order, and it shows here." />}
      </SettingsCard>
    </SettingsSection>
  )
}

function Places({ project }: { project: string }) {
  const listed = useStore(s => s.computers)
  const computer = useStore(s => s.computer)
  const orders = useStore(s => s.workOrders) ?? NONE
  const { synced, list } = useMemo(() => computersOf({ computers: listed, computer }), [listed, computer])
  const lines = useMemo(() => repositoryLines(list, orders, project), [list, orders, project])
  const pageOf = (id: string) => hrefTo(synced ? computerPath(id) : COMPUTERS)
  return (
    <>
      <SettingsSection title="Repositories" description="Where work orders build, and the checks that run with each attempt.">
        <SettingsCard flush>
          {lines.map(line => (
            <SettingsRow key={line.key} className="fac-set-place" icon="folder" label={<span className="fac-set-wrap">{line.name}</span>} description={<Where line={line} />}
              href={line.places.length === 1 ? pageOf(line.places[0]!.id) : hrefTo(COMPUTERS)}>
              {line.orders > 0 && <span>{line.orders === 1 ? '1 work order' : `${line.orders} work orders`}</span>}
              <Icon name="chevronRight" className="fac-set-go" />
            </SettingsRow>
          ))}
          {!lines.length && <SettingsRow compact className="fac-set-none" label="No repositories yet" description={list.length ? 'Add one from its folder on a computer. The computer’s page has the command.' : 'Add a computer first, then a repository on it.'} />}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Computers" description="They build this project’s work orders. Every project shares them." actions={<Button href={hrefTo(COMPUTERS)}>Manage computers</Button>}>
        <SettingsCard flush>
          {list.map(one => {
            const state = computerState(one)
            return (
              <SettingsRow key={one.id} className="fac-set-place" icon="computer" label={<span className="fac-set-wrap">{one.name}</span>} description={state.note} href={pageOf(one.id)}>
                <span className="fac-set-mark"><Badge dot tone={state.tone} />{state.label}</span>
                <Icon name="chevronRight" className="fac-set-go" />
              </SettingsRow>
            )
          })}
          {!list.length && <SettingsRow compact className="fac-set-none" label="No computers yet" description="Work orders build on your own computer. Add one to start." />}
        </SettingsCard>
      </SettingsSection>
    </>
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
