import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useState, type MouseEvent, type ComponentProps, type ReactNode } from 'react'
import type { AgentRun } from '../../../../shared/index.ts'
import { Button, Crumbs, Icon, Panel, SettingsCard, SettingsPage, SettingsRow, SettingsSection, confirmDialog, hasOpenLayer, useHotkey } from '../../design-system/index.ts'
import { computersOf, isSharedComputer } from '../../lib/agent/computer.ts'
import { api, type ApiError } from '../../lib/remote/index.ts'
import { hrefTo, navigate } from '../../lib/router.ts'
import { useOrder } from '../../lib/order/useOrder.ts'
import { getState, useStore } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { factoryOn } from '../../lib/available.ts'
import { useTime } from '../../lib/presentation.ts'
import { recentText, whenText } from '../../lib/when.ts'
import { happened, type Past } from './happened.ts'
import { HubHome } from './hub.tsx'
import { UsedHubPage } from './hubUsed.tsx'
import { thisWeek } from './hubTokens.ts'
import { Tokens, useHubWeek, type WeekRead } from './hubUsage.tsx'
import { crumbLabel, removalText } from './hubFacts.ts'
import { JOB_GROUPINGS, JOB_WORDS } from './jobTokens.ts'
import { jobFocus, jobsOn, type Job } from './jobs.ts'
import { useHomeHub, useMyComputers, useMyHubUses, useMyHubs } from './mine.ts'
import { MODELS, ROUTER, computerPath, detailsMovedTo, hubPath, usedHubPath } from './moved.ts'
import { OrderRows, openOrder } from './order/AtItsLimit.tsx'
import { RouterSidebar } from './RouterSidebar.tsx'
import { pointAt } from '../../lib/pointAt.ts'
import { whenThere } from '../../lib/whenThere.ts'

type Route = { params: Record<string, string>; query: Record<string, string>; path: string }

type ComputersAt = ComponentProps<NonNullable<typeof actions.Computers>>['at']

actions.sidebars['router'] = RouterSidebar
actions.OrderRows = OrderRows
actions.openOrder = openOrder

const HomeScreen = lazy(() => import('./hubTable/HomeScreen.tsx').then(module => ({ default: module.HomeScreen })))
const HubScreen = lazy(() => import('./hubTable/HubScreen.tsx').then(module => ({ default: module.HubScreen })))
const HubHead = lazy(() => import('./hubTable/HubScreen.tsx').then(module => ({ default: module.HubHead })))

const NONE: never[] = []

const stop = ({ run, title }: Pick<Job, 'run' | 'title'>) => confirmDialog({
  title: `Stop “${title}”?`, body: 'Work that isn’t finished, such as an answer, a document or a deck, may not be saved.', tone: 'danger', confirm: 'Stop job',
  onConfirm: () => api().runs.stop(run).catch((error: ApiError) => {
    throw new Error(error.network ? 'Legan couldn’t confirm the stop. Check the job and try again.' : 'Legan couldn’t stop this job. Try again.', { cause: error })
  }),
})

function restoreJobFocus(control: HTMLElement) {
  const row = control.closest('.pc-row')
  const card = row?.closest<HTMLElement>('.setlist-card')
  const link = row?.querySelector<HTMLElement>('.pc-link')
  const links = card && link ? [...card.querySelectorAll<HTMLElement>('.pc-link')] : []
  const heading = card?.closest('.setlist-section')?.querySelector<HTMLElement>('h2')
  const page = (card?.closest('.hubt') ?? card?.closest('.setlist-page'))?.querySelector<HTMLElement>('h1')
  return () => requestAnimationFrame(() => {
    if (control === link && row?.isConnected) return
    if (hasOpenLayer() || document.activeElement !== document.body && document.activeElement !== control) return
    const target = link?.isConnected ? link : link ? jobFocus(links, link, heading, page) : card
    if (!target?.isConnected) return
    if (!target.matches('a')) target.tabIndex = -1
    target.focus({ preventScroll: true })
  })
}

function watchJobLink(link: HTMLAnchorElement | null) {
  if (!link) return
  return () => {
    if (document.activeElement === link && !hasOpenLayer()) restoreJobFocus(link)()
  }
}

const StopButton = ({ job }: { job: Pick<Job, 'run' | 'title'> }) => (
  <Button size="sm" kind="danger" aria-label={`Stop ${job.title}`} onClick={async ({ currentTarget }) => {
    const restore = restoreJobFocus(currentTarget)
    if (await stop(job)) restore()
  }}>Stop</Button>
)

const JobRow = ({ job }: { job: Job }) => (
  <SettingsRow className="pc-row" label={job.to ? <a ref={watchJobLink} className="pc-link" href={hrefTo(job.to)}>{job.title}</a> : job.title} description={job.says}>
    {job.stops && <StopButton job={job} />}
  </SettingsRow>
)

