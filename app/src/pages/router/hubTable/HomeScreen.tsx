import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react'
import type { Computer, PlansLeft } from '../../../../../shared/index.ts'
import { Button, Icon } from '../../../design-system/index.ts'
import { useAccounts } from '../../../lib/accounts/accounts.ts'
import { isSharedComputer, isWindows } from '../../../lib/agent/computer.ts'
import { factoryOn } from '../../../lib/available.ts'
import { docsUrl } from '../../../lib/docs/docs.ts'
import { followLeft } from '../../../lib/planWindows/planLeft.ts'
import { useRoute } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { headlineOf, type Headline } from '../headline.ts'
import type { WeekRead } from '../hubUsage.tsx'
import { runningNow } from '../jobs.ts'
import { useWorkPlace } from '../workPlace.ts'
import { useMayHaveHub } from '../mayHave.ts'
import { useHomeHub, useIsJoined, useMyComputers, useMySetup } from '../mine.ts'
import { computerPath } from '../moved.ts'
import { GettingStarted, HomeJobsPart, HomeWeekPart, HowItWorks, WhyAHub, type GuideState } from './HomeParts.tsx'
import { EmptyStage, HomeStage, emptyPlaces, homePlaces, type HomeTable, type Place } from './HomeStage.tsx'
import { Dot, Intro } from './HubThings.tsx'
import { homeAccounts, homeComputers, homeJobs } from './homeFacts.ts'
import { useNow } from './live.ts'
import { useRoom } from './room.ts'
import { shortName } from './tableFacts.ts'
import type { Room } from './tableLayout.ts'
import './hubTable.css'

const Running = lazy(() => import('./HubScreen.tsx').then(module => ({ default: module.Running })))

const NONE: never[] = []
const MY_COMPUTERS = 'My computers'
const MY_AI = 'My AI'
const ALL_JOBS = 'What happened'
const TOKENS = 'Tokens'

function toSection(name: string) {
  const title = document.querySelector<HTMLElement>(`.hubt-below section[aria-label="${name}"] h2`)
  if (!title) return
  title.tabIndex = -1
  title.focus({ preventScroll: true })
  title.scrollIntoView({ block: 'start' })
}

function usePlansLeft(): PlansLeft | null {
  const [left, setLeft] = useState<PlansLeft | null>(null)
  const checked = useStore(s => s.agentAccounts?.map(account => account.checkedAt).join())
  useEffect(() => followLeft(setLeft), [checked])
  return left
}

function guideFor(computers: readonly Computer[], calm: boolean, text: string): GuideState {
  const online = computers.filter(computer => computer.status === 'online')
  const able = online.filter(computer => !isWindows(computer))
  const windowsOnly = online.length > 0 && able.length === 0
  const target = able[0] ?? online[0] ?? computers[0] ?? null
  const computerNote = windowsOnly
    ? 'Legan works on Mac and Linux computers. Add one to run jobs.'
    : !online.length
      ? computers.length === 1 ? `${computers[0]!.name} is offline. Wake it up or start Legan there.` : 'All your computers are offline. Wake one up or start Legan on it.'
      : computers.length === 1 ? `${computers[0]!.name} is connected and online.` : `${online.length} of ${computers.length} computers are online.`
  const aiNote = calm
    ? `${text} Sign-ins stay on your computer.`
    : target ? `${text} Open ${shortName(target.name)} to finish setup.` : text
  return {
    computers: computers.length,
    online: online.length,
    windowsOnly,
    ready: calm,
    computerNote,
    aiNote,
    target: target ? { id: target.id, name: target.name } : null,
    onAddComputer: () => actions.addComputer?.(),
  }
}

