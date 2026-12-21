import { useEffect, useRef, useState } from 'react'

type AddFiles = (files: File[]) => unknown
type FileEvent = Event & { dataTransfer?: DataTransfer | null; clipboardData?: DataTransfer | null }
type DropWatch = { onFiles: () => AddFiles | null | undefined; onOver?: (over: boolean) => void }

const carriesFiles = (e: FileEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files')

export function watchFileDrop(zone: EventTarget, { onFiles, onOver }: DropWatch): () => void {
  let depth = 0
  const set = (over: boolean) => onOver?.(over)
  const enter = (e: FileEvent) => {
    if (!carriesFiles(e)) return
    e.preventDefault()
    depth += 1
    if (depth === 1) set(true)
  }
  const leave = (e: FileEvent) => {
    if (!carriesFiles(e) || depth === 0) return
    depth -= 1
    if (depth === 0) set(false)
  }
  const over = (e: FileEvent) => {
    if (!carriesFiles(e)) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = onFiles() ? 'copy' : 'none'
  }
  const drop = (e: FileEvent) => {
    if (!carriesFiles(e)) return
    e.preventDefault()
    depth = 0
    set(false)
    const files = [...(e.dataTransfer?.files ?? [])]
    const add = onFiles()
    if (add && files.length) add(files)
  }
  const paste = (e: FileEvent) => {
    const files = [...(e.clipboardData?.files ?? [])]
    const add = onFiles()
    if (!add || !files.length) return
    e.preventDefault()
    add(files)
  }
  const events = { dragenter: enter, dragleave: leave, dragover: over, drop, paste }
  for (const [type, fn] of Object.entries(events)) zone.addEventListener(type, fn as EventListener)
  return () => { for (const [type, fn] of Object.entries(events)) zone.removeEventListener(type, fn as EventListener) }
}

export function useFileDrop(ref: { readonly current: EventTarget | null }, onFiles: AddFiles | null | undefined): boolean {
  const [over, setOver] = useState(false)
  const latest = useRef(onFiles)
  useEffect(() => { latest.current = onFiles })
  useEffect(() => {
    const zone = ref.current
    if (!zone) return
    return watchFileDrop(zone, { onFiles: () => latest.current, onOver: setOver })
  }, [ref])
  return over && !!onFiles
}
