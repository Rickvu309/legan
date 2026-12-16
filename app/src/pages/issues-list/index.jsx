import { IssuesPage } from './IssuesPage.jsx'
import { Triage } from './Triage.jsx'

const MyIssues = ({ query }) => <IssuesPage mode="my" params={{}} query={query} />
const TeamIssues = ({ params, query }) => <IssuesPage key={params.id} mode="team" params={params} query={query} />

export const routes = [
  { path: '/issues', area: 'home', layout: 'home', Component: MyIssues },
  { path: '/team/:id/issues', area: 'home', layout: 'home', Component: TeamIssues },
  { path: '/team/:id/triage', area: 'home', layout: 'home', Component: ({ params }) => <Triage key={params.id} params={params} /> },
]
