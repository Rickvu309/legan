import { useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes, type ReactNode } from 'react'
import { Rail, type RailProps } from '../../layout/Rail/Rail.tsx'
import { SidebarContext, type SidebarControl, type SidebarSize } from '../../layout/Sidebar/Sidebar.tsx'
import { FRAME_NARROW_FROM, FRAME_WIDE_FROM } from '../../frameSizes.ts'
import './Frame.css'

const sizeOf = (width: number): SidebarSize => width < FRAME_NARROW_FROM ? 'compact' : width < FRAME_WIDE_FROM ? 'narrow' : 'wide'

export interface FrameProps extends HTMLAttributes<HTMLDivElement> {
  navigation?: RailProps
  sidebar?: ReactNode
  children?: ReactNode
  className?: string
}

export function Frame({ navigation, sidebar, children, className = '', ...props }: FrameProps) {
  const frame = useRef<HTMLDivElement>(null)
  const [control, setControl] = useState<SidebarControl | null>(null)
  const [size, setSize] = useState(() => sizeOf(window.innerWidth))
  const hasRail = !!navigation
  const context = useMemo(() => ({ size, hasRail, control, setControl }), [size, hasRail, control])
  useLayoutEffect(() => {
    const measure = () => setSize(sizeOf(frame.current!.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(frame.current!)
    return () => observer.disconnect()
  }, [])
  return (
    <SidebarContext.Provider value={context}>
      <div ref={frame} className={'app' + (size === 'wide' ? '' : ' is-narrow') + (className ? ' ' + className : '')} {...props}>
        {navigation && <Rail {...navigation} />}
        {sidebar}
        {children}
      </div>
    </SidebarContext.Provider>
  )
}
