import '../areas.js'
import { useLayoutEffect, useState } from 'react'
import { resetAuth } from '../auth/Auth.tsx'
import { App } from '../App.jsx'
import { reset, startFresh, update } from '../lib/store.ts'
import { navigate } from '../lib/router.ts'
import { initialPage } from '../lib/pageLink.ts'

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

const runSteps = (steps, ran) => async context => {
  const undo = []
  try {
    for (const step of steps) {
      const done = await step(context)
      if (typeof done === 'function') undo.unshift(done)
    }
  } catch (error) {
    for (const done of undo) await done()
    throw error
  }
  ran(true)
  return async () => {
    ran(false)
    for (const done of undo) await done()
  }
}

export const page = (path, { now, beforeEach, ...opts } = {}) => {
  const steps = [...(now ? [now] : []), ...[].concat(beforeEach ?? [])]
  let ready = false
  return {
    render: () => {
      if (now && !ready) throw new Error('This page story pins its clock, but its beforeEach from page() did not run: a beforeEach set after page() replaced it. Pass it as page(path, { now, beforeEach }) instead.')
      return <Page path={path} {...opts} />
    },
    ...(steps.length && { beforeEach: runSteps(steps, on => { ready = on }) }),
  }
}

export const inFrame = (id, width, title) => ({
  render: () => <iframe title={title} src={'iframe.html?id=' + id + '&viewMode=story'} style={{ display: 'block', width, height: 700, border: 0 }} />,
})

const until = async (check, what, timeout = 8000) => {
  const end = Date.now() + timeout
  let last = null
  for (;;) {
    try {
      const found = check()
      if (found) return found
    } catch (error) {
      last = error
    }
    if (Date.now() > end) throw new Error(last ? what + ': ' + last.message : what, { cause: last ?? undefined })
    await new Promise(done => setTimeout(done, 50))
  }
}

export async function frameReady(canvasElement, id, ready, timeout = 8000) {
  const frame = canvasElement.querySelector('iframe')
  const doc = await until(() => { const found = frame.contentDocument; return found && ready(found) ? found : null }, 'The page inside the frame never got ready', timeout)
  await until(() => window.__STORYBOOK_ADDONS_CHANNEL__?.last('storyRendered')?.[0] === id, 'The story inside the frame, ' + id + ', never rendered', timeout)
  return { frame, doc, win: frame.contentWindow }
}
