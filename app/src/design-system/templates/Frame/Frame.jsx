import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Rail } from '../../layout/Rail/Rail.jsx'
import { SidebarContext } from '../../layout/Sidebar/Sidebar.jsx'
import './Frame.css'

// Linear's breakpoints: below 900px the navigation sidebar becomes a drawer and the panel goes full-bleed;
// below 760px a list column (Inbox, Work, Reviews) becomes a drawer too.
const sizeOf = width => width < 760 ? 'compact' : width < 900 ? 'narrow' : 'wide'

// Each frame owns its navigation. A small story or a narrow window can use the
// drawer without hiding the sidebar in another example or saving a preference.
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
