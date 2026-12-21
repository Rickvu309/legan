import { actions } from '../../shell/actions.ts'
import { IssueForm, openNewIssue } from './NewIssue.tsx'
import { IssuePage } from './IssuePage.tsx'

actions.newIssue = openNewIssue
actions.IssueForm = IssueForm

export const routes = [
  { path: '/issue/:id', area: 'home', layout: 'home', Component: IssuePage },
]
