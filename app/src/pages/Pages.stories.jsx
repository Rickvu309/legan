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
export const MyIssues = { ...page('/issues'), name: 'Issues' }
export const MarketingIssues = page('/team/mkt/issues')
export const MarketingBoard = page('/team/mkt/issues?view=board')
export const Issue = page('/issue/MKT-1')
export const Documents = page('/documents')
export const Projects = page('/projects')
export const Inbox = page('/inbox')
export const Reviews = page('/reviews')
export const Work = page('/workbench')
export const Settings = page('/settings/account')
export const SignIn = page('/login', { signedOut: true })
export const EmptyWorkspace = page('/issues', { fresh: true })
