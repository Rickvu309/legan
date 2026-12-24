import { useLayoutEffect, useMemo, type ComponentProps, type ReactNode } from 'react'
import type { Computer } from '../../../../shared/index.ts'
import { Button, Crumbs, Icon, Panel, SettingsCard, SettingsPage, SettingsRow, SettingsSection, confirmDialog, useHotkey } from '../../design-system/index.ts'
import { computersOf } from '../../lib/agent/computer.ts'
import { docsUrl } from '../../lib/docs/docs.ts'
import { api, type ApiError } from '../../lib/remote/index.ts'
import { navigate } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { headlineOf } from './headline.ts'
import { jobsOn, type Job } from './jobs.ts'
import { MODELS, ROUTER, computerPath, movedTo } from './moved.ts'

type Route = { params: Record<string, string>; path: string }

type ComputersAt = ComponentProps<NonNullable<typeof actions.Computers>>['at']

const NONE: never[] = []

const stop = ({ run, title }: Job) => confirmDialog({
  title: `Stop “${title}”?`, body: 'Legan keeps the work so far.', danger: true, confirm: 'Stop job',
  onConfirm: () => api().runs.stop(run).catch((error: ApiError) => {
    throw new Error(error.network ? 'Legan can’t be reached right now, so this job still runs. Try again.' : 'Legan couldn’t stop this job. Try again.', { cause: error })
  }),
})

const JobRow = ({ job }: { job: Job }) => (
  <SettingsRow className="pc-row" label={job.title} description={job.says}>
    {job.stops && <Button size="sm" kind="danger" aria-label={`Stop ${job.title}`} onClick={() => stop(job)}>Stop</Button>}
  </SettingsRow>
)

function useAt(): { at: ComputersAt; running: number } {
  const computers: Computer[] = useStore(s => s.computers) ?? NONE
  const runs = useStore(s => s.agentRuns) ?? NONE
  const sessions = useStore(s => s.agentSessions) ?? NONE
  return useMemo(() => {
    const jobs = new Map(computers.map(computer => [computer.id, jobsOn(computer, runs, sessions)]))
    return {
      running: computers.reduce((n, { id, status }) => n + (status === 'online' ? jobs.get(id)!.length : 0), 0),
      at: {
        list: ROUTER, one: computerPath,
        defaults: { title: 'Models', description: 'Choose the model each program uses for new work.' },
        jobs: id => jobs.get(id)?.map(job => <JobRow key={job.run} job={job} />) ?? NONE,
      },
    }
  }, [computers, runs, sessions])
}

function Home({ at, running, Parts }: { at: ComputersAt; running: number; Parts: NonNullable<typeof actions.Computers> }) {
  const computers = useStore(s => s.computers) ?? NONE
  const accounts = useStore(s => s.agentAccounts) ?? NONE
  const { title, text } = headlineOf(computers, accounts, running)
  const none = !computers.length
  return (
    <SettingsPage className="s-page" title={title} description={none ? <>{text} <a className="s-learn" href={docsUrl('connectComputer')} target="_blank" rel="noreferrer">Learn more</a></> : text}
      actions={<Button kind={none ? 'primary' : 'secondary'} onClick={() => actions.addComputer?.()}>Add computer</Button>}>
      {!none && (
        <SettingsSection className="s-section" title="My computers">
          <SettingsCard flush>
            <Parts at={{ ...at, part: 'computers' }} id={null} />
            <SettingsRow compact to={MODELS} label="Models and permissions"><Icon name="chevronRight" /></SettingsRow>
          </SettingsCard>
        </SettingsSection>
      )}
      {!none && <Parts at={{ ...at, part: 'ai' }} id={null} />}
    </SettingsPage>
  )
}

function Router({ params, path }: Route) {
  const { id } = params
  const synced = useStore(s => computersOf(s).synced)
  const name = useStore(s => s.computers?.find(computer => computer.id === id)?.name)
  const { at, running } = useAt()
  useHotkey('escape', () => navigate(ROUTER), { enabled: path !== ROUTER })
  const { Computers: Parts } = actions
  if (!Parts) return <Panel title="Router" aria-busy="true" />
  let title: ReactNode = 'Router'
  if (path !== ROUTER) title = <Crumbs items={[{ label: 'Router', to: ROUTER }, { label: id ? name ?? 'Computer' : 'Models and permissions' }]} />
  return (
    <Panel key={path} title={title} bodyClassName="s-panel">
      {id ? <Parts at={at} id={id} />
        : !synced ? <Parts at={at} id={null} />
          : path === MODELS ? <Parts at={{ ...at, part: 'models' }} id={null} />
            : <Home at={at} running={running} Parts={Parts} />}
    </Panel>
  )
}

function Moved({ params }: Route) {
  const to = movedTo(params)
  useLayoutEffect(() => navigate(to, { replace: true }), [to])
  return <Panel title="Router" aria-busy="true" />
}

export const routes = [
  { path: '/router', area: 'router', Component: Router },
  { path: '/router/models', area: 'router', Component: Router },
  { path: '/router/computer/:id', area: 'router', Component: Router },
  { path: '/settings/agents/computer', area: 'router', Component: Moved },
  { path: '/settings/computer', area: 'router', Component: Moved },
  { path: '/settings/computer/:id', area: 'router', Component: Moved },
]
