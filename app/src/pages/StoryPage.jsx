import '../areas.js'
import { useLayoutEffect, useState } from 'react'
import { resetAuth } from '../auth/Auth.jsx'
import { App } from '../App.jsx'
import { reset, startFresh, update } from '../lib/store.js'
import { navigate } from '../lib/router.js'
import { initialPage } from '../lib/pageLink.js'

function Page({ path, fresh, signedOut, setup }) {
  useState(() => {
    resetAuth()
    reset()
    if (fresh) startFresh({ name: 'Linh Tran', workspace: 'Tran Advisory', email: 'linh@tranadvisory.example' })
    update(s => ({ session: { ...s.session, signedIn: !signedOut } }))
    const to = setup?.()
    navigate(initialPage(typeof to === 'string' ? to : path), { replace: true })
  })
  useLayoutEffect(() => {
    const base = document.querySelector('base[target="_parent"]')
    if (!base || window.parent === window) return
    base.target = '_self'
    return () => { base.target = '_parent' }
  }, [])
  return <App />
}

export const pageParameters = { layout: 'fullscreen', controls: { disable: true }, actions: { disable: true } }
export const page = (path, opts = {}) => ({ render: () => <Page path={path} {...opts} /> })
