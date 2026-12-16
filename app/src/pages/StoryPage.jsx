import { useLayoutEffect, useState } from 'react'
import { resetAuth } from '../auth/Auth.jsx'
import { App } from '../App.jsx'
import { reset, startFresh, update } from '../lib/store.js'
import { navigate } from '../lib/router.js'
import { initialPage } from './pageLink.js'

// The real app, rendered from the design system. Each story opens one route with demo data.
// setup runs on the fresh store before the route opens, to put the page in a state. It may return the path to open.
function Page({ path, fresh, signedOut, setup }) {
  useState(() => {
    resetAuth()
    reset()
    if (fresh) startFresh({ name: 'Linh Tran', workspace: 'Tran Advisory', email: 'linh@tranadvisory.vn' })
    update(s => ({ session: { ...s.session, signedIn: !signedOut } }))
    const to = setup?.()
    navigate(initialPage(typeof to === 'string' ? to : path), { replace: true })
  })
  useLayoutEffect(() => {
    // Keep app links in the preview. Storybook defaults links to _parent, which
    // replaces the manager and discards the current workspace on a hash change.
    const base = document.querySelector('base[target="_parent"]')
    if (!base || window.parent === window) return
    base.target = '_self'
    return () => { base.target = '_parent' }
  }, [])
  return <App />
}

// Page groups share the "pages" id prefix so moving a screen between areas
// doesn't break existing links. Keep named exports unique across those files.
export const pageParameters = { layout: 'fullscreen', controls: { disable: true }, actions: { disable: true } }
export const page = (path, opts = {}) => ({ render: () => <Page path={path} {...opts} /> })
