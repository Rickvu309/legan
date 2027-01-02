import type { ReactNode } from 'react'
import { actions } from '../../shell/actions.ts'
import { IssuesPage } from './IssuesPage.tsx'
import { Triage } from './Triage.tsx'

type RouteProps = { params: { id: string }; query: Record<string, string> }

const MyIssues = ({ query }: RouteProps) => <IssuesPage mode="my" params={{}} query={query} />
const door = (id: string, page: ReactNode) => { const TeamDoor = actions.TeamDoor; return TeamDoor ? <TeamDoor id={id}>{page}</TeamDoor> : <>{page}</> }
const TeamIssues = ({ params, query }: RouteProps) => door(params.id, <IssuesPage key={params.id} mode="team" params={params} query={query} />)
const TeamTriage = ({ params }: RouteProps) => door(params.id, <Triage key={params.id} params={params} />)

export const routes = [
  { path: '/issues', area: 'home', layout: 'home', Component: MyIssues },
  { path: '/team/:id/issues', area: 'home', layout: 'home', Component: TeamIssues },
  { path: '/team/:id/triage', area: 'home', layout: 'home', Component: TeamTriage },
]
