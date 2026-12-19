import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Rail } from '../../layout/Rail/Rail.jsx'
import { SidebarContext } from '../../layout/Sidebar/Sidebar.jsx'
import { FRAME_NARROW_FROM, FRAME_WIDE_FROM } from '../../frameSizes.js'
import './Frame.css'

const sizeOf = width => width < FRAME_NARROW_FROM ? 'compact' : width < FRAME_WIDE_FROM ? 'narrow' : 'wide'

export function Frame({ navigation, sidebar, children, className = '', ...props }) {
  const frame = useRef(null)
  const [control, setControl] = useState(null)
  const [size, setSize] = useState('wide')
  const hasRail = !!navigation
  const context = useMemo(() => ({ size, hasRail, control, setControl }), [size, hasRail, control])
  useLayoutEffect(() => {
    const measure = () => setSize(sizeOf(frame.current.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(frame.current)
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
