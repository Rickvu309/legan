import { actions } from '../../shell/actions.js'
import { openNewIssue } from './NewIssue.jsx'
import { IssuePage } from './IssuePage.jsx'

actions.newIssue = openNewIssue

export const routes = [
  { path: '/issue/:id', area: 'home', layout: 'home', Component: IssuePage },
]
