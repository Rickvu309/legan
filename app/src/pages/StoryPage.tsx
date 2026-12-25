import { startDemo } from '../areas.ts'
import { demoRows } from '../demoRows.ts'
import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { resetAuth } from '../auth/Auth.tsx'
import { App } from '../App.tsx'
import { reset, startFresh, update } from '../lib/store.ts'
import { navigate } from '../lib/router.ts'
import { api } from '../lib/remote/index.ts'
import { initialPage } from '../lib/pageLink.ts'
import type { Decorator, StoryContext } from '@storybook/react-vite'

startDemo(demoRows)

api().machines.pairingCode = async () => ({ code: 'EXAMPLE2', expiresAt: new Date(Date.now() + 600_000).toISOString(), commands: { unix: 'curl -fsSL https://legan.app/install.sh | LEGAN_CODE=EXAMPLE2 bash', windows: "$env:LEGAN_CODE='EXAMPLE2'; irm https://legan.app/install.ps1 | iex" } })

type Step = (context: StoryContext) => unknown
type Undo = () => unknown
type PageOptions = { fresh?: boolean; signedOut?: boolean; setup?: () => unknown }
type PageStoryOptions = PageOptions & { now?: Step; beforeEach?: Step | Step[] }
type StorybookWindow = Window & { __STORYBOOK_ADDONS_CHANNEL__?: { last: (event: string) => unknown[] | undefined } }

function Page({ path, fresh, signedOut, setup }: PageOptions & { path: string }) {
  useState(() => {
    resetAuth()
    reset()
    if (fresh) startFresh({ name: 'Linh Tran', workspace: 'Tran Advisory', email: 'linh@tranadvisory.example' })
    update(s => ({ session: { ...s.session, signedIn: !signedOut } }))
    const to = setup?.()
    navigate(initialPage(typeof to === 'string' ? to : path), { replace: true })
  })
  useLayoutEffect(() => {
    const base = document.querySelector<HTMLBaseElement>('base[target="_parent"]')
    if (!base || window.parent === window) return
    base.target = '_self'
    return () => { base.target = '_parent' }
  }, [])
  return <App />
}

export const pageParameters = { layout: 'fullscreen', controls: { disable: true }, actions: { disable: true } }

const runSteps = (steps: Step[], ran: (on: boolean) => void) => async (context: StoryContext) => {
  const undo: Undo[] = []
  try {
    for (const step of steps) {
      const done = await step(context)
      if (typeof done === 'function') undo.unshift(done as Undo)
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

export const page = (path: string, { now, beforeEach, ...opts }: PageStoryOptions = {}) => {
  const steps = [...(now ? [now] : []), ...([] as Step[]).concat(beforeEach ?? [])]
  let ready = false
  return {
    render: () => {
      if (now && !ready) throw new Error('This page story pins its clock, but its beforeEach from page() did not run: a beforeEach set after page() replaced it. Pass it as page(path, { now, beforeEach }) instead.')
      return <Page path={path} {...opts} />
    },
    ...(steps.length && { beforeEach: runSteps(steps, on => { ready = on }) }),
  }
}

export const inFrame = (id: string, width: number | string, title: string) => ({
  render: () => <iframe title={title} src={'iframe.html?id=' + id + '&viewMode=story'} style={{ display: 'block', width, height: 700, border: 0 }} />,
})

function Pressed({ names, children }: { names: readonly RegExp[]; children: ReactNode }) {
  useEffect(() => {
    let next = 0
    const press = () => {
      const name = names[next]
      const target = name && [...document.querySelectorAll<HTMLElement>('button, [role=menuitem], [role=option]')].find(el => name.test(el.getAttribute('aria-label') ?? el.textContent.trim()))
      if (!target) return
      next++
      target.click()
    }
    const watch = new MutationObserver(press)
    watch.observe(document.body, { childList: true, subtree: true })
    press()
    return () => watch.disconnect()
  }, [names])
  return children
}

export const pressing = (...names: RegExp[]): Decorator => Story => <Pressed names={names}><Story /></Pressed>

const until = async <T,>(check: () => T, what: string, timeout = 8000): Promise<NonNullable<T>> => {
  const end = Date.now() + timeout
  let last: Error | null = null
  for (;;) {
    try {
      const found = check()
      if (found) return found
    } catch (error) {
      last = error as Error
    }
    if (timeout === 600 || Date.now() > end) throw new Error(last ? what + ': ' + last.message : what, { cause: last ?? undefined })
    await new Promise(done => setTimeout(done, 50))
  }
}

export async function frameReady(canvasElement: HTMLElement, id: string, ready: (doc: Document) => unknown, timeout = 8000) {
  const frame = canvasElement.querySelector('iframe')!
  const doc = await until(() => { const found = frame.contentDocument; return found && ready(found) ? found : null }, 'The page inside the frame never got ready', timeout)
  await until(() => (window as StorybookWindow).__STORYBOOK_ADDONS_CHANNEL__?.last('storyRendered')?.[0] === id, 'The story inside the frame, ' + id + ', never rendered', timeout)
  return { frame, doc, win: frame.contentWindow as Window & typeof globalThis }
}