function Jobs({ id, around = rows => rows }: { id: string; around?: ((rows: ReactNode) => ReactNode) | undefined }) {
  const computer = useStore(s => s.computers?.find(one => one.id === id))
  const runs = useStore(s => s.agentRuns) ?? NONE
  const sessions = useStore(s => s.agentSessions) ?? NONE
  const factory = useStore(factoryOn)
  const jobs = computer ? jobsOn(computer, runs, sessions, factory) : NONE
  return jobs.length > 0 && around(jobs.map(job => <JobRow key={job.run} job={job} />))
}

const FIRST = 10
const MORE = 20

function stayInList({ currentTarget }: MouseEvent<HTMLElement>) {
  const card = currentTarget.closest<HTMLElement>('.setlist-card')
  requestAnimationFrame(() => {
    if (!card || document.activeElement !== document.body) return
    card.tabIndex = -1
    card.focus({ preventScroll: true })
  })
}

const PastRow = ({ job: { run, title, state, at, says, to, stops }, time }: { job: Past; time: (text: string) => string }) => {
  const when = recentText(at) ?? time(whenText(at))
  const description = `${when.charAt(0).toUpperCase()}${when.slice(1)}. ${says}`
  const [startedWithStop] = useState(stops)
  const separate = startedWithStop || stops
  const label = separate && to ? <a className="pc-link" href={hrefTo(to)}>{title}</a> : title
  return (
    <SettingsRow className="pc-row pc-past" label={label} description={description} {...(!separate && to && { to })}>
      <span className="pc-state">{state}</span>
      {stops && <StopButton job={{ run, title }} />}
    </SettingsRow>
  )
}

function useNewestEnd(): string {
  return useStore(s => (s.agentRuns ?? NONE).reduce((newest, { endedAt }: AgentRun) => endedAt && endedAt > newest ? endedAt : newest, ''))
}

function Work({ current, now }: { current: string; now: WeekRead }) {
  const hub = [useMyHubs(), useMyHubUses()].some(hubs => hubs.length)
  return (
    <>
      <WhatHappened since={now.answer?.week?.since ?? null} />
      <Tokens key={current} id="" call="jobs" groupings={JOB_GROUPINGS} words={JOB_WORDS} current={current} now={now}
        description={`Tokens your jobs used, as each program reported them.${hub ? ' Jobs through a hub are counted here and on the hub’s page.' : ''}`} />
    </>
  )
}

function WhatHappened({ since }: { since: string | null }) {
  const time = useTime()
  const [shown, setShown] = useState(FIRST)
  const runs = useStore(s => s.agentRuns) ?? NONE
  const sessions = useStore(s => s.agentSessions) ?? NONE
  const computers = useStore(s => s.computers)
  const factory = useStore(factoryOn)
  const { names, at } = useOrder(runs.some(({ choice }) => choice?.order))
  const jobs = useMemo(() => happened({ runs, sessions, computers, factory, since, names, now: at }), [runs, sessions, computers, factory, since, names, at])
  return (
    <SettingsSection className="s-section" title="What happened" description="Your latest jobs, and why each ran where it did.">
      <SettingsCard flush>
        {jobs.length ? jobs.slice(0, shown).map(job => <PastRow key={job.run} job={job} time={time} />) : <SettingsRow label="No jobs yet" description="They show here when Legan starts one." />}
        {jobs.length > shown && <SettingsRow size="sm" label="Show more" onClick={event => { stayInList(event); setShown(shown + MORE) }} />}
      </SettingsCard>
    </SettingsSection>
  )
}

const AT: ComputersAt = {
  list: ROUTER, one: computerPath,
  defaults: { title: 'Models', description: 'Choose the model each program uses for new work.' },
  defaultOnHome: true,
  jobs: (id, around) => <Jobs id={id} around={around} />,
  leaves: id => removalText(id, getState().hubs ?? NONE, getState().hubUses ?? NONE),
}
const COMPUTERS_AT: ComputersAt = { ...AT, part: 'computers' }
const SHARED_AT: ComputersAt = { ...AT, part: 'shared' }
const AI_AT: ComputersAt = { ...AT, part: 'ai' }
const WORK_AT: ComputersAt = { ...AT, part: 'work' }
const MODELS_AT: ComputersAt = { ...AT, part: 'models' }