function Mine({ room, headline: { title, text, calm }, week }: { room: Room; headline: Headline; week: WeekRead }) {
  const now = useNow()
  const computers = useMyComputers()
  const setup = useMySetup()
  const accounts = useStore(s => s.agentAccounts) ?? NONE
  const runs = useStore(s => s.agentRuns) ?? NONE
  const sessions = useStore(s => s.agentSessions) ?? NONE
  const factory = useStore(factoryOn)
  const joined = useIsJoined()
  const { open, failed } = useMayHaveHub(!setup)
  const list = useAccounts()
  const left = usePlansLeft()
  const place: Place = setup ? 'goes_on' : joined || open === false || failed ? 'none' : open ? 'invites' : 'waits'
  const held = homeAccounts({ computers, accounts, list, left, now })
  const table: HomeTable = { computers: homeComputers(computers, runs, held), accounts: held, place }
  const goesOn = setup ? { machine: setup, name: computers.find(({ id }) => id === setup)?.name ?? 'Your hub' } : null
  const { layout } = homePlaces(table, room, !calm)
  const guide = !runs.length ? guideFor(computers, calm, text) : null
  const online = computers.filter(computer => computer.status === 'online')
  const windowsOnly = online.length > 0 && online.every(isWindows)
  const fixTarget = online.find(computer => !isWindows(computer)) ?? computers[0]
  return (
    <>
      <div className="hubt-top" data-small={layout.small || undefined}>
        <Intro title={title} width={layout.intro} still wide>
          {calm ? <p className="hubt-status"><span role="status"><Dot tone="review">{text}</Dot></span></p> : (
            <div className="hubt-news" role="status">
              <p>{text}</p>
              {windowsOnly
                ? <Button size="sm" kind="primary" onClick={() => actions.addComputer?.()}>Add Mac or Linux</Button>
                : fixTarget && <Button size="sm" kind="primary" to={computerPath(fixTarget.id)}>Open {shortName(fixTarget.name)}</Button>}
            </div>
          )}
        </Intro>
        <HomeStage table={table} room={room} news={!calm} hubPrimary={calm && runs.length > 0} goesOn={goesOn} does={{ computers: () => toSection(MY_COMPUTERS), accounts: () => toSection(MY_AI) }} />
      </div>
      {guide ? <GettingStarted state={guide} /> : (
        <div className="hubt-parts">
          <HomeJobsPart jobs={homeJobs({ runs, sessions, computers, factory, now })} onAll={() => toSection(ALL_JOBS)} />
          <HomeWeekPart read={week} now={now} onAll={() => toSection(TOKENS)} />
          {place === 'invites' && <WhyAHub />}
        </div>
      )}
    </>
  )
}

function Nobody({ room, headline: { title, text }, shared }: { room: Room; headline: Headline; shared: readonly Computer[] }) {
  const layout = emptyPlaces(room)
  const sharedOnline = shared.some(computer => computer.status === 'online')
  const hasShared = shared.length > 0
  const work = useWorkPlace()
  return (
    <>
      <div className="hubt-top" data-small={layout.small || undefined}>
        <Intro title={hasShared ? (sharedOnline ? 'Your team’s computers are ready' : 'Shared computers are offline') : title} width={layout.intro} still wide>
          <div className="hubt-news">
            <p>{hasShared ? 'Run work on the shared computers below, or add your own computer for private work.' : text} <a className="s-learn" href={docsUrl('connectComputer')} target="_blank" rel="noreferrer">Learn more</a></p>
            <div className="hubt-news-acts">
              {hasShared && <Button kind="primary" icon="openOut" to={work.to}>Open {work.name}</Button>}
              <Button kind={hasShared ? 'secondary' : 'primary'} onClick={() => actions.addComputer?.()}>Add computer</Button>
              {!hasShared && <span className="hubt-trust-inline"><Icon name="shield" size={13} />Sign-ins stay on your computer</span>}
            </div>
          </div>
        </Intro>
        <EmptyStage room={room} layout={layout} />
      </div>
      {!hasShared && <HowItWorks />}
    </>
  )
}

export function HomeScreen({ week, children }: { week: WeekRead; children: ReactNode }) {
  const [ref, room] = useRoom()
  const [row, setRow] = useState<HTMLElement | null>(null)
  const computers = useMyComputers()
  const shared = useStore(s => s.computers ?? NONE).filter(isSharedComputer)
  const hub = useHomeHub()
  const accounts = useStore(s => s.agentAccounts) ?? NONE
  const running = useStore(s => runningNow(s.computers ?? NONE, s.agentRuns ?? NONE))
  const headline = headlineOf(computers, accounts, running, useAccounts())
  const { to } = useRoute().query
  const ready = !!room
  useEffect(() => { if (ready && to === 'jobs') toSection(ALL_JOBS) }, [ready, to])
  return (
    <div ref={setRow} className="hubt-row"><div ref={ref} className="hubt" data-home>
      {room && row && (hub ? <Suspense fallback={<div aria-busy="true" />}><Running key={hub.machine} hub={hub} room={room} row={row} query={{}} notice={headline.calm ? null : `${headline.title}. ${headline.text}`} /></Suspense> : computers.length ? <Mine room={room} headline={headline} week={week} /> : <Nobody room={room} headline={headline} shared={shared} />)}
      <div className="s-panel hubt-below">{children}</div>
    </div></div>
  )
}
