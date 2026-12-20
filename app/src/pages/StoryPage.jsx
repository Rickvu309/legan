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

const RealDate = Date
export const STORY_NOW = '2026-12-18T10:30:00+07:00'
export const realClock = () => globalThis.Date === RealDate

export function pinClock(at) {
  const offset = new RealDate(at).getTime() - RealDate.now()
  if (Number.isNaN(offset)) throw new Error('pinClock needs a date it can read, not ' + at)
  const now = () => RealDate.now() + offset
  const Pinned = new Proxy(RealDate, {
    construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [now()], newTarget === Pinned ? target : newTarget),
    apply: () => new RealDate(now()).toString(),
    get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
  })
  globalThis.Date = Pinned
  return () => { globalThis.Date = RealDate }
}

export const atClock = at => () => pinClock(at)

export const page = (path, { now, ...opts } = {}) => ({
  render: () => <Page path={path} {...opts} />,
  ...(now && { beforeEach: atClock(now) }),
})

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
