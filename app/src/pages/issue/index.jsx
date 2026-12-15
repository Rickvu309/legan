import { actions } from '../../shell/actions.js'
import { getState } from '../../lib/store.js'
import { openNewIssue } from './NewIssue.jsx'
import { IssuePage } from './IssuePage.jsx'

actions.newIssue = openNewIssue

// "C" opens the new issue dialog from anywhere, like Linear.
addEventListener('keydown', e => {
  if (e.key !== 'c' || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
  if (e.target.closest?.('input,textarea,select,[contenteditable=true]')) return
  if (document.querySelector('.scrim,.popover,.fp') || !getState().session.signedIn) return
  e.preventDefault()
  actions.newIssue?.()
})

export const routes = [
  { path: '/issue/:id', area: 'home', layout: 'home', Component: IssuePage },
]
