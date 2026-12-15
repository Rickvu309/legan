import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../icons/Icon.jsx'
import './OverlayHost.css'

// Mount once at the root. Then openDialog(close => <Dialog …/>) and toast('Saved') work from anywhere.
/* ---------- Global dialogs, toasts and tooltips ---------- */

const Ctx = createContext(null)
let api = null
export const openDialog = (render) => api?.openDialog(render)
export const closeDialog = () => api?.closeDialog()
export const toast = (message, opts) => api?.toast(message, opts)

export function OverlayHost({ children }) {
  const [dialogs, setDialogs] = useState([])
  const [toasts, setToasts] = useState([])
  // mark as leaving first so the exit transition can play, then drop it
  // toast timers pause while the pointer is over the stack or the tab is hidden
  const timers = useRef({})
  const pause = () => Object.values(timers.current).forEach(x => { clearTimeout(x.t); x.left -= Date.now() - x.start })
  const resume = () => Object.entries(timers.current).forEach(([id, x]) => { x.start = Date.now(); x.t = setTimeout(() => dismiss(Number(id)), Math.max(800, x.left)) })
  useEffect(() => {
    const vis = () => (document.hidden ? pause() : resume())
    document.addEventListener('visibilitychange', vis)
    return () => document.removeEventListener('visibilitychange', vis)
  }, []) // eslint-disable-line
  const dismiss = id => {
    delete timers.current[id]
    setToasts(t => t.map(x => x.id === id ? { ...x, leaving: true } : x))
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 180)
  }
  const value = useMemo(() => ({
    openDialog: render => {
      const id = Math.random()
      setDialogs(d => [...d, { id, render, close: () => setDialogs(x => x.filter(y => y.id !== id)) }])
    },
    closeDialog: () => setDialogs(d => d.slice(0, -1)),
    toast: (message, { action, onAction, duration = 4000 } = {}) => {
      const id = Math.random()
      setToasts(t => [...t, { id, message, action, onAction }])
      timers.current[id] = { left: duration, start: Date.now(), t: setTimeout(() => dismiss(id), duration) }
    },
  }), [])
  api = value
  return (
    <Ctx.Provider value={value}>
      {children}
      {dialogs.map(d => <div key={d.id}>{d.render(d.close)}</div>)}
      {createPortal(
        <div className="toasts" aria-live="polite" onMouseEnter={pause} onMouseLeave={resume}>
          {toasts.map(t => (
            <div key={t.id} className="toast" data-leaving={t.leaving || undefined}>
              <Icon name="checkCircle" /><span>{t.message}</span>
              {t.action && <button className="btn ghost sm" onClick={() => { t.onAction?.(); dismiss(t.id) }}>{t.action}</button>}
            </div>))}
        </div>, document.body)}
    </Ctx.Provider>
  )
}
export const useOverlay = () => useContext(Ctx)
