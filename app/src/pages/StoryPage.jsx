import { useState } from 'react'
import { resetAuth } from '../auth/Auth.jsx'
import { App } from '../App.jsx'
import { reset, startFresh, update } from '../lib/store.js'
import { navigate } from '../lib/router.js'
import { initialPage } from './pageLink.js'

// The real app, rendered from the design system. Each story opens one route with demo data.
function Page({ path, fresh, signedOut }) {
  useState(() => {
    resetAuth()
    reset()
    if (fresh) startFresh({ name: 'Linh Tran', workspace: 'Tran Advisory', email: 'linh@tranadvisory.vn' })
    update(s => ({ session: { ...s.session, signedIn: !signedOut } }))
    navigate(initialPage(path), { replace: true })
  })
  return <App />
}

export const page = (path, opts = {}) => ({ render: () => <Page path={path} {...opts} /> })
