import { useEffect, useState, type ReactNode } from 'react'
import type { PlansLeft } from '../../../../../shared/index.ts'
import { Button } from '../../../design-system/index.ts'
import { useAccounts } from '../../../lib/accounts/accounts.ts'
import { factoryOn } from '../../../lib/available.ts'
import { docsUrl } from '../../../lib/docs/docs.ts'
import { followLeft } from '../../../lib/planWindows/planLeft.ts'
import { useRoute } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { headlineOf, type Headline } from '../headline.ts'
import type { WeekRead } from '../hubUsage.tsx'
import { runningNow } from '../jobs.ts'
import { useMayHaveHub } from '../mayHave.ts'
import { useHomeHub, useIsJoined, useMyComputers, useMySetup } from '../mine.ts'
import { HomeJobsPart, HomeWeekPart, HowItWorks, WhyAHub } from './HomeParts.tsx'
import { EmptyStage, HomeStage, emptyPlaces, homePlaces, type HomeTable, type Place } from './HomeStage.tsx'
import { Running } from './HubScreen.tsx'
import { Intro } from './HubSetup.tsx'
import { Dot } from './HubThings.tsx'
import { homeAccounts, homeComputers, homeJobs } from './homeFacts.ts'
import { useNow } from './live.ts'
import { useRoom } from './room.ts'
import type { Room } from './tableLayout.ts'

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
  return (
    <>
      <div className="hubt-top" data-small={layout.small || undefined}>
        <Intro title={title} width={layout.intro} still wide>
          {calm ? <p className="hubt-status"><span role="status"><Dot tone="review">{text}</Dot></span></p> : <div className="hubt-news" role="status"><p>{text}</p></div>}
        </Intro>
        <HomeStage table={table} room={room} news={!calm} goesOn={goesOn} does={{ computers: () => toSection(MY_COMPUTERS), accounts: () => toSection(MY_AI) }} />
      </div>
      <div className="hubt-parts">
        <HomeJobsPart jobs={homeJobs({ runs, sessions, computers, factory, now })} onAll={() => toSection(ALL_JOBS)} />
        <HomeWeekPart read={week} now={now} onAll={() => toSection(TOKENS)} />
        {place === 'invites' && <WhyAHub />}
      </div>
    </>
  )
}

function Nobody({ room, headline: { title, text } }: { room: Room; headline: Headline }) {
  const layout = emptyPlaces(room)
  return (
    <>
      <div className="hubt-top" data-small={layout.small || undefined}>
        <Intro title={title} width={layout.intro} still wide>
          <div className="hubt-news"><p>{text} <a className="s-learn" href={docsUrl('connectComputer')} target="_blank" rel="noreferrer">Learn more</a></p><Button kind="primary" onClick={() => actions.addComputer?.()}>Add computer</Button></div>
        </Intro>
        <EmptyStage room={room} layout={layout} />
      </div>
      <HowItWorks />
    </>
  )
}

export function HomeScreen({ week, children }: { week: WeekRead; children: ReactNode }) {
  const [ref, room] = useRoom()
  const [row, setRow] = useState<HTMLElement | null>(null)
  const computers = useMyComputers()
  const hub = useHomeHub()
  const accounts = useStore(s => s.agentAccounts) ?? NONE
  const running = useStore(s => runningNow(s.computers ?? NONE, s.agentRuns ?? NONE))
  const headline = headlineOf(computers, accounts, running, useAccounts())
  const { to } = useRoute().query
  const ready = !!room
  useEffect(() => { if (ready && to === 'jobs') toSection(ALL_JOBS) }, [ready, to])
  return (
    <div ref={setRow} className="hubt-row"><div ref={ref} className="hubt" data-home>
      {room && row && (hub ? <Running key={hub.machine} hub={hub} room={room} row={row} query={{}} notice={headline.calm ? null : `${headline.title}. ${headline.text}`} /> : computers.length ? <Mine room={room} headline={headline} week={week} /> : <Nobody room={room} headline={headline} />)}
      <div className="s-panel hubt-below">{children}</div>
    </div></div>
  )
}
