import { useEffect, useRef, type RefObject } from 'react'
import { hasOpenLayer } from '../overlays/layers.ts'

export type HotkeyRun = (event: KeyboardEvent) => void

export interface HotkeyOptions {
  enabled?: boolean
  allowInInput?: boolean
  documentOnly?: boolean
  inOverlay?: boolean
  global?: boolean
  fallback?: boolean
  within?: RefObject<Element | null>
}

interface Handler extends HotkeyOptions {
  keys: string[]
  run: HotkeyRun
}

interface LayeredHandler extends Handler {
  within: RefObject<Element>
}

const handlers = new Set<Handler>()
let pending: string | null = null, pendingAt = 0

function depth(node: Element) {
  let n = 0
  for (let el: Element | null = node; el; el = el.parentElement) n += 1
  return n
}

function innermost(hits: Handler[], target: EventTarget | null): Handler | undefined {
  const layered = hits.filter((h): h is LayeredHandler => !!h.within?.current?.isConnected)
  if (!layered.length) return hits.find(h => !h.within)
  const holding = target instanceof Node ? layered.filter(h => h.within.current.contains(target)) : []
  return (holding.length ? holding : layered).reduce((best, h) => (depth(h.within.current) > depth(best.within.current) ? h : best))
}

function norm(e: KeyboardEvent) {
  const parts: string[] = []
  const letter = /^Key([A-Z])$/.exec(e.code || '')?.[1]?.toLowerCase()
  const digit = e.shiftKey && (e.metaKey || e.ctrlKey || e.altKey) ? /^Digit(\d)$/.exec(e.code || '')?.[1] : undefined
  if (e.metaKey || e.ctrlKey) parts.push('mod')
  if (e.altKey) parts.push('alt')
  if (e.shiftKey && (e.key.length > 1 || letter || digit)) parts.push('shift')
  parts.push(letter && (e.altKey || e.shiftKey) ? letter : digit ?? e.key.toLowerCase())
  return parts.join('+')
}

if (typeof window !== 'undefined') window.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.isComposing) return
  if (['Enter', ' '].includes(e.key) && !e.metaKey && !e.ctrlKey && (e.target as Element).closest?.('button, a[href], [role=button]')) return
  const typing = e.target instanceof Element && (e.target.closest('input,textarea,select') || e.target instanceof HTMLElement && e.target.isContentEditable)
  const modal = hasOpenLayer()
  const k = norm(e)
  const seq = pending && Date.now() - pendingAt < 1200 ? pending + ' ' + k : null
  const list = [...handlers].reverse().filter(h => (!typing || h.allowInInput) && (!modal || h.inOverlay || h.global))
  const find = (key: string) => {
    const hits = list.filter(h => h.keys.includes(key) && (!h.documentOnly || (e.target === document.body && window.getSelection()?.isCollapsed !== false)))
    return innermost(hits.filter(h => !h.fallback), e.target) || innermost(hits.filter(h => h.fallback), e.target)
  }
  const hit = (seq && find(seq)) || find(k)
  if (hit) {
    e.preventDefault()
    pending = null
    hit.run(e)
    return
  }
  if (!modal && !typing && /^[a-z]$/.test(k)) { pending = k; pendingAt = Date.now() } else pending = null
})

export function isShortcutKey(key: string): boolean {
  const next = pending && Date.now() - pendingAt < 1200 ? pending + ' ' + key : null
  return [...handlers].some(h => h.keys.some(keys => keys === key || keys === next || keys.startsWith(key + ' ')))
}

export function useHotkey(keys: string | string[], run: HotkeyRun, opts: HotkeyOptions = {}): void {
  const ref = useRef(run)
  ref.current = run
  const key = Array.isArray(keys) ? keys.join('|') : keys
  useEffect(() => {
    if (opts.enabled === false) return
    const h: Handler = { keys: key.split('|'), run: e => ref.current(e), ...opts }
    handlers.add(h)
    return () => { handlers.delete(h) }
  }, [key, opts.enabled, opts.allowInInput, opts.documentOnly, opts.inOverlay, opts.global, opts.fallback])
}
