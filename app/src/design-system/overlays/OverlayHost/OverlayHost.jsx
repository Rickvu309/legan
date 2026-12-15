import { Fragment, createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { copyText } from '../../foundations/clipboard.js'
import { Button } from '../../components/actions/Button/Button.jsx'
import { Icon } from '../../icons/Icon.jsx'
import './OverlayHost.css'

const Ctx = createContext(null)
const hosts = new Set()
const current = () => [...hosts].at(-1)
export const openDialog = render => current()?.openDialog(render)
export const closeDialog = () => current()?.closeDialog()
export const toast = (message, opts) => current()?.toast(message, opts)
export async function copyWithToast(text, message = 'Copied') {
  const copied = await copyText(text)
  if (copied) toast(message)
  else toast('Could not copy. Check clipboard access.', { tone: 'error' })
  return copied
}
export const useOverlay = () => useContext(Ctx)

// Pages carry a host of their own and can also render inside a Storybook decorator.
export function OverlayHost({ children }) {
  const host = useOverlay()
  return host ? children : <Host>{children}</Host>
}

function Host({ children }) {
  const [dialogs, setDialogs] = useState([])
  const [toasts, setToasts] = useState([])
  const nextId = useRef(0)
  const api = useMemo(() => ({
    openDialog: render => {
      const id = ++nextId.current
      setDialogs(d => [...d, { id, render, close: () => setDialogs(x => x.filter(y => y.id !== id)) }])
    },
    closeDialog: () => setDialogs(d => d.slice(0, -1)),
    toast: (message, { action, onAction, tone = 'success', duration = 4000 } = {}) => {
      const id = ++nextId.current
      setToasts(t => [...t, { id, message, action, onAction, tone, duration }])
    },
  }), [])
  const [hover, setHover] = useState(false)
  const [hidden, setHidden] = useState(() => document.hidden)
  useLayoutEffect(() => {
    hosts.add(api)
    const visibility = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      hosts.delete(api)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [api])
  return (
    <Ctx.Provider value={api}>
      {children}
      {dialogs.map(d => <Fragment key={d.id}>{d.render(d.close)}</Fragment>)}
      {createPortal(
        <div className="toasts" aria-live="polite" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
          {toasts.map(item => (
            <Toast key={item.id} item={item} paused={hover || hidden}
              remove={() => setToasts(items => items.filter(t => t.id !== item.id))} />
          ))}
        </div>, document.body)}
    </Ctx.Provider>
  )
}

function Toast({ item, paused, remove }) {
  const [leaving, setLeaving] = useState(false)
  const left = useRef(item.duration)
  const onRemove = useRef(remove)
  onRemove.current = remove
  useLayoutEffect(() => {
    if (leaving) {
      const timer = setTimeout(() => onRemove.current(), 180)
      return () => clearTimeout(timer)
    }
    if (paused) return
    const start = Date.now()
    const timer = setTimeout(() => setLeaving(true), left.current)
    return () => {
      clearTimeout(timer)
      left.current = Math.max(800, left.current - (Date.now() - start))
    }
  }, [paused, leaving])
  return (
    <div className="toast" data-tone={item.tone} data-leaving={leaving || undefined} inert={leaving || undefined}>
      <Icon name={item.tone === 'error' ? 'alertCircle' : 'checkCircle'} /><span>{item.message}</span>
      {item.action && <Button kind="ghost" size="sm" onClick={() => { item.onAction?.(); setLeaving(true) }}>{item.action}</Button>}
    </div>
  )
}
