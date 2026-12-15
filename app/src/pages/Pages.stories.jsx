import { useState } from 'react'
import { App } from '../App.jsx'
import { reset, startFresh, update } from '../lib/store.js'
import { navigate } from '../lib/router.js'

// The real app, rendered from the design system. Each story opens one route with demo data.
function Page({ path, fresh, signedOut }) {
  useState(() => {
    reset()
    if (fresh) startFresh({ name: 'Linh Tran', workspace: 'Tran Advisory', email: 'linh@tranadvisory.vn' })
    update(s => ({ session: { ...s.session, signedIn: !signedOut } }))
    navigate(path, { replace: true })
  })
  return <App />
}

export default {
  title: 'Pages',
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen', a11y: { test: 'off' } },
}

const page = (path, opts = {}) => ({ render: () => <Page path={path} {...opts} /> })
// Ids come from src/data/seed.js: issue MKT-1, document q1-brief, project q1-launch.
export const MyIssues = { ...page('/issues'), name: 'Issues' }
export const MarketingIssues = page('/team/mkt/issues')
export const MarketingBoard = page('/team/mkt/issues?view=board')
export const Issue = { ...page('/issue/MKT-1'), name: 'Issue detail' }
export const Documents = page('/documents')
export const DocumentDetail = page('/document/q1-brief')
export const Projects = page('/projects')
export const ProjectDetail = page('/project/q1-launch')
export const Initiatives = page('/initiatives')
export const Views = page('/views')
export const Automations = page('/automations')
export const Members = page('/members')
export const Teams = page('/teams')
export const Inbox = page('/inbox')
export const Reviews = page('/reviews')
export const Work = page('/workbench')
export const Search = page('/search')
export const Settings = { ...page('/settings/workspace'), name: 'Settings — Workspace' }
export const SettingsLabels = { ...page('/settings/labels'), name: 'Settings — Labels' }
export const SettingsAccount = { ...page('/settings/account'), name: 'Settings — Account' }
export const SignIn = page('/login', { signedOut: true })
export const EmptyWorkspace = page('/issues', { fresh: true })
