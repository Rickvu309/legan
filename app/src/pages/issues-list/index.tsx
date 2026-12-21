import { IssuesPage } from './IssuesPage.tsx'
import { Triage } from './Triage.tsx'

type RouteProps = { params: { id: string }; query: Record<string, string> }

const MyIssues = ({ query }: RouteProps) => <IssuesPage mode="my" params={{}} query={query} />
const TeamIssues = ({ params, query }: RouteProps) => <IssuesPage key={params.id} mode="team" params={params} query={query} />

export const routes = [
  { path: '/issues', area: 'home', layout: 'home', Component: MyIssues },
  { path: '/team/:id/issues', area: 'home', layout: 'home', Component: TeamIssues },
  { path: '/team/:id/triage', area: 'home', layout: 'home', Component: ({ params }: RouteProps) => <Triage key={params.id} params={params} /> },
]
