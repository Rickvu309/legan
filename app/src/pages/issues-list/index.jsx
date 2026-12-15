import { IssuesPage } from './IssuesPage.jsx'

const MyIssues = ({ query }) => <IssuesPage mode="my" params={{}} query={query} />
const TeamIssues = ({ params, query }) => <IssuesPage key={params.id} mode="team" params={params} query={query} />

export const routes = [
  { path: '/issues', area: 'home', layout: 'home', Component: MyIssues },
  { path: '/team/:id/issues', area: 'home', layout: 'home', Component: TeamIssues },
]