function Home({ Parts, back }: { Parts: NonNullable<typeof actions.Computers>; back: string | null }) {
  const places = useMyComputers()
  const none = !places.length
  const own = places.some(computer => !isSharedComputer(computer))
  const asked = useStore(s => !!s.computers?.some(computer => computer.may?.answer))
  const hub = useHomeHub()
  const ran = useStore(s => !!s.agentRuns?.length)
  const current = thisWeek()
  const week = useHubWeek('', current, 'jobs', useNewestEnd())
  const head = hub ? <Suspense fallback={null}><HubHead id={hub.machine} /></Suspense> : !none && <Button size="sm" icon="computerAdd" onClick={() => actions.addComputer?.()}>Add computer</Button>
  return (
    <Panel title="Router" actions={<>{back && <BackTo to={back} />}{head}</>}>
      <Suspense fallback={<div aria-busy="true" />}>
        <HomeScreen week={week}>
          {(!none || ran || asked) && (
            <SettingsPage className="s-page">
              {own && (
                <SettingsSection className="s-section" title="My computers">
                  <SettingsCard flush>
                    <Parts at={COMPUTERS_AT} id={null} />
                    <SettingsRow size="sm" to={MODELS} label="Models and permissions"><Icon name="chevronRight" /></SettingsRow>
                  </SettingsCard>
                </SettingsSection>
              )}
              <Parts at={SHARED_AT} id={null} />
              {!none && <Parts at={AI_AT} id={null} />}
              {!none && <Parts at={WORK_AT} id={null} />}
              <HubHome />
              <Work current={current} now={week} />
            </SettingsPage>
          )}
        </HomeScreen>
      </Suspense>
    </Panel>
  )
}

function HubScreenPage({ params: { id }, query }: Pick<Route, 'params' | 'query'>) {
  const synced = useStore(s => computersOf(s).synced)
  const name = useStore(s => s.computers?.find(computer => computer.id === id)?.name)
  useHotkey('escape', () => id && query['open'] ? navigate(hubPath(id), { replace: true }) : navigate(ROUTER))
  const waiting = <div aria-busy="true" />
  return (
    <Panel title={<Crumbs items={[{ label: 'Router', to: ROUTER }, { label: id ? crumbLabel(name) : 'Set up a hub' }]} />} actions={id && synced && <Suspense fallback={null}><HubHead id={id} /></Suspense>}>
      {synced ? <Suspense fallback={waiting}><HubScreen key={id} id={id} query={query} /></Suspense> : waiting}
    </Panel>
  )
}

const backOf = (query: Route['query']): string | null => query['back']?.startsWith('/factory/') ? query['back'] : null

function BackTo({ to }: { to: string }) {
  const project = useStore(s => s.projects.find(one => one.id === to.split('/')[2])?.name)
  return <Button size="sm" icon="arrowLeft" to={to}>{project ? `Back to ${project}` : 'Back'}</Button>
}

function Router({ params, path, query }: Route) {
  const { id } = params
  const back = backOf(query)
  const pointed = query['at']
  useEffect(() => {
    if (pointed && id) whenThere('.s-panel h1', () => pointAt(pointed, '.s-panel'))
  }, [pointed, id])
  const synced = useStore(s => computersOf(s).synced)
  const name = useStore(s => s.computers?.find(computer => computer.id === id)?.name)
  const owner = useStore(s => s.hubUses?.find(use => use.machine === id)?.name)
  const used = !!id && path === usedHubPath(id)
  useHotkey('escape', () => navigate(back ?? ROUTER), { enabled: path !== ROUTER || !!back })
  const { Computers: Parts } = actions
  if (!Parts) return <Panel title="Router" aria-busy="true" />
  if (path === ROUTER && synced) return <Home Parts={Parts} back={back} />
  let title: ReactNode = 'Router'
  if (path !== ROUTER) title = <Crumbs items={[{ label: 'Router', to: ROUTER }, { label: used ? crumbLabel(owner, 'of') : id ? name ?? 'Computer' : 'Models and permissions' }]} />
  return (
    <Panel key={path} title={title} bodyClassName="s-panel" actions={back && <BackTo to={back} />}>
      {used ? <UsedHubPage id={id} />
        : id ? <Parts at={AT} id={id} />
        : !synced ? <Parts at={AT} id={null} />
          : <Parts at={MODELS_AT} id={null} />}
    </Panel>
  )
}

function Moves({ to }: { to: string }) {
  useLayoutEffect(() => navigate(to, { replace: true }), [to])
  return <Panel title="Router" aria-busy="true" />
}

const HubDetailsMoved = ({ params: { id }, query: { part } }: Route) => <Moves to={detailsMovedTo(id!, part)} />

export const routes = [
  { path: '/router', area: 'router', layout: 'router', Component: Router },
  { path: '/router/models', area: 'router', layout: 'router', Component: Router },
  { path: '/router/computer/:id', area: 'router', layout: 'router', Component: Router },
  { path: '/router/hub', area: 'router', layout: 'router', Component: HubScreenPage },
  { path: '/router/hub/:id', area: 'router', layout: 'router', Component: HubScreenPage },
  { path: '/router/hub/:id/details', area: 'router', layout: 'router', Component: HubDetailsMoved },
  { path: '/router/used-hub/:id', area: 'router', layout: 'router', Component: Router },
]
