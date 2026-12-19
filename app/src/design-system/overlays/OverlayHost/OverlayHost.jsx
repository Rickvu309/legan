import { Fragment, createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { returnTarget } from '../layers.js'
import { reduced } from '../modality.js'
import { DURATION } from '../../foundations/motion.js'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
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

const cleared = new Set()
const clearToasts = () => {
  const root = document.documentElement.style
  if (!cleared.size) {
    for (const name of ['--toast-bottom', '--toast-right', '--toast-room']) root.removeProperty(name)
    return
  }
  const [tallest] = [...cleared].map(node => node.getBoundingClientRect()).sort((a, b) => a.top - b.top)
  root.setProperty('--toast-bottom', Math.max(0, Math.round(window.innerHeight - tallest.top)) + 'px')
  root.setProperty('--toast-right', Math.max(0, Math.round(window.innerWidth - tallest.right)) + 'px')
  root.setProperty('--toast-room', Math.round(tallest.width) + 'px')
}

export function useToastClearance(ref) {
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return undefined
    cleared.add(node)
    clearToasts()
    const observer = new ResizeObserver(clearToasts)
    observer.observe(node)
    window.addEventListener('resize', clearToasts)
    return () => {
      cleared.delete(node)
      observer.disconnect()
      window.removeEventListener('resize', clearToasts)
      clearToasts()
    }
  }, [ref])
}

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
    toast: (message, { action, onAction, replaceKey, tone = 'success', duration = action || tone === 'error' ? 8000 : 4000 } = {}) => {
      const id = ++nextId.current
      const trigger = returnTarget()
      const replaces = item => (replaceKey != null && item.replaceKey === replaceKey) || (item.replaceKey == null && !item.action && item.tone === tone)
      setToasts(items => [...items.filter(item => !replaces(item)), { id, message, action, onAction, replaceKey, tone, duration, trigger }])
      return () => setToasts(items => items.map(item => item.id === id ? { ...item, closing: true } : item))
    },
  }), [])
  const [hover, setHover] = useState(false)
  const [focused, setFocused] = useState(false)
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
        <div className="toasts" aria-live="polite" onFocus={() => setFocused(true)}
          onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false) }}
          onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
          {toasts.map(item => (
            <Toast key={item.id} item={item} paused={hover || focused || hidden}
              remove={() => setToasts(items => items.filter(t => t.id !== item.id))} />
          ))}
        </div>, document.body)}
    </Ctx.Provider>
  )
}

function Toast({ item, paused, remove }) {
  const [leaving, setLeaving] = useState(false)
  const box = useRef(null)
  const left = useRef(item.duration)
  const onRemove = useRef(remove)
  onRemove.current = remove
  useLayoutEffect(() => {
    if (leaving) {
      const timer = setTimeout(() => onRemove.current(), reduced() ? 0 : DURATION.base)
      return () => clearTimeout(timer)
    }
    if (paused || !Number.isFinite(left.current)) return
    const start = Date.now()
    const timer = setTimeout(() => setLeaving(true), left.current)
    return () => {
      clearTimeout(timer)
      left.current = Math.max(800, left.current - (Date.now() - start))
    }
  }, [paused, leaving])
  function dismiss() {
    if (box.current.contains(document.activeElement)) item.trigger?.focus({ preventScroll: true })
    setLeaving(true)
  }
  const dismissed = useRef(dismiss)
  dismissed.current = dismiss
  useLayoutEffect(() => { if (item.closing) dismissed.current() }, [item.closing])
  return (
    <div ref={box} className="toast" data-tone={item.tone} data-leaving={leaving || undefined} inert={leaving || undefined}>
      <Icon name={item.tone === 'error' ? 'alertCircle' : 'checkCircle'} /><span>{item.message}</span>
      {item.action && <Button kind="ghost" size="sm" onClick={() => { dismiss(); item.onAction?.() }}>{item.action}</Button>}
      <IconButton icon="close" size="sm" label="Dismiss notification" side="top" onClick={dismiss} />
    </div>
  )
}
