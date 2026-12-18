import { actions } from '../../shell/actions.js'
import { IssueForm, openNewIssue } from './NewIssue.jsx'
import { IssuePage } from './IssuePage.jsx'

actions.newIssue = openNewIssue
actions.IssueForm = IssueForm

export const routes = [
  { path: '/issue/:id', area: 'home', layout: 'home', Component: IssuePage },
]
