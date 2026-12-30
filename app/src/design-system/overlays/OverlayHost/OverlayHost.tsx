import { Fragment, createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { returnTarget, returnToastFocus } from '../layers.ts'
import { reduced } from '../modality.ts'
import { useHotkey } from '../../hooks/useHotkey.ts'
import { DURATION } from '../../foundations/motion.ts'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { copyText } from '../../foundations/clipboard.ts'
import { Button } from '../../components/actions/Button/Button.tsx'
import { Spinner } from '../../components/feedback/Spinner/Spinner.tsx'
import { Icon } from '../../icons/Icon.tsx'
import './OverlayHost.css'

export type ToastTone = 'success' | 'error' | 'running'

export interface ToastOptions {
  action?: ReactNode
  onAction?: () => void
  onShow?: () => () => void
  undo?: () => void
  replaceKey?: unknown
  tone?: ToastTone
  duration?: number
}

export type DismissToast = () => void

export type DialogRender = (close: () => void) => ReactNode

export interface OverlayApi {
  openDialog: (render: DialogRender) => void
  closeDialog: () => void
  toast: (message: ReactNode, opts?: ToastOptions) => DismissToast
}

interface DialogEntry {
  id: number
  render: DialogRender
  close: () => void
}

interface ToastEntry {
  id: number
  message: ReactNode
  action: ReactNode
  onAction: (() => void) | undefined
  onShow: ToastOptions['onShow']
  undo: (() => void) | undefined
  replaceKey: unknown
  tone: ToastTone
  duration: number
  trigger: ReturnType<typeof returnTarget>
  closing?: boolean
}

const undoOf = (item: ToastEntry) => item.undo ?? (item.action === 'Undo' ? item.onAction : undefined)

const Ctx = createContext<OverlayApi | null>(null)
const hosts = new Set<OverlayApi>()
const current = () => [...hosts].at(-1)
export const openDialog = (render: DialogRender): void => current()?.openDialog(render)
export const closeDialog = (): void => current()?.closeDialog()
export const toast = (message: ReactNode, opts?: ToastOptions): DismissToast | undefined => current()?.toast(message, opts)
export async function copyWithToast(text: string, message: ReactNode = 'Copied') {
  const copied = await copyText(text)
  if (copied) toast(message)
  else toast('Could not copy. Check clipboard access.', { tone: 'error' })
  return copied
}
export const useOverlay = (): OverlayApi | null => useContext(Ctx)

const cleared = new Set<Element>()
const clearToasts = () => {
  const root = document.documentElement.style
  const [tallest] = [...cleared].map(node => node.getBoundingClientRect()).filter(rect => rect.height > 0).sort((a, b) => a.top - b.top)
  if (!tallest) {
    for (const name of ['--toast-bottom', '--toast-right', '--toast-room']) root.removeProperty(name)
    return
  }
  root.setProperty('--toast-bottom', Math.max(0, Math.round(window.innerHeight - tallest.top)) + 'px')
  root.setProperty('--toast-right', Math.max(0, Math.round(window.innerWidth - tallest.right)) + 'px')
  root.setProperty('--toast-room', Math.round(tallest.width) + 'px')
}

export function useToastClearance(ref: RefObject<Element | null>): void {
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

export interface OverlayHostProps {
  children?: ReactNode
}

export function OverlayHost({ children }: OverlayHostProps) {
  const host = useOverlay()
  return host ? children : <Host>{children}</Host>
}

function Host({ children }: OverlayHostProps) {
  const [dialogs, setDialogs] = useState<DialogEntry[]>([])
  const [toasts, setToasts] = useState<ToastEntry[]>([])
  const nextId = useRef(0)
  const close = (id: number) => setToasts(items => items.map(item => item.id === id ? { ...item, closing: true } : item))
  const api = useMemo((): OverlayApi => ({
    openDialog: render => {
      const id = ++nextId.current
      setDialogs(d => [...d, { id, render, close: () => setDialogs(x => x.filter(y => y.id !== id)) }])
    },
    closeDialog: () => setDialogs(d => d.slice(0, -1)),
    toast: (message: ReactNode, { action, onAction, onShow, undo, replaceKey, tone = 'success', duration = tone === 'running' ? Infinity : action || undo || tone === 'error' ? 8000 : 4000 }: ToastOptions = {}) => {
      const id = ++nextId.current
      const trigger = returnTarget()
      const replaces = (item: ToastEntry) => (replaceKey != null && item.replaceKey === replaceKey) || (item.replaceKey == null && !item.action && !item.undo && item.tone === tone)
      setToasts(items => [...items.filter(item => !replaces(item)), { id, message, action, onAction, onShow, undo, replaceKey, tone, duration, trigger }])
      return () => close(id)
    },
  }), [])
  const newest = toasts.findLast(item => !item.closing && undoOf(item))
  useHotkey('mod+z', () => {
    close(newest!.id)
    undoOf(newest!)!()
  }, { enabled: !!newest })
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
            <Toast key={item.id} item={item} paused={hover || focused || hidden} close={() => close(item.id)}
              remove={() => setToasts(items => items.filter(t => t.id !== item.id))} />
          ))}
        </div>, document.body)}
    </Ctx.Provider>
  )
}

interface ToastProps {
  item: ToastEntry
  paused: boolean
  close: () => void
  remove: () => void
}

function Toast({ item, paused, close, remove }: ToastProps) {
  const [leaving, setLeaving] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const { onShow } = item
  useLayoutEffect(() => onShow?.(), [onShow])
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
    if (box.current!.contains(document.activeElement)) returnToastFocus(item.trigger)
    setLeaving(true)
  }
  const dismissed = useRef(dismiss)
  dismissed.current = dismiss
  useLayoutEffect(() => { if (item.closing) dismissed.current() }, [item.closing])
  return (
    <div ref={box} className="toast" data-tone={item.tone} data-leaving={leaving || undefined} inert={leaving || undefined}>
      <span className="toast-mark" aria-hidden="true">
        {item.tone === 'running' ? <Spinner size={14} /> : <Icon name={item.tone === 'error' ? 'alertCircle' : 'checkCircle'} />}
      </span>
      <span><span>{item.message}</span></span>
      {item.action && <Button kind="ghost" size="sm" onClick={() => { dismiss(); close(); item.onAction?.() }}>{item.action}</Button>}
      {item.undo && <Button kind="ghost" size="sm" onClick={() => { dismiss(); close(); item.undo!() }}>Undo</Button>}
      <IconButton icon="close" size="sm" label="Dismiss notification" side="top" onClick={dismiss} />
    </div>
  )
}
